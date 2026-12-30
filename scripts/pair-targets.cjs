// Inputs are validated paired records. Only aggregate numbers leave this module.
const types = ['master','personal','estimate']
const rounded = x => Math.round(x*1000)/1000 || 0
const ascending = (a,b) => a-b
const {quantile,passageGroups,opposite,distribution,unstableSource} = require('./targets.cjs')

// Compare complete readings before display rounding. Passage keys are local
// to each recording. Neither they nor a matching summary establish identity.
function readingKey({version,type,section,start,end,metrics:m}) {
  if (type==='estimate' && ![6,9].includes(version)) return null
  const values=[section,start,end,m.prominence_db,m.depth_db,m.depth_status,m.active_blocks,
    m.paired_blocks,m.depth_active_blocks,m.depth_blocks]
  if (values.includes(undefined)) return null
  const shared=values.join(',')
  const split=m.direct_only_blocks!=null
  if (split) values.push(m.direct_only_blocks,m.returns_only_blocks)
  return {shared,split,legacy:[3,5,6].includes(version),exact:split?values.join(','):shared}
}

// Callers select eligible rows for one metric and source. A recording can
// contribute multiple sections but matches only within the same section.
function reuseWarning(songs,candidateRows) {
  const exact=new Map(), legacy=new Map(), measured=new Map()
  function index(map,key,song) {
    if (!map.has(key)) map.set(key,{songs:new Set(),candidate:false})
    const bucket=map.get(key)
    if (song===null) bucket.candidate=true
    else bucket.songs.add(song)
  }
  function add(row,song) {
    const reading=readingKey(row)
    if (!reading) return
    index(exact,reading.exact,song)
    if (reading.split) index(measured,reading.shared,song)
    else if (reading.legacy) index(legacy,reading.shared,song)
  }
  for (const row of candidateRows) add(row,null)
  for (const [song,rows] of songs) for (const row of rows) add(row,song)

  // Look across the two formats only. Never match conflicting measured splits
  // to each other or infer a split for an older record.
  function collect(from,to,peers,candidates) {
    for (const [key,bucket] of from) {
      const other=to.get(key)
      if (!other) continue
      for (const song of bucket.songs) {
        if (other.candidate) candidates.add(song)
        if (other.songs.size>(other.songs.has(song)?1:0)) peers.add(song)
      }
    }
  }
  const peers=new Set(), candidates=new Set(), oldPeers=new Set(), oldCandidates=new Set()
  collect(exact,exact,peers,candidates)
  collect(legacy,measured,oldPeers,oldCandidates)
  collect(measured,legacy,oldPeers,oldCandidates)
  for (const song of peers) oldPeers.delete(song)
  for (const song of candidates) oldCandidates.delete(song)
  const warnings={}
  if (peers.size || candidates.size) warnings.reuse_warning={
    peer_matches:peers.size,candidate_matches:candidates.size,
    advice:'Different recording labels share a section window and all paired readings. Check aliases. Independent recordings can match. Votes are unchanged.'}
  if (oldPeers.size || oldCandidates.size) warnings.legacy_reuse_warning={
    peer_matches:oldPeers.size,candidate_matches:oldCandidates.size,
    advice:'Different labels share a window and all common readings. The older activity split is unknown. Independent recordings can match. Votes are unchanged.'}
  return warnings
}

// Report only within-group direction changes. A singleton's internal zero
// represents an empty comparison, not a measured delta.
function holdoutReport({held,delta}) {
  if (held.size<2) return {holdout_delta_range_db:null,holdout_reversal:null}
  let low=Infinity, high=-Infinity
  for (const d of held.values()) {
    low=Math.min(low,d)
    high=Math.max(high,d)
  }
  return {holdout_delta_range_db:[rounded(low),rounded(high)],
    holdout_reversal:opposite([delta,low,high],0)}
}

function summarize(type,songs,candidate,checks,field) {
  const value=row=>row.metrics[field]
  const centers=new Map()
  let unstable=false, weighted=0, incomplete=0
  const splits={same_passage:0,different_passages_only:0,unresolved:0}
  const crosses=sorted=>opposite([sorted[0],sorted.at(-1)],candidate)
  for (const [song,rows] of songs) {
    const repeats=rows.map(value).sort(ascending)
    const groups=passageGroups(rows)?.map(group=>group.map(value).sort(ascending))
    // Check raw directions before aggregation. Even a median exactly on
    // the candidate must not hide contradictory estimates.
    if (type==='estimate' && crosses(repeats)) {
      unstable=true
      if (!groups) splits.unresolved++
      else if (groups.some(crosses)) splits.same_passage++
      else splits.different_passages_only++
    }
    if (groups) weighted++
    // Identical readings give the same median under any grouping.
    else if (type!=='estimate' && repeats[0]!==repeats.at(-1)) incomplete++
    const votes=groups?groups.map(group=>quantile(group)).sort(ascending):repeats
    centers.set(song,quantile(votes))
  }
  const check=distribution(centers,candidate)
  checks.push(check)
  const {values,center:median}=check
  const count=values.length
  const interval=count>=4?'middle_half':count>=2?'observed':'single'
  const bounds=count>=4?[.25,.75]:[0,1]
  const range_db=count===1?null:bounds.map(p=>rounded(quantile(values,p)))
  return {type,count,median_db:rounded(median),delta_db:check.delta,range_db,interval,unstable,...holdoutReport(check),
    passage_weighted_songs:weighted,...(type==='estimate'?{splits}:{incomplete_passage_songs:incomplete})}
}

function compare(records,candidate,source,field) {
  const x=candidate.metrics[field]
  const groups=[], excluded={self:0,unmatched:0,missing_components:0,insufficient_overlap:0}
  if (candidate.type==='estimate') excluded.unchecked_estimates=0
  if (x===null) return {candidate_db:null,groups,excluded,count:0,status:'unavailable',reason:candidate.metrics.depth_status}
  const self=candidate.song.toLowerCase(), estimate=candidate.type==='estimate'
  const sources=new Map(types.map(type=>[type,new Map()]))
  const candidateRows=new Map(types.map(type=>[type,[candidate]]))
  const unique=new Set()
  for (const row of records) {
    const song=row.song.toLowerCase()
    if (song===self) {
      excluded.self++
      // A saved edition of the candidate can also appear under another label.
      if (row.section===candidate.section && (row.type!=='estimate' || [6,9].includes(row.version)))
        candidateRows.get(row.type).push(row)
      continue
    }
    if (row.section!==candidate.section || (row.type==='estimate')!==estimate || (source && row.type!==source)) {
      excluded.unmatched++
      continue
    }
    const value=row.metrics[field]
    if (value===null) { excluded[row.metrics.depth_status]++; continue }
    // Legacy estimates store only summaries, so they cannot be checked retrospectively.
    if (estimate && ![6,9].includes(row.version)) { excluded.unchecked_estimates++; continue }
    const songs=sources.get(row.type)
    if (!songs.has(song)) songs.set(song,[])
    songs.get(song).push(row)
    unique.add(song)
  }
  const checks=[]
  for (const [type,songs] of sources) if (songs.size) {
    groups.push({...summarize(type,songs,x,checks,field),...reuseWarning(songs,candidateRows.get(type))})
  }
  groups.forEach((group,i)=>{ group.unstable ||= unstableSource(checks[i],checks) })
  let reason=null
  if (!groups.length) reason='no_comparable_songs'
  else if (opposite(groups.map(g=>g.delta_db),0)) reason='conflicting_sources'
  else if (groups.some(g=>g.unstable)) reason='unstable_direction'
  else if (estimate) reason='estimates_only'
  else if (!groups.some(g=>g.type==='master' && g.count>=4)) reason='limited_reference_evidence'
  else if (candidate.section==='other') reason='unverified_section'
  else if (groups.some(g=>g.incomplete_passage_songs)) reason='incomplete_passage_identity'
  for (const group of groups) group.delta_db=rounded(group.delta_db)
  return {candidate_db:rounded(x),groups,excluded,count:unique.size,status:reason?'fallback':'descriptive',reason}
}

function pairTargets(records,candidate,source) {
  if (source!==undefined && (!types.includes(source) || (source==='estimate')!==(candidate.type==='estimate'))) {
    throw Error('Incompatible paired reference source')
  }
  return {
    prominence:compare(records,candidate,source,'prominence_db'),
    depth:compare(records,candidate,source,'depth_db')
  }
}

module.exports={pairTargets,reuseWarning}
