// Input contract: aligned 48 kHz stereo, interleaved, post-fader, same gain.
// All supplied decompositions must null. This checks additivity. Stem identity remains unverified.
const block = 4800 * 2
const limits = Object.freeze({
  block_ms: 100, min_paired_blocks: 5, min_overlap: 0.5,
  floor_dbfs: -60, below_peak_block_db: 30, clip: 1,
  max_sample_error: 1e-6, min_independent_power: 1e-8, min_power_fraction: 0.25,
  interpretation: 'Stereo energy ratios only. Return/direct is a proxy for relative effects level. Additivity cannot prove separation quality.'
})

function distribution(db) {
  db.sort((a,b) => a-b)
  const q = p => {
    const i = p * (db.length-1), j = Math.floor(i)
    return db[j] + (db[Math.ceil(i)] - db[j]) * (i-j)
  }
  return { p10:q(0.1), median:q(0.5), p90:q(0.9) }
}

module.exports = function pairs(input) {
  const { vocal, backing, direct, returns, mix, type } = input ?? {}
  if (!['known','estimate'].includes(type)) return null
  const wet = direct != null || returns != null
  const stems = wet ? [vocal,backing,direct,returns,mix] : [vocal,backing,mix]
  if (!stems.every(s => s instanceof Float64Array && s.length === vocal.length) ||
      vocal.length % 2 || vocal.length < block * limits.min_paired_blocks) return null
  const rows = [], peaks = Array(stems.length-1).fill(0)
  let cross = 0, directCross = 0
  const totals=Array(stems.length).fill(0)
  for (let offset = 0; offset < vocal.length; offset += block) {
    const end = Math.min(vocal.length,offset+block)
    const power = Array(stems.length).fill(0)
    for (let i = offset; i < end; i++) {
      for (let j = 0; j < stems.length; j++) {
        const s = stems[j][i]
        if (!Number.isFinite(s) || Math.abs(s) >= limits.clip) return null
        power[j] += s*s
      }
      cross+=vocal[i]*backing[i]
      if (wet) directCross+=direct[i]*returns[i]
      if (Math.abs(vocal[i]+backing[i]-mix[i]) > limits.max_sample_error ||
          (wet && Math.abs(direct[i]+returns[i]-vocal[i]) > limits.max_sample_error)) return null
    }
    for(let j=0;j<power.length;j++) totals[j]+=power[j]
    const [v,b,d,r] = power
    if (power.at(-1) < limits.min_power_fraction*(v+b) || (wet && v < limits.min_power_fraction*(d+r))) return null
    // Verify even a partial tail but keep all scored windows equal in duration.
    if (end-offset !== block) continue
    rows.push(power)
    for (let j = 0; j < peaks.length; j++) peaks[j] = Math.max(peaks[j],power[j])
  }
  // A scaled copy passed as both sources can sum exactly. Reject an effectively
  // rank-one decomposition even when the reported mix matches sample by sample.
  function duplicate(a,b,product) {
    return totals[a]*totals[b]>0 && product**2 >= (1-limits.min_independent_power)*totals[a]*totals[b]
  }
  if (duplicate(0,1,cross) || (wet && duplicate(2,3,directCross))) return null
  const gates = peaks.map(p => Math.max(block*10**(limits.floor_dbfs/10),p*10**(-limits.below_peak_block_db/10)))
  // Extra direct and return evidence must never change the prominence windows.
  const ratio = (a,b) => {
    const active = rows.filter(row => row[a]>=gates[a] || row[b]>=gates[b])
    const paired = active.filter(row => row[a]>=gates[a] && row[b]>=gates[b])
    const enough = paired.length >= limits.min_paired_blocks && paired.length >= active.length*limits.min_overlap
    return {active:active.length, paired:paired.length,
      db:enough ? distribution(paired.map(row => 10*Math.log10(row[a]/row[b]))) : null}
  }
  const prominence = ratio(0,1)
  if (!prominence.db) return null
  const depth = wet ? ratio(3,2) : null
  return { type, uncertain:type==='estimate', blocks:rows.length, active_blocks:prominence.active,
    paired_blocks:prominence.paired, prominence_db:prominence.db, depth_db:depth?.db ?? null,
    depth_blocks:depth?.paired ?? 0, depth_active_blocks:depth?.active ?? 0,
    depth_status:!depth ? 'missing_components' : !depth.db ? 'insufficient_overlap' : 'available', limits }
}
