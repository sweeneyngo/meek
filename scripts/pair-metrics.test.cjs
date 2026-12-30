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
  assert.deepEqual(pairs.diagnose(x),{metrics:result,diagnostic:null})
  assert.equal(result.uncertain,false)
  assert.equal(result.paired_blocks,12)
  close(result.prominence_db.median,expected)
  close(result.depth_db.median,20*Math.log10(0.25))
  assert.deepEqual([result.direct_only_blocks,result.returns_only_blocks],[0,0])
  delete x.direct
  delete x.returns
  x.type = 'estimate'
  for (let i=0;i<3*block;i++) {
    x.backing[i] *= 2
    x.mix[i] = x.vocal[i]+x.backing[i]
  }
  const estimate = pairs(x)
  assert.deepEqual(pairs.diagnose(x),{metrics:estimate,diagnostic:null})
  assert.equal(estimate.uncertain,true)
  assert.equal(estimate.depth_db,null)
  assert.deepEqual([estimate.direct_only_blocks,estimate.returns_only_blocks],[null,null])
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
  assert.deepEqual([result.direct_only_blocks,result.returns_only_blocks],[11,0])
  assert.deepEqual(result.prominence_db,pairs({...x,direct:null,returns:null}).prominence_db)
  assert.deepEqual(pairs.diagnose(x),{metrics:result,diagnostic:null})
})

test('identical wet signals can have opposite unpaired activity at the overlap threshold',()=>{
  function fade(held) {
    const x=fixture(20*block)
    for(let i=10*block;i<x.direct.length;i++) {
      const sample=x.returns[i]*10**(-1.5*(1+Math.floor(i/block)-10)/20)
      x.direct[i]=held?sample:0
      x.returns[i]=held?0:sample
      x.vocal[i]=sample
      x.mix[i]=sample+x.backing[i]
    }
    return x
  }
  const dry=fade(true), wet=fade(false)
  assert.deepEqual(dry.mix,wet.mix)
  const a=pairs(dry), b=pairs(wet)
  assert.equal(a.depth_status,'available')
  assert.deepEqual([a.depth_active_blocks,a.depth_blocks],[20,10])
  assert.deepEqual([a.direct_only_blocks,a.returns_only_blocks],[10,0])
  assert.deepEqual(b,{...a,direct_only_blocks:0,returns_only_blocks:10})
  close(b.depth_db.median,20*Math.log10(.25))
  // Moving the unpaired blocks to the beginning must give the same counts.
  for(const key of ['direct','returns','vocal','mix','backing']) {
    const samples=wet[key]
    wet[key]=samples.map((_,i)=>samples[(i+10*block)%samples.length])
  }
  assert.deepEqual(pairs(wet),b)
})

test('below-gate audio, joint inactivity and a partial block do not inflate the split',()=>{
  const x=fixture(10*block+block/2)
  for(let i=0;i<x.vocal.length;i++) {
    const b=Math.floor(i/block)
    if(b===6 || b===9 || b===10) x.direct[i]*=.01
    if(b===7 || b===8 || b===9) x.returns[i]*=.01
    x.vocal[i]=x.direct[i]+x.returns[i]
    x.mix[i]=x.vocal[i]+x.backing[i]
  }
  const m=pairs(x)
  assert.deepEqual([m.blocks,m.depth_active_blocks,m.depth_blocks],[10,9,6])
  assert.deepEqual([m.direct_only_blocks,m.returns_only_blocks],[2,1])
})

function rejected(x,code,details={}) {
  assert.equal(pairs(x),null)
  const {metrics,diagnostic} = pairs.diagnose(x)
  assert.equal(metrics,null)
  assert.equal(diagnostic.code,code)
  for (const [key,value] of Object.entries(details)) assert.equal(diagnostic[key],value,key)
  if (code!=='insufficient_overlap') {
    for (const key of ['active_blocks','paired_blocks','required_blocks']) assert(!Object.hasOwn(diagnostic,key))
  }
}

test('diagnostics cover invalid inputs and check the unscored partial tail by role', () => {
  const x = fixture(12*block+2)
  rejected({...x,type:'other'},'invalid_source')
  rejected({...x,direct:null},'invalid_layout')
  rejected({...x,backing:x.backing.subarray(2)},'invalid_layout')
  for (const role of ['mix','vocal','backing','direct','returns']) {
    const tail = value => ({...x,[role]:x[role].slice().fill(value,-1)})
    rejected(tail(NaN),'non_finite',{role})
    rejected(tail(-1),'clipping',{role})
  }
  x.mix[x.mix.length-1] += 0.99e-6
  assert.equal(pairs.diagnose(x).metrics.blocks,12)
  x.mix[x.mix.length-1] += 0.02e-6
  rejected(x,'sum_mismatch',{pair:'vocal_backing'})
})

test('sum, cancellation and scaled-copy failures identify the affected decomposition', () => {
  const x = fixture()
  rejected({...x,returns:x.backing},'sum_mismatch',{pair:'direct_returns'})
  for (const [scale,code] of [[-0.75,'cancellation'],[0.5,'proportional']]) {
    const backing = x.vocal.map(v=>v*scale)
    rejected({...x,backing,mix:x.vocal.map((v,i)=>v+backing[i])},code,{pair:'vocal_backing'})
    const direct = x.vocal.map(v=>v/(1+scale))
    const returns = x.vocal.map((v,i)=>v-direct[i])
    rejected({...x,direct,returns},code,{pair:'direct_returns'})
  }
})

test('overlap reports the stricter minimum, while weak returns only withhold depth', () => {
  for (const [active,required] of [[8,5],[11,6]]) {
    const x = fixture(active*block)
    x.backing.fill(0,required*block)
    x.mix = x.vocal.map((v,i)=>v+x.backing[i])
    assert.equal(pairs.diagnose(x).metrics.paired_blocks,required)
    x.backing.fill(0,(required-1)*block)
    x.mix = x.vocal.map((v,i)=>v+x.backing[i])
    rejected(x,'insufficient_overlap',{pair:'vocal_backing',active_blocks:active,paired_blocks:required-1,required_blocks:required})
  }
  const x = fixture()
  x.returns = x.returns.map(v=>v*0.001)
  x.vocal = x.direct.map((v,i)=>v+x.returns[i])
  x.mix = x.vocal.map((v,i)=>v+x.backing[i])
  const result = pairs(x)
  assert.deepEqual(pairs.diagnose(x),{metrics:result,diagnostic:null})
  assert.equal(result.paired_blocks,12)
  assert.equal(result.depth_status,'insufficient_overlap')
  assert.equal(result.depth_blocks,0)
  assert.equal(result.depth_db,null)
})

// Change the stereo placement once per block, keeping the two full-scale
// signals orthogonal unless a cancellation control explicitly needs a copy.
function placement(pattern,wet=false,copy=false) {
  const {direct:x,returns:y,backing}=fixture(pattern.length*block)
  const a=x.map((v,i)=>v*pattern[Math.floor(i/block)][i%2]/(i%2 ? .7 : 1))
  const b=x.map((v,i)=>(copy?v:y[i])*pattern[Math.floor(i/block)][2+i%2]/(i%2 ? .7 : 1))
  const total=a.map((v,i)=>v+b[i])
  if (!wet) return {type:'known',vocal:a,backing:b,mix:total}
  return {type:'known',returns:a,direct:b,vocal:total,backing,mix:total.map((v,i)=>v+backing[i])}
}

test('mono measures paired changes before taking percentiles, including opposite moves',()=>{
  const one=Math.SQRT2, shift=10*Math.log10(2)
  const repeat=row=>Array(4).fill(row)
  const x=placement([...repeat([.5,.5,one,0]),...repeat([one,0,1,1]),...repeat([2,2,one,0])])
  const result=pairs(x)
  // Comparing separate medians would reverse this sign.
  const mono=result.mono.prominence
  assert.equal(mono.cancellation,null)
  close(mono.change_db.median,shift)
  close(mono.change_db.p10,-shift)
  close(mono.change_db.p90,shift)
  assert.equal(result.mono.depth,null)
  close(pairs(placement(Array(8).fill([one,0,1,1]),true)).mono.depth.change_db.median,-shift)
})

test('a later lost return withholds only the affected mono comparison',()=>{
  const pattern=Array(11).fill([1,1,1,1])
  pattern[0]=[0,0,1,1] // Unpaired silence is excluded by the original stereo gate.
  pattern[7]=[1,-.9999,1,1]
  const m=pairs(placement(pattern,true))
  assert.equal(m.depth_blocks,10)
  assert.equal(m.depth_status,'available')
  assert.deepEqual(m.mono.depth,{change_db:null,cancellation:{role:'returns',offset_ms:700}})
  assert(Number.isFinite(m.mono.prominence.change_db.median))
  assert.deepEqual(pairs(placement(pattern)).mono.prominence.cancellation,{role:'vocal',offset_ms:700})
})

test('trimming a side-only return changes stereo depth but leaves mono lead balance intact',()=>{
  // Center the dry lead and backing. The orthogonal return has equal and
  // opposite channels, so its stereo power adds but its mono sum is zero.
  const {direct,returns,backing}=fixture()
  for (let i=1;i<direct.length;i+=2) {
    direct[i]=direct[i-1]
    backing[i]=backing[i-1]
    returns[i]=-returns[i-1]
  }
  function print(gain) {
    const wet=returns.map(x=>x*gain)
    const vocal=direct.map((x,i)=>x+wet[i])
    const mix=vocal.map((x,i)=>x+backing[i])
    return pairs({type:'known',direct,returns:wet,vocal,backing,mix})
  }
  const on=print(1), trim=print(10**(-3/20))
  close(trim.depth_db.median-on.depth_db.median,-3)
  close(trim.prominence_db.median-on.prominence_db.median,10*Math.log10((16+10**(-3/10))/17))
  for (const m of [on,trim]) {
    close(m.prominence_db.median+m.mono.prominence.change_db.median,20*Math.log10(2))
    assert.deepEqual(m.mono.depth,{change_db:null,cancellation:{role:'returns',offset_ms:0}})
  }
})

test('opposite channels can cancel the mono sum even with identical fold losses',()=>{
  const pattern=Array(10).fill([1,0,0,-1])
  const mix=pairs(placement(pattern,false,true))
  close(mix.prominence_db.median,0)
  assert.deepEqual(mix.mono.prominence,{change_db:null,cancellation:{role:'mix',offset_ms:0}})
  const components=pairs(placement(pattern,true,true))
  assert.equal(components.depth_status,'available')
  assert.deepEqual(components.mono.depth,{change_db:null,cancellation:{role:'vocal',offset_ms:0}})
})
