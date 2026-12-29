const test = require('node:test')
const assert = require('node:assert/strict')
const pairs = require('./pair-metrics.cjs')

// Orthogonal tones over exact 100 ms periods. Unequal L/R prevents a channel
// shift from passing as the same waveform. Wet RMS = 1/4 of direct RMS.
const block = 9600
function fixture(length = 12*block) {
  const tone = (hz,gain) => Float64Array.from({length},(_,i) =>
    gain*(i%2 ? 0.7 : 1)*Math.sin(2*Math.PI*hz*Math.floor(i/2)/48000))
  const direct = tone(250,0.12), returns = tone(700,0.03)
  const vocal = direct.map((x,i) => x+returns[i])
  const backing = tone(410,0.06)
  return { type:'known', vocal, backing, direct, returns, mix:vocal.map((x,i) => x+backing[i]) }
}
const close = (a,b) => assert(Math.abs(a-b)<1e-7, a+' vs '+b)

test('verified ratios, robust spread, and optional depth', () => {
  const x = fixture()
  const expected = 10*Math.log10((0.12**2+0.03**2)/0.06**2)
  const result = pairs(x)
  assert.equal(result.uncertain,false)
  assert.equal(result.paired_blocks,12)
  close(result.prominence_db.median,expected)
  close(result.depth_db.median,20*Math.log10(0.25))
  delete x.direct
  delete x.returns
  x.type = 'estimate'
  for (let i=0;i<3*block;i++) {
    x.backing[i] *= 2
    x.mix[i] = x.vocal[i]+x.backing[i]
  }
  const estimate = pairs(x)
  assert.equal(estimate.uncertain,true)
  assert.equal(estimate.depth_db,null)
  close(estimate.prominence_db.p10,expected-20*Math.log10(2))
  close(estimate.prominence_db.median,expected)
  close(estimate.prominence_db.p90,expected)
})

test('verify every sample including the partial tail and both component sums', () => {
  const x = fixture(12*block+2)
  assert.equal(pairs(x).blocks,12)
  assert.equal(pairs({...x,backing:x.backing.slice().copyWithin(0,2)}),null)
  assert.equal(pairs({...x,returns:x.backing}),null)
  assert.equal(pairs({...x,direct:undefined}),null)
  assert.equal(pairs({...x,mix:x.mix.subarray(2)}),null)
  assert.equal(pairs({...x,vocal:new Float32Array(x.vocal)}),null)
  assert.equal(pairs({...x,type:'other'}),null)
  assert.equal(pairs(fixture(10*block+1)),null)
  x.mix[x.mix.length-1] += 0.001
  assert.equal(pairs(x),null)
  x.type = 'estimate'
  assert.equal(pairs(x),null)
  x.mix[x.mix.length-1] = NaN
  assert.equal(pairs(x),null)
})

test('even additive inputs must pass overlap, clipping, and cancellation checks', () => {
  const x = fixture()
  const withBed = backing => pairs({...x,backing,mix:x.vocal.map((v,i) => v+backing[i])})
  const half = x.backing.slice().fill(0,0,6*block)
  assert.equal(withBed(half).paired_blocks,6)
  assert.equal(withBed(half.fill(0,0,7*block)),null)
  assert.equal(withBed(half.fill(0)),null)
  assert.equal(withBed(x.backing.slice().fill(1,0,1)),null)
  assert.equal(withBed(x.vocal.map(v => -0.9*v)),null)
  assert.equal(withBed(x.vocal.map(v => 0.5*v)),null)
  assert.equal(pairs({...x,direct:x.vocal.map(v => 4*v),returns:x.vocal.map(v => -3*v)}),null)
  assert.equal(pairs(fixture(4*block)),null)
})

test('sparse effects never bias the vocal-to-backing windows', () => {
  const x=fixture()
  x.returns.fill(0,0,11*block)
  x.vocal=x.direct.map((v,i)=>v+x.returns[i])
  x.mix=x.vocal.map((v,i)=>v+x.backing[i])
  const result=pairs(x)
  assert.equal(result.paired_blocks,12)
  assert.equal(result.depth_db,null)
  assert.equal(result.depth_status,'insufficient_overlap')
  assert.equal(result.depth_blocks,1)
  assert.deepEqual(result.prominence_db,pairs({...x,direct:null,returns:null}).prominence_db)
})
