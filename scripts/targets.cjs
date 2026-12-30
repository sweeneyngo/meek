// Pure comparison over validated local records. No paths, IDs or song keys leave this module.
const roles = Object.freeze(['mix','backing','wet','direct','return'])
const sections = ['verse','chorus','bridge','other']
const types = ['master','personal','estimate']
const fields = ['low_mid_db','high_db','dynamics_db']

const key = x => typeof x === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(x) ? x.toLowerCase() : null
const valid = x => fields.every(k => Number.isFinite(x?.[k]) && Math.abs(x[k])<=150) && x.dynamics_db>=0
const rounded = x => Math.round(x*1000)/1000
// Nested medians can miss a decimal tie by a few floating-point steps.
// Ignore only arithmetic noise on the bounded dB scale, well below 0.001 dB.
const tolerance = 1e-12
const opposite = (values,x) => values.some(v=>x-v>tolerance) && values.some(v=>v-x>tolerance)

// Linear interpolation between sorted observations. Repeated sections and model runs
// of one song contribute a single median to the distribution in their own source group.
function quantile(sorted,p=.5) {
  const pos = p*(sorted.length-1), i = Math.floor(pos)
  return sorted[i]+(pos-i)*(sorted[Math.ceil(pos)]-sorted[i])
}

// Keep song keys only during comparison. After sorting once, skip the omitted
// position when looking up the two middle values of each reduced sample.
function distribution(votes,x) {
  const sorted = [...votes].sort((a,b)=>a[1]-b[1])
  const values = sorted.map(([,value])=>value)
  const held = new Map()
  const n = values.length
  // A removed singleton contributes no direction to that comparison.
  if (n===1) held.set(sorted[0][0],0)
  else {
    const lo = Math.floor((n-2)/2), hi = Math.ceil((n-2)/2)
    sorted.forEach(([song],i)=>{
      const a = values[lo+(i<=lo?1:0)], b = values[hi+(i<=hi?1:0)]
      held.set(song,x-(a+(b-a)/2))
    })
  }
  const center = quantile(values)
  return {values,center,delta:x-center,held}
}

function unstableSource(group,groups) {
  const {delta,held} = group
  if (opposite([delta,...held.values()],0)) return true
  // A neutral group can become directional against another source. Omit
  // the same recording everywhere, including a singleton that disappears.
  if (Math.abs(delta)>tolerance) return false
  for (const [song,d] of held) {
    if (groups.some(other=>other!==group && opposite([d,other.held.get(song) ?? other.delta],0))) return true
  }
  return false
}

// Different clips can start at zero. Require a complete set of explicit
// keys and consistent duration for each key before reweighting a song.
function passageGroups(rows) {
  const groups = new Map()
  for (const row of rows) {
    const id = key(row.passage)
    if (!id) return null
    const frames = Math.round(row.end*48000)-Math.round(row.start*48000)
    if (!groups.has(id)) groups.set(id,{frames,rows:[]})
    const group = groups.get(id)
    if (group.frames!==frames) return null
    group.rows.push(row)
  }
  return [...groups.values()].map(group=>group.rows)
}

function summarize(type,songs,candidate,checks) {
  const count = songs.size
  const interval = count>=4 ? 'middle_half' : count>=2 ? 'observed' : 'single'
  const median = {}, range = {}, delta = {}, unstable = []
  const bySong = [...songs].map(([song,rows])=>({song,rows,groups:passageGroups(rows)}))
  const passage_weighted_songs = bySong.filter(s=>s.groups).length
  const incomplete_passage_songs = bySong.filter(({rows,groups})=>!groups &&
    fields.some(k=>rows.some(row=>row.metrics[k]!==rows[0].metrics[k]))).length
  for (const field of fields) {
    const x = candidate[field]
    const votes = new Map()
    let split = false
    const reading = row=>row.metrics[field]
    const centerOf = rows=>quantile(rows.map(reading).sort((a,b)=>a-b))
    for (const {song,rows,groups} of bySong) {
      // Keep disagreement visible even when a passage median hides it.
      if (type==='estimate' && opposite(rows.map(reading),x)) split = true
      votes.set(song,groups ? quantile(groups.map(centerOf).sort((a,b)=>a-b)) : centerOf(rows))
    }
    checks[field] = distribution(votes,x)
    const {values,center} = checks[field]
    median[field] = rounded(center)
    delta[field] = checks[field].delta
    range[field] = count === 1 ? null : [
      rounded(quantile(values,count>=4 ? .25 : 0)),
      rounded(quantile(values,count>=4 ? .75 : 1))
    ]
    if (split) unstable.push(field)
  }
  return {type,count,interval,median,range,delta,unstable,passage_weighted_songs,incomplete_passage_songs}
}

function targets(records,{song,role,section,metrics,type}={}) {
  const candidate = key(song)
  if (!Array.isArray(records) || !candidate || !roles.includes(role) || !sections.includes(section) ||
      !valid(metrics) || (type!==undefined && !types.includes(type))) {
    throw Error('Expected a local song key, signal role, section and finite measurements')
  }
  const excluded = {legacy:0,invalid:0,self:0,unmatched:0}
  const sources = new Map(types.map(t=>[t,new Map()]))
  const unique = new Set()
  for (const row of records) {
    if (row?.version===1) { excluded.legacy++; continue }
    const id = key(row?.song)
    const labelled = row?.version===2 && !Object.hasOwn(row,'passage')
    const keyed = row?.version===7 && key(row.passage) && Number.isFinite(row.start) && row.start>=0 &&
      Number.isFinite(row.end) && row.end-row.start>=1 && row.end-row.start<=300
    if (!(labelled || keyed) || !id || !roles.includes(row.role) || !sections.includes(row.section) ||
        !sources.has(row.type) || !valid(row.metrics)) {
      excluded.invalid++
      continue
    }
    if (candidate===id) { excluded.self++; continue }
    if (row.section!==section || row.role!==role || (type && type!==row.type)) {
      excluded.unmatched++
      continue
    }
    const songs = sources.get(row.type)
    if (!songs.has(id)) songs.set(id,[])
    songs.get(id).push(row)
    unique.add(id)
  }
  const groups = [], checks = []
  for (const [kind,songs] of sources) {
    if (!songs.size) continue
    const check = {}
    groups.push(summarize(kind,songs,metrics,check))
    checks.push(check)
  }
  groups.forEach((group,i)=>{
    group.unstable = fields.filter(k=>group.unstable.includes(k) ||
      unstableSource(checks[i][k],checks.map(c=>c[k])))
  })
  // Medians of two three-decimal measurements can lie halfway between display steps.
  const conflicts = fields.filter(k=>opposite(groups.map(g=>g.delta[k]),0))
  for (const g of groups) for (const k of fields) g.delta[k] = rounded(g.delta[k]) || 0
  const unstable = fields.filter(k=>groups.some(g=>g.unstable.includes(k)))
  // Display conventions only. Even four independent songs do not justify a fader or FX move.
  let reason = null
  if (!groups.length) reason = 'no_comparable_songs'
  else if (conflicts.length) reason = 'conflicting_sources'
  else if (unstable.length) reason = 'unstable_direction'
  else if (!groups.some(g=>g.type==='master' && g.count>=4)) reason = 'limited_reference_evidence'
  else if (section==='other') reason = 'unverified_section'
  else if (groups.some(g=>g.incomplete_passage_songs)) reason = 'incomplete_passage_identity'

  return {
    version:2, section, role, count:unique.size, groups, excluded, conflicts, unstable,
    status:reason ? 'fallback' : 'descriptive', reason,
    prominence:{status:'unavailable',reason:'Requires a time-aligned vocal and backing on the same scale.'},
    depth:{status:'unavailable',reason:'Requires direct and return evidence. Stereo width alone is insufficient.'},
    limitations:[
      'One vote per song and source group. Complete passage keys give each excerpt equal weight.',
      'A nonzero incomplete_passage_songs count means unidentified repeats could bias the median. Check the passage labels.',
      'Edition, processing and section labels are unverified. Estimates may contain bleed or lose vocal detail.',
      'Deltas are candidate minus reference median in dB. A range describes the selected passages. It cannot identify plugin settings.',
      'Keep the two-file plan unchanged. Check the backing and compare at matched playback levels.'
    ]
  }
}

module.exports = {targets,roles,quantile,passageGroups,opposite,distribution,unstableSource}
