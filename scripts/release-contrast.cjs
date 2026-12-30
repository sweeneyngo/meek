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

function contrast(records,song) {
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
  let count = 0, repeated_readings = 0
  for (const {verse,chorus} of songs.values()) {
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
    repeated_readings += verse.length+chorus.length-v.length-c.length
    for (const k of fields) changes[k].push(center(c,k)-center(v,k))
    count++
  }
  const metrics = Object.fromEntries(fields.map(k=>[k,summarize(changes[k],excluded_songs)]))
  return {version:1,change:'chorus_minus_verse',count,repeated_readings,excluded_records,excluded_songs,metrics,
    limitations:[
      'Release, recording and section labels are user supplied. Side energy cannot verify the original channel layout.',
      'Matching times and measurements across passages leave reuse uncertain. Affected recordings are withheld.',
      'Full-mix changes include arrangement and mastering. They cannot isolate the vocal or identify processing settings.'
    ]}
}

function main(args) {
  const options = {library:{type:'string'},song:{type:'string'}}
  const {values,tokens} = parseArgs({args,options,tokens:true})
  if (tokens.length!==2 || !values.library?.trim() || !values.song) throw Error('Invalid arguments')
  const result = spawnSync(process.execPath,[path.join(__dirname,'reference.cjs'),'list','--library='+values.library],
    {encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:32*1024*1024})
  if (result.status!==0) throw Error('Cannot read reference library')
  const listing = JSON.parse(result.stdout)
  if (!listing.ok || listing.version!==1 || !Array.isArray(listing.records)) throw Error('Invalid listing')
  return contrast(listing.records,values.song)
}

module.exports = {contrast}
if (require.main===module) {
  try { console.log(JSON.stringify({ok:true,...main(process.argv.slice(2))})) }
  catch {
    console.log(JSON.stringify({ok:false,error:'Check the reference library and supply --library DIR --song KEY once each.'}))
    process.exitCode = 1
  }
}
