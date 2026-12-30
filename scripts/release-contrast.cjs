// Read only the validated single-signal library. Never forward its private listing.
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const {parseArgs} = require('node:util')
const {quantile,passageGroups,opposite} = require('./targets.cjs')

const fields = ['low_mid_db','high_db','dynamics_db','side_db']
const ascending = (a,b)=>a-b
const median = xs=>quantile(xs.sort(ascending))
// Nested medians of three-decimal readings can land on half steps.
// Resolve floating point noise at display ties symmetrically. Direction
// decisions still use the full unrounded bounds.
const rounded = x=>Math.sign(x)*Math.round(Math.abs(x)*1000+1e-9)/1000 || 0

function summarize(changes,excluded) {
  const n = changes.length
  changes.sort(ascending)
  const interval = n>=4?'middle_half':n>=2?'observed':n?'single':null
  const bounds = n>=4?[.25,.75]:[0,1]
  // Omitting either extreme bounds every leave-one-recording-out median.
  const held = n<2?null:[quantile(changes.slice(0,-1)),quantile(changes.slice(1))]
  let reason = null
  if (!n) reason = 'no_matched_recordings'
  else if (held && opposite(held,0)) reason = 'unstable_direction'
  else if (excluded.ambiguous_passage) reason = 'ambiguous_passage'
  else if (excluded.incomplete_passage_identity) reason = 'incomplete_passage_identity'
  else if (n<4) reason = 'limited_reference_evidence'
  return {median_change_db:n?rounded(quantile(changes)):null,interval,
    range_db:n<2?null:bounds.map(p=>rounded(quantile(changes,p))),
    holdout_range_db:held?.map(rounded) ?? null,status:reason?'fallback':'descriptive',reason}
}

// Version 2 can identify a lone reading. Repeated sections need complete keys.
const passages = rows=>rows.length===1?[rows]:passageGroups(rows)
const center = (groups,key)=>median(groups.map(group=>median(group.map(r=>r.metrics[key]))))

// Each group is one passage within one section. Distinct groups sharing
// both frame bounds and all readings could be the same selection. The
// library does not retain audio identity, so this is only an ambiguity.
function ambiguous(groups) {
  const seen = new Map()
  for (const group of groups) for (const {start,end,metrics} of group) {
    const key = [Math.round(start*48000),Math.round(end*48000),...fields.map(k=>metrics[k])].join(',')
    if (seen.has(key) && seen.get(key)!==group) return true
    seen.set(key,group)
  }
  return false
}

// One bucket per exact reading, one entry per song in that bucket. Even
// a large set of identical readings needs no pairwise song comparisons.
function reuseWarning(records,role,included,self) {
  const windows = new Map()
  for (const row of records) {
    if (row.version!==2 && row.version!==7) continue
    if (row.type!=='master' || row.role!==role || !['verse','chorus'].includes(row.section)) continue
    const song = row.song.toLowerCase()
    if (song!==self && !included.has(song)) continue
    const key = [row.section,row.start,row.end,...fields.map(k=>row.metrics[k])].join(',')
    if (!windows.has(key)) windows.set(key,new Set())
    windows.get(key).add(song)
  }
  const peers = new Set(), candidate = new Set()
  for (const songs of windows.values()) {
    const matchesSelf = songs.delete(self)
    for (const song of songs) {
      if (songs.size>1) peers.add(song)
      if (matchesSelf) candidate.add(song)
    }
  }
  if (!peers.size && !candidate.size) return {}
  return {reuse_warning:{peer_matches:peers.size,candidate_matches:candidate.size,
    advice:'Different recording labels share a section window and all four measurements. Check editions and candidate aliases. Independent recordings can match. Votes are unchanged.'}}
}

// Restrict both medians to the same complete recordings. A passage key
// normally belongs to one role, so cross-role use needs explicit confirmation.
function backingContext(records,eligible,self) {
  const bySong = new Map()
  for (const r of records) {
    if (r.type!=='master' || r.role!=='backing' || !['verse','chorus'].includes(r.section)) continue
    const key = r.song.toLowerCase()
    if (!eligible.has(key)) continue
    if (!bySong.has(key)) bySong.set(key,[])
    bySong.get(key).push(r)
  }
  const excluded_songs = {missing_backing:0,incomplete_passage_identity:0,ambiguous_passage:0,
    unmatched_passage:0,window_mismatch:0}
  const mix = [], backing = [], included = new Set()
  const directions = {same:0,opposite:0,flat_mix:0,flat_backing:0,both_flat:0}
  const id = r=>r.section+'/'+r.passage.toLowerCase()
  const delta = rows=>median(rows.filter(r=>r.section==='chorus').map(r=>r.metrics.high_db)) -
    median(rows.filter(r=>r.section==='verse').map(r=>r.metrics.high_db))
  for (const [key,full] of eligible) {
    const bed = bySong.get(key)
    if (!bed) { excluded_songs.missing_backing++; continue }
    const all = [...full,...bed]
    if (all.some(r=>r.version!==7)) { excluded_songs.incomplete_passage_identity++; continue }
    const matches = new Map(bed.map(r=>[id(r),r]))
    if (matches.size!==bed.length || new Set(full.map(id)).size!==full.length ||
        ambiguous(all.map(r=>[r]))) {
      excluded_songs.ambiguous_passage++
      continue
    }
    if (full.length!==bed.length || full.some(r=>!matches.has(id(r)))) {
      excluded_songs.unmatched_passage++
      continue
    }
    if (full.some(r=>{
      const other = matches.get(id(r))
      return r.start!==other.start || r.end!==other.end
    })) { excluded_songs.window_mismatch++; continue }
    const m = delta(full), b = delta(bed)
    included.add(key)
    mix.push(m)
    backing.push(b)
    if (Math.abs(m)<=1e-12) directions[Math.abs(b)<=1e-12?'both_flat':'flat_mix']++
    else if (Math.abs(b)<=1e-12) directions.flat_backing++
    else directions[opposite([m,b],0)?'opposite':'same']++
  }
  return {count:mix.length,excluded_songs,...reuseWarning(records,'backing',included,self),
    high_db:{mix:summarize(mix,excluded_songs),backing:summarize(backing,excluded_songs),directions},
    limitations:[
      'Matching labels and times cannot verify edition or alignment. The subset may differ from the full cohort.',
      'Shared direction cannot establish the cause. Even constant backing brightness can hide a change in backing level that affects the mix.'
    ]}
}

function contrast(records,song,{backing=false,confirmAlignedEditions=false}={}) {
  if (typeof backing!=='boolean' || backing!==confirmAlignedEditions) throw Error('Confirm aligned editions for backing comparison')
  if (typeof song!=='string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(song) ||
      /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(song)) throw Error('Invalid song key')
  const self = song.toLowerCase(), songs = new Map()
  const excluded_records = {unlabelled:0,self:0,other_source_or_role:0,other_section:0}
  for (const row of records) {
    if (row.version!==2 && row.version!==7) { excluded_records.unlabelled++; continue }
    const key = row.song.toLowerCase()
    if (key===self) { excluded_records.self++; continue }
    if (row.type!=='master' || row.role!=='mix') { excluded_records.other_source_or_role++; continue }
    if (!['verse','chorus'].includes(row.section)) { excluded_records.other_section++; continue }
    if (!songs.has(key)) songs.set(key,{verse:[],chorus:[]})
    songs.get(key)[row.section].push(row)
  }

  const excluded_songs = {verse_only:0,chorus_only:0,insufficient_stereo:0,incomplete_passage_identity:0,ambiguous_passage:0}
  const changes = Object.fromEntries(fields.map(k=>[k,[]]))
  const eligible = new Map()
  let count = 0, repeated_readings = 0
  for (const [key,{verse,chorus}] of songs) {
    if (!verse.length) { excluded_songs.chorus_only++; continue }
    if (!chorus.length) { excluded_songs.verse_only++; continue }
    // The reader stores a -120 dB floor even for mono. Keep a common cohort
    // across all fields rather than selectively dropping centered passages.
    if ([...verse,...chorus].some(r=>r.metrics.side_db<=-120 || r.metrics.side_db>0)) {
      excluded_songs.insufficient_stereo++
      continue
    }
    const v = passages(verse), c = passages(chorus)
    if (!v || !c) { excluded_songs.incomplete_passage_identity++; continue }
    if (ambiguous([...v,...c])) { excluded_songs.ambiguous_passage++; continue }
    eligible.set(key,[...verse,...chorus])
    repeated_readings += verse.length+chorus.length-v.length-c.length
    for (const k of fields) changes[k].push(center(c,k)-center(v,k))
    count++
  }
  const metrics = Object.fromEntries(fields.map(k=>[k,summarize(changes[k],excluded_songs)]))
  return {version:1,change:'chorus_minus_verse',count,repeated_readings,excluded_records,excluded_songs,metrics,
    ...reuseWarning(records,'mix',eligible,self),
    ...(backing?{backing_context:backingContext(records,eligible,self)}:{}),
    limitations:[
      'Release, recording and section labels are user supplied. Side energy cannot verify the original channel layout.',
      'Within one recording, matching times and measurements across passages leave reuse uncertain. Affected recordings are withheld.',
      'Full-mix changes include arrangement and mastering. They cannot isolate the vocal or identify processing settings.'
    ]}
}

function main(args) {
  const options = {library:{type:'string'},song:{type:'string'},backing:{type:'boolean'},'confirm-aligned-editions':{type:'boolean'}}
  const {values,tokens} = parseArgs({args,options,tokens:true})
  const backing = values.backing, confirmAlignedEditions = values['confirm-aligned-editions']
  if (tokens.length!==Object.keys(values).length || !values.library?.trim() || !values.song ||
      backing!==confirmAlignedEditions) throw Error('Invalid arguments')
  const result = spawnSync(process.execPath,[path.join(__dirname,'reference.cjs'),'list','--library='+values.library],
    {encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:32*1024*1024})
  if (result.status!==0) throw Error('Cannot read reference library')
  const listing = JSON.parse(result.stdout)
  if (!listing.ok || listing.version!==1 || !Array.isArray(listing.records)) throw Error('Invalid listing')
  return contrast(listing.records,values.song,{backing,confirmAlignedEditions})
}

module.exports = {contrast}
if (require.main===module) {
  try { console.log(JSON.stringify({ok:true,...main(process.argv.slice(2))})) }
  catch {
    console.log(JSON.stringify({ok:false,error:'Check --library DIR --song KEY. Use --backing and --confirm-aligned-editions together only after checking sections, editions and alignment.'}))
    process.exitCode = 1
  }
}
