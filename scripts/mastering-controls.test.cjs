const test = require('node:test')
const assert = require('node:assert/strict')
const {controls} = require('./mastering-controls.cjs')

test('aligned mix minus backing can reverse with only broadband master compression',()=>{
  const {baseline,trim_down,trim_up,center_up,compressed} = controls()
  const fields = ['low_mid_db','high_db','dynamics_db']
  const near = (value,expected,tolerance) =>
    assert.ok(Math.abs(value-expected)<=tolerance,`${value} outside ${expected} ± ${tolerance} dB`)

  // Confirm that the samples actually changed level before checking invariance.
  for (const [row,trim] of [[trim_down,-6],[trim_up,6]]) {
    near(row.mix_rms_dbfs-baseline.mix_rms_dbfs,trim,.002)
    for (const k of fields) near(row.mix_minus_backing[k],baseline.mix_minus_backing[k],.002)
  }
  for (const row of [baseline,trim_down,trim_up,center_up]) assert.equal(row.max_gain_reduction_db,0)
  near(compressed.max_gain_reduction_db,2.543,.01)

  // Fixed-seed regression bounds, including the sign of each difference.
  for (const [row,expected] of [[baseline,[-.733,.210,1.355]],
    [center_up,[-2.149,.515,3.888]],[compressed,[.556,-.201,-1.073]]]) {
    fields.forEach((k,i)=>near(row.mix_minus_backing[k],expected[i],.01))
  }
})
