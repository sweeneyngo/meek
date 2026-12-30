// Input contract: aligned 48 kHz stereo, interleaved, post-fader, same gain.
// All supplied decompositions must null. This checks additivity. Stem identity remains unverified.
const {checkEstimate} = require('./estimate-check.cjs')
const block = 4800 * 2
const limits = Object.freeze({
  block_ms: 100, min_paired_blocks: 5, min_overlap: 0.5,
  floor_dbfs: -60, below_peak_block_db: 30, clip: 1,
  max_sample_error: 1e-6, min_independent_power: 1e-8, min_power_fraction: 0.25,
  min_fold_fraction: 1e-6,
  interpretation: 'Mono changes compare energy ratios on the same stereo-active blocks. Return/direct is a proxy for relative effects level. Additivity cannot prove separation quality.'
})

function distribution(db) {
  db.sort((a,b) => a-b)
  const q = p => {
    const i = p * (db.length-1), j = Math.floor(i)
    return db[j] + (db[Math.ceil(i)] - db[j]) * (i-j)
  }
  return { p10:q(0.1), median:q(0.5), p90:q(0.9) }
}

function requiredBlocks(active) {
  return Math.max(limits.min_paired_blocks,Math.ceil(active*limits.min_overlap))
}

function reject(code,details) {
  return {metrics:null,diagnostic:{code,...details}}
}

// Preserve every paired block. Losing either signal or their sum in mono
// invalidates this comparison, without invalidating the stereo measurement.
function foldChange(paired,roles,a,b,sum) {
  const changes=[]
  for (const {power,mono,offset_ms} of paired) {
    const lost = [a,b].find(j=>mono[j] < limits.min_fold_fraction*power[j])
    if (lost!==undefined || mono[sum] < limits.min_power_fraction*(mono[a]+mono[b])) {
      return {change_db:null,cancellation:{role:roles[lost??sum],offset_ms}}
    }
    changes.push(10*Math.log10((mono[a]/power[a])/(mono[b]/power[b])))
  }
  return {change_db:distribution(changes),cancellation:null}
}

// Only fixed signal roles and aggregate counts may enter a diagnostic.
function diagnose(input) {
  const { vocal, backing, direct, returns, mix, type } = input ?? {}
  if (!['known','estimate'].includes(type)) return reject('invalid_source')
  const wet = direct != null || returns != null
  const roles = wet ? ['vocal','backing','direct','returns','mix'] : ['vocal','backing','mix']
  const stems = roles.map(role=>input[role])
  if (!stems.every(s => s instanceof Float64Array && s.length === vocal.length) ||
      vocal.length % 2 || vocal.length < block * limits.min_paired_blocks) return reject('invalid_layout')
  const rows = [], peaks = Array(stems.length-1).fill(0)
  let cross = 0, directCross = 0
  const totals=Array(stems.length).fill(0)
  for (let offset = 0; offset < vocal.length; offset += block) {
    const end = Math.min(vocal.length,offset+block)
    const power = Array(stems.length).fill(0), mono = Array(stems.length).fill(0)
    for (let i = offset; i < end; i++) {
      for (let j = 0; j < stems.length; j++) {
        const s = stems[j][i]
        if (!Number.isFinite(s)) return reject('non_finite',{role:roles[j]})
        if (Math.abs(s) >= limits.clip) return reject('clipping',{role:roles[j]})
        power[j] += s*s
        // Average L and R, then count both copies to match stereo energy.
        if (i%2) mono[j] += (stems[j][i-1]+s)**2/2
      }
      cross+=vocal[i]*backing[i]
      if (wet) directCross+=direct[i]*returns[i]
      if (Math.abs(vocal[i]+backing[i]-mix[i]) > limits.max_sample_error) return reject('sum_mismatch',{pair:'vocal_backing'})
      if (wet && Math.abs(direct[i]+returns[i]-vocal[i]) > limits.max_sample_error) return reject('sum_mismatch',{pair:'direct_returns'})
    }
    for(let j=0;j<power.length;j++) totals[j]+=power[j]
    const [v,b,d,r] = power
    if (power.at(-1) < limits.min_power_fraction*(v+b)) return reject('cancellation',{pair:'vocal_backing'})
    if (wet && v < limits.min_power_fraction*(d+r)) return reject('cancellation',{pair:'direct_returns'})
    // Verify even a partial tail but keep all scored windows equal in duration.
    if (end-offset !== block) continue
    rows.push({power,mono,offset_ms:rows.length*limits.block_ms})
    for (let j = 0; j < peaks.length; j++) peaks[j] = Math.max(peaks[j],power[j])
  }
  // A scaled copy passed as both sources can sum exactly. Reject an effectively
  // rank-one decomposition even when the reported mix matches sample by sample.
  function duplicate(a,b,product) {
    return totals[a]*totals[b]>0 && product**2 >= (1-limits.min_independent_power)*totals[a]*totals[b]
  }
  if (duplicate(0,1,cross)) return reject('proportional',{pair:'vocal_backing'})
  if (wet && duplicate(2,3,directCross)) return reject('proportional',{pair:'direct_returns'})
  const gates = peaks.map(p => Math.max(block*10**(limits.floor_dbfs/10),p*10**(-limits.below_peak_block_db/10)))
  // Extra direct and return evidence must never change the prominence windows.
  const ratio = (a,b,sum) => {
    const active = rows.filter(({power}) => power[a]>=gates[a] || power[b]>=gates[b])
    const paired = active.filter(({power}) => power[a]>=gates[a] && power[b]>=gates[b])
    // In the active union, falling below b's gate means only a qualified.
    // These counts describe coverage, without classifying the order of blocks.
    const aOnly = active.filter(({power}) => power[b]<gates[b]).length
    const required = requiredBlocks(active.length)
    const supported = paired.length >= required
    return {active:active.length, paired:paired.length, aOnly, bOnly:active.length-paired.length-aOnly,
      required, rows:paired,
      db:supported ? distribution(paired.map(({power}) => 10*Math.log10(power[a]/power[b]))) : null,
      mono:supported ? foldChange(paired,roles,a,b,sum) : null}
  }
  const prominence = ratio(0,1,roles.length-1)
  if (!prominence.db) return reject('insufficient_overlap',{
    pair:'vocal_backing',block_ms:limits.block_ms,active_blocks:prominence.active,
    paired_blocks:prominence.paired,required_blocks:prominence.required
  })
  let sensitivity
  if (type==='estimate') {
    sensitivity=checkEstimate(vocal,backing,prominence.rows,gates[0],prominence.required,
      prominence.db.median,distribution)
    if (sensitivity.failed) return reject(sensitivity.shared_blocks ? 'shared_content' : 'gate_sensitive',{
      pair:'vocal_backing',block_ms:limits.block_ms,paired_blocks:prominence.paired,...sensitivity
    })
  }
  const depth = wet ? ratio(3,2,0) : null
  const metrics = { type, uncertain:type==='estimate', blocks:rows.length, active_blocks:prominence.active,
    paired_blocks:prominence.paired, prominence_db:prominence.db, depth_db:depth?.db ?? null,
    mono:{prominence:prominence.mono,depth:depth?.mono ?? null},
    depth_blocks:depth?.paired ?? 0, depth_active_blocks:depth?.active ?? 0,
    direct_only_blocks:depth?.bOnly ?? null, returns_only_blocks:depth?.aOnly ?? null,
    depth_status:!depth ? 'missing_components' : !depth.db ? 'insufficient_overlap' : 'available', limits }
  if (sensitivity) metrics.estimate_check=sensitivity
  return {metrics,diagnostic:null}
}

module.exports = input=>diagnose(input).metrics
module.exports.diagnose = diagnose
module.exports.requiredBlocks = requiredBlocks
