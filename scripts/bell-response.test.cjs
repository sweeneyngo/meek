const test=require('node:test')
const assert=require('node:assert/strict')
const {score}=require('./bell-response.cjs')
const plan={center:2340,gain:-1,width:.25,low:-1}

// Synthetic triangular dB response on a log-frequency axis. Neither half-gain
// crossing is sampled directly, and both centers occur more than once.
function sweep({center,gain,width,low}=plan) {
  const hz=[175,350,350,center,center,8500,...[-.75,-.25,.25,.75].map(x=>center*2**(x*width))]
  return hz.sort((a,b)=>a-b).map(f=>{
    const a=low*Math.max(0,1-Math.abs(Math.log2(f/350)))
    const b=gain*Math.max(0,1-Math.abs(Math.log2(f/center))/width)
    return {hz:f,low:a,narrow:b,both:a+b}
  })
}

test('log interpolation, repeated centers and cumulative overlapping attenuation',()=>{
  for(const center of [2340,375,1000,4500]) for(const low of [-1,-1.5]) {
    const spec={...plan,center,low}
    const out=score(sweep(spec),spec)
    assert(Math.abs(out.halfGainOctaves-.25)<1e-10)
    assert(Math.abs(out.halfGainQ-5.764)<.001)
    assert(out.maxError<1e-10)
    if(center===375) assert(out.minDb<low-.5)
    else assert.equal(out.minDb,low)
  }
})

test('reject malformed sweeps and faults even on just one repeat',()=>{
  const rows=sweep()
  for(const bad of [[],rows.slice().reverse(),rows.filter(p=>p.hz!==350),rows.filter(p=>p.hz!==2340)]) {
    assert.throws(()=>score(bad,plan))
  }
  for(const [i,patch] of [[0,{hz:NaN}],[0,{low:Infinity}],[0,{narrow:null}],[0,{both:undefined}],
    [0,{narrow:-.08,both:-.08}],[0,{low:.03,both:.03}],[2,{low:-.8,both:-.8}],
    [5,{narrow:-.7,both:-.7}],[5,{both:-1.04}]]) {
    assert.throws(()=>score(rows.map((p,j)=>i===j?{...p,...patch}:p),plan))
  }
})

test('reject wrong width, high measured Q and missing or excessive overlap',()=>{
  assert.throws(()=>score(sweep({...plan,width:.35}),plan),/width/)
  for (const change of [{low:-2},{gain:-1.5},{center:120}]) {
    assert.throws(()=>score(sweep(),{...plan,...change}),/Invalid plan/)
  }
  const leaked=sweep()
  Object.assign(leaked.find(p=>p.hz===350),{narrow:-.1,both:-1.1})
  assert.throws(()=>score(leaked,plan),/low center/)
  const thin={...plan,width:.15}
  assert.throws(()=>score(sweep(thin),plan),/Q/)
  const overlap={...plan,center:375}
  for(const low of [0,-1.04]) {
    const rows=sweep(overlap)
    Object.assign(rows.find(p=>p.hz===375),{low,narrow:low? -1.04:-1,both:low? -2.08:-1})
    assert.throws(()=>score(rows,overlap),low?/Excessive cut/:/cumulative/)
  }
})

test('require the calibrated settings even if a changed sweep agrees with its own plan',()=>{
  for(const patch of [{gain:-.5},{width:.5},{width:.15},{center:2550}]) {
    const other={...plan,...patch}
    assert.throws(()=>score(sweep(other),other),/Invalid plan/)
  }
})

test('limit the residual of the low bell independently at each detector boundary',()=>{
  for(const center of [1000,4500]) {
    const spec={...plan,center}
    const leak=db=>sweep(spec).map(p=>p.hz===center ? {...p,low:db,both:db-1} : p)
    if(center===1000) assert.doesNotThrow(()=>score(leak(-.075),spec))
    else assert.throws(()=>score(leak(-.075),spec),/high center/)
    assert.throws(()=>score(leak(-.16),spec),/high center/)
  }
})
