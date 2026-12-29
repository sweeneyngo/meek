const test=require('node:test')
const assert=require('node:assert/strict')
const {diagnose}=require('./pair-metrics.cjs')

// Independent noise or a displaced copy of the other backing channel.
// The stereo mix sums exactly even in the contaminated cases.
function example(blocks,{mono=false,lag=0,trim=1,alternate=false}={}) {
  let seed=173
  function noise() {
    seed^=seed<<13
    seed^=seed>>>17
    seed^=seed<<5
    return seed/2147483648
  }
  const backing=new Float64Array(9600*blocks.length)
  const vocal=new Float64Array(backing.length)
  for(let i=0;i<backing.length;i+=2) {
    backing[i]=.2*noise()*trim
    backing[i+1]=mono ? backing[i] : .2*noise()*trim
  }
  for(let i=0;i<vocal.length;i+=2) {
    const block=blocks[Math.floor(i/9600)]
    const flip=alternate && Math.floor(i/960)%2 ? -1 : 1
    const j=i-lag*2
    const lead=.2*noise()*trim
    vocal[i]=block==='copy' ? flip*.3*(backing[j+1]??0) : block*lead
    vocal[i+1]=block==='copy' ? -.25*flip*(backing[j]??0) : block*lead
  }
  return {type:'estimate',vocal,backing,mix:vocal.map((x,i)=>x+backing[i])}
}

test('a few shared blocks cannot supply the minimum overlap for estimates',()=>{
  const blocks=[.4,.4,0,.4,.4,'copy','copy',0,0,0]
  for(const lag of [-1,0,1]) for(const mono of [true,false]) {
    const input=example(blocks,{lag,mono})
    const {metrics,diagnostic:d}=diagnose(input)
    assert.equal(metrics,null)
    assert.equal(d.code,'shared_content')
    assert.equal(d.failed,'overlap')
    assert.equal(d.paired_blocks,6)
    assert.equal(d.required_blocks,5)
    assert.equal(d.retained_blocks,4)
    assert.equal(d.shared_blocks,2)
    assert.equal(d.first_review_ms,500)
    assert.equal(diagnose({...input,type:'known'}).metrics.paired_blocks,6)
  }
})

test('check the median even with sufficient support, without replacing a stable median',()=>{
  const unstable=example([.2,.2,.2,.9,.9,.9,'copy','copy','copy','copy'])
  const loss=diagnose(unstable)
  assert.equal(loss.metrics,null)
  assert.equal(loss.diagnostic.failed,'median')
  assert.equal(loss.diagnostic.retained_blocks,6)

  const stable=example([.4,.4,.4,.4,.4,.4,'copy','copy','copy','copy'])
  const checked=diagnose(stable).metrics
  assert.equal(checked.estimate_check.retained_blocks,6)
  assert.equal(checked.paired_blocks,10)
  assert.equal(checked.uncertain,true)
  const original=diagnose({...stable,type:'known'}).metrics
  assert.deepEqual(checked.prominence_db,original.prominence_db)
  assert(!Object.hasOwn(original,'estimate_check'))
})

test('marginal independent vocals give an activity warning, never a claim of bleed',()=>{
  for(const trim of [1,.7]) {
    const input=example([.5,.5,.5,.5,.02,.02,0,0,0,0],{trim})
    const {diagnostic:d}=diagnose(input)
    assert.equal(d.code,'gate_sensitive')
    assert.equal(d.failed,'overlap')
    assert.equal(d.first_review_ms,400)
    assert.equal(d.marginal_blocks,2)
    assert.equal(d.shared_blocks,0)
  }
})

test('relationships that reverse on held-out chunks do not count as predictable',()=>{
  const input=example(Array(10).fill('copy'),{alternate:true})
  const {metrics}=diagnose(input)
  assert.equal(metrics.estimate_check.shared_blocks,0)
  assert.equal(metrics.estimate_check.retained_blocks,10)
  assert.equal(metrics.estimate_check.first_review_ms,null)
  // Earlier physical checks take precedence, even on the last sample.
  input.mix[input.mix.length-1]=1
  assert.equal(diagnose(input).diagnostic.code,'clipping')
})

test('held-out audio confirms short echoes and nonlinear copies despite an exact sum',()=>{
  for(const mode of ['early','late','nonlinear']) {
    const input=example([.2,.2,.2,.2,0,0,0,0,0,0])
    const {vocal,backing,mix}=input
    for(let i=4*9600;i<vocal.length;i++) {
      const delayed=backing[i+(mode==='early'?1:-1)*2*576]??0
      vocal[i]=mode==='nonlinear'?15*backing[i]**3:.12*delayed
      mix[i]=vocal[i]+backing[i]
    }
    const {metrics,diagnostic}=diagnose(input)
    assert.equal(metrics,null,mode)
    assert.equal(diagnostic.code,'shared_content')
    assert.equal(diagnostic.failed,'overlap')
    assert.equal(diagnostic.retained_blocks,4)
  }
})

test('the middle of a block alone cannot establish a delayed copy',()=>{
  const input=example(Array(10).fill(.3))
  for(let i=0;i<input.vocal.length;i++) {
    const j=i%9600
    if(j>=3840 && j<5760) {
      input.vocal[i]=.3*input.backing[i-576*2]
      input.mix[i]=input.vocal[i]+input.backing[i]
    }
  }
  const {metrics}=diagnose(input)
  assert.equal(metrics.estimate_check.retained_blocks,10)
  assert.equal(metrics.estimate_check.shared_blocks,0)
})
