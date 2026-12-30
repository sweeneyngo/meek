// Read validated paired records through the existing CLI. Never forward its
// private listing, even when validation fails.
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const {parseArgs} = require('node:util')
const {quantile,passageGroups,opposite} = require('./targets.cjs')
const {reuseWarning} = require('./pair-targets.cjs')

const ascending = (a,b)=>a-b
const median = values=>quantile(values.sort(ascending))
const rounded = value=>Math.round(value*1000)/1000 || 0

function sectionMedian(rows,field) {
  const values = rows.map(r=>r.metrics[field])
  // A single reading or identical repeats cannot depend on the grouping.
  if (values.every(v=>v===values[0])) return values[0]
  const passages = passageGroups(rows)
  if (!passages) return null
  return median(passages.map(group=>median(group.map(r=>r.metrics[field]))))
}

function compare(songs,candidateRows,source,field) {
  const changes = []
  const voters = new Map()
  const excluded = {verse_only:0,chorus_only:0,neither:0,incomplete_passage_identity:0}
  const usable = row=>row.metrics[field]!==null
  for (const [key,song] of songs) {
    const verse = song.verse.filter(usable), chorus = song.chorus.filter(usable)
    if (!verse.length || !chorus.length) {
      excluded[verse.length?'verse_only':chorus.length?'chorus_only':'neither']++
      continue
    }
    const v = sectionMedian(verse,field), c = sectionMedian(chorus,field)
    if (v===null || c===null) {
      excluded.incomplete_passage_identity++
      continue
    }
    changes.push(c-v)
    voters.set(key,verse.concat(chorus))
  }
  changes.sort(ascending)
  const count = changes.length
  // Removing the maximum and minimum bounds all single-recording omissions.
  const held = count<2 ? null : [quantile(changes.slice(0,-1)),quantile(changes.slice(1))]
  let reason = null
  if (excluded.incomplete_passage_identity) reason = 'incomplete_passage_identity'
  else if (!count) reason = 'no_matched_recordings'
  else if (held && opposite(held,0)) reason = 'unstable_direction'
  else if (source==='estimate') reason = 'estimates_only'
  else if (source!=='master' || count<4) reason = 'limited_reference_evidence'
  return {count,excluded,median_change_db:count?rounded(quantile(changes)):null,
    holdout_range_db:held?.map(rounded) ?? null,status:reason?'fallback':'descriptive',reason,
    ...reuseWarning(voters,candidateRows.filter(usable))}
}

function sections(records,{song,source}) {
  if (typeof song!=='string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(song) ||
      /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(song) || !['master','personal','estimate'].includes(source)) {
    throw Error('Invalid song key or source')
  }
  const self = song.toLowerCase()
  const songs = new Map()
  const candidateRows = []
  const excluded_records = {self:0,unchecked_estimates:0}
  for (const row of records) {
    if (row.type!==source || !['verse','chorus'].includes(row.section)) continue
    const key = row.song.toLowerCase()
    if (key===self) { excluded_records.self++; candidateRows.push(row); continue }
    if (source==='estimate' && ![6,9].includes(row.version)) { excluded_records.unchecked_estimates++; continue }
    if (!songs.has(key)) songs.set(key,{verse:[],chorus:[]})
    songs.get(key)[row.section].push(row)
  }
  return {version:1,source,change:'chorus_minus_verse',excluded_records,
    prominence:compare(songs,candidateRows,source,'prominence_db'),
    depth:compare(songs,candidateRows,source,'depth_db'),
    limitations:[
      'Check recording identity and section labels by ear. Different metrics may cover different recordings.',
      'Changes describe this source only. Return level cannot establish perceived depth. No mix settings change.'
    ]}
}

function main(args) {
  const options = {library:{type:'string'},song:{type:'string'},source:{type:'string'}}
  const {values,tokens} = parseArgs({args,options,tokens:true})
  if (tokens.length!==3 || !Object.keys(options).every(k=>values[k]?.trim())) throw Error('Invalid arguments')
  const result = spawnSync(process.execPath,[path.join(__dirname,'reference.cjs'),
    'list','--pairs','--library='+values.library],
    {encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:32*1024*1024})
  if (result.status!==0) throw Error('Cannot read paired library')
  const listing = JSON.parse(result.stdout)
  if (!listing.ok || listing.version!==3 || !Array.isArray(listing.records)) throw Error('Invalid listing')
  return sections(listing.records,values)
}

module.exports = {sections}
if (require.main===module) {
  try { console.log(JSON.stringify({ok:true,...main(process.argv.slice(2))})) }
  catch {
    console.log(JSON.stringify({ok:false,error:'Check the paired library and supply --library DIR --song KEY --source master|personal|estimate once each.'}))
    process.exitCode = 1
  }
}
