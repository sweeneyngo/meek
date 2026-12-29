// Inputs are validated paired records. Only aggregate numbers leave this module.
const types = ['master','personal','estimate']
const rounded = x => Math.round(x*1000)/1000 || 0
const ascending = (a,b) => a-b
const straddles = (a,b,x) => a<x && x<b

const {quantile} = require('./targets.cjs')

// Two independent clips may both start at zero. Only an explicit passage
// key links repeated measurements within one source type, song and section.
function passageGroups(rows) {
  const groups=new Map()
  for (const {value,passage,start,end} of rows) {
    if (!passage) return null
    const key=passage.toLowerCase()
    const frames=Math.round(end*48000)-Math.round(start*48000)
    if (!groups.has(key)) groups.set(key,{frames,values:[]})
    const group=groups.get(key)
    if (group.frames!==frames) return null
    group.values.push(value)
  }
  return [...groups.values()].map(group=>group.values.sort(ascending))
}

function summarize(type,songs,candidate) {
  const values=[]
  let unstable=false, weighted=0, incomplete=0
  const splits={same_passage:0,different_passages_only:0,unresolved:0}
  const crosses=sorted=>straddles(sorted[0],sorted.at(-1),candidate)
  for (const rows of songs.values()) {
    const repeats=rows.map(r=>r.value).sort(ascending)
    const groups=passageGroups(rows)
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
    values.push(quantile(votes))
  }
  values.sort(ascending)
  const count=values.length, median=quantile(values)
  const interval=count>=4?'middle_half':count>=2?'observed':'single'
  const bounds=count>=4?[.25,.75]:[0,1]
  const range_db=count===1?null:bounds.map(p=>rounded(quantile(values,p)))
  // Omitting the largest or smallest song bounds all leave-one-out medians.
  if (count>=4 && straddles(quantile(values.slice(0,-1)),quantile(values.slice(1)),candidate)) unstable=true
  return {type,count,median_db:rounded(median),delta_db:candidate-median,range_db,interval,unstable,
    passage_weighted_songs:weighted,...(type==='estimate'?{splits}:{incomplete_passage_songs:incomplete})}
}

function compare(records,candidate,source,field) {
  const x=candidate.metrics[field]
  const groups=[], excluded={self:0,unmatched:0,missing_components:0,insufficient_overlap:0}
  if (candidate.type==='estimate') excluded.unchecked_estimates=0
  if (x===null) return {candidate_db:null,groups,excluded,count:0,status:'unavailable',reason:candidate.metrics.depth_status}
  const self=candidate.song.toLowerCase(), estimate=candidate.type==='estimate'
  const sources=new Map(types.map(type=>[type,new Map()]))
  const unique=new Set()
  for (const row of records) {
    const song=row.song.toLowerCase()
    if (song===self) { excluded.self++; continue }
    if (row.section!==candidate.section || (row.type==='estimate')!==estimate || (source && row.type!==source)) {
      excluded.unmatched++
      continue
    }
    const value=row.metrics[field]
    if (value===null) { excluded[row.metrics.depth_status]++; continue }
    // Legacy estimates store only summaries, so they cannot be checked retrospectively.
    if (estimate && row.version!==6) { excluded.unchecked_estimates++; continue }
    const songs=sources.get(row.type)
    if (!songs.has(song)) songs.set(song,[])
    songs.get(song).push({value,passage:row.passage,start:row.start,end:row.end})
    unique.add(song)
  }
  for (const [type,songs] of sources) if (songs.size) groups.push(summarize(type,songs,x))
  let reason=null
  if (!groups.length) reason='no_comparable_songs'
  else if (groups.some(g=>g.delta_db<0) && groups.some(g=>g.delta_db>0)) reason='conflicting_sources'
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

module.exports={pairTargets}
