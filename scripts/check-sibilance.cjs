// Generated controls. Pass "-" as the profile for an offline planning check only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const checkInsert = require('./check-insert.cjs')
const { run } = require('./preview.cjs')
const [meek,ini,folder,option,...extra] = process.argv.slice(2)
assert(meek && ini && folder && !extra.length && [undefined,'--quiet','--limit'].includes(option),
  'Supply meek.exe, test reaper.ini or -, a new directory and optionally --quiet or --limit')
const trim = option==='--limit' ? 15 : option==='--quiet' ? 12 : 0
const root = path.resolve(folder)
fs.mkdirSync(root)
const file = name => path.join(root,name)
const write = (name,s) => fs.writeFileSync(file(name),s,{flag:'wx'})
const make = (expr,name,attenuate=trim>0) => run('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i',
  'aevalsrc='+expr.replaceAll(',','\\,')+':s=48000:d=8',...(attenuate?['-af','volume=-'+trim+'dB:precision=double']:[]),
  '-threads','1','-c:a','pcm_f32le',file(name)])
const tone = (hz,amp) => amp+'*sin(2*PI*'+hz+'*t)'
const bed = tone(800,.12)
make(bed+'|'+bed,'bed.wav')
const vowel = tone(1000,.08)
const hiss = tone(7000,.08)
const burst = (event,base=vowel,period=2) =>
  'if(between(mod(t,'+period+'),0.4,0.56),'+event+','+base+')'
function control(name,expr,cues,roles=[]) {
  make(expr,name+'.wav')
  return inspect(name,cues,roles)
}
function inspect(name,cues,roles) {
  const result = analyze(name,'bed.wav')
  assert.deepEqual(result.report.foundation.stages.map(s=>s.role),roles,name)
  assert.equal(result.notes.length,cues,name)
  return result
}
function analyze(name,backing) {
  const args = ['--vocal',file(name+'.wav'),'--inst',file(backing),'--responsive']
  const report = JSON.parse(run(meek,['prepare',...args,'--inspect','--json']))
  assert.deepEqual(report.plan.rides,[],name)
  assert(report.foundation.evidence?.paired_frames>=300,name)
  const notes = report.observations.filter(n=>n.kind==='possible_sibilance')
  assert(notes.every(n=>n.confidence==='tentative'))
  const spans = report.foundation.evidence.response.deess_spans
  const deesser = report.foundation.stages.find(s=>s.role==='de_essing')
  // S sounds louder than on most records get a full cut. Others get a quarter of a gentle one.
  const wet = report.foundation.evidence.response.deess_cut_db ? 1 : .25
  if (spans.length) assert.deepEqual(deesser?.wet_points,
    [[0,0],...spans.flatMap(([a,z])=>[[a,0],[a+240,wet],[z-240,wet],[z,0]])],name)
  else assert(!deesser,name)
  return {args,report,notes,spans}
}
control('steady',hiss,0)
assert(control('bright',tone(3000,.08),0).report.observations.some(n=>n.kind==='sustained_brightness'))
control('two',burst('if(lt(t,4),'+hiss+','+vowel+')'),2)
// Quiet multitone is a breath proxy only. It does not establish breath recognition.
control('breath',burst([5400,6600,8200].map(hz=>tone(hz,.001)).join('+')),0)

function writeMono(name,samples) {
  const input = Buffer.alloc(samples.length*4)
  const gain = 10**(-trim/20)
  for (let i=0;i<samples.length;i++) input.writeFloatLE(samples[i]*gain,i*4)
  execFileSync('ffmpeg',['-nostdin','-n','-v','error','-f','f32le','-ar','48000','-ac','1',
    '-i','pipe:0','-threads','1','-c:a','pcm_f32le',file(name+'.wav')],{input,windowsHide:true,timeout:30000})
}

// Match the +1 dB plateau RMS of a continuous synthetic vowel (200 Hz)
// with common gain, stronger upper harmonics or short high-band noise.
function checkVoiced() {
  const tau = 2*Math.PI, ms = 48, n = 5600*ms
  const starts = [800,1600,2400,3200,4000,4800].map(t=>t*ms)
  function group(first,last,weight) {
    const x = new Float64Array(n)
    let power = 0
    for (let h=first;h<=last;h++) {
      const w = weight(h)
      power += w*w/2
      for (let i=0;i<n;i++) x[i] += w*Math.sin(h*(tau*200*i/48000)+.51*h*h)
    }
    return x.map(v=>v/Math.sqrt(power))
  }
  const body = group(1,20,h=>.55/h+Math.exp(-.5*((h-15)/1.65)**2))
  const high = group(29,41,h=>.2+Math.exp(-.5*((h-35)/2.8)**2))
  const pulse = new Float64Array(n), noise = new Float64Array(n)
  // Exclude every harmonic of the voice. The remaining 10 Hz bins are
  // orthogonal to it over 100 ms. Use fresh seeded phases at each onset.
  const bins = Array.from({length:301},(_,i)=>5500+10*i).filter(hz=>hz%200)
  let seed = 171
  for (const start of starts) {
    for (let i=0;i<140*ms;i++) {
      const u = Math.min(1,i/(20*ms),(140*ms-i)/(20*ms))
      pulse[start+i] = .5-.5*Math.cos(Math.PI*u)
    }
    for (const hz of bins) {
      seed = (Math.imul(1664525,seed)+1013904223)>>>0
      const phase = tau*seed/2**32
      for (let i=0;i<140*ms;i++) noise[start+i] += Math.sin(tau*hz*i/48000+phase)
    }
  }
  writeMono('matched-bed',Float64Array.from({length:n},(_,i)=>.075*Math.sin(tau*800*i/48000)))
  const results = {}
  for (const name of ['common','voiced','noise']) {
    const samples = Float32Array.from(pulse,(p,i)=>{
      const lift = name==='common'?1:10**(8*p/20)
      const gain = .048*10**(p/20)/Math.sqrt(.82+.18*lift*lift)
      const top = name==='noise' ? high[i]+Math.sqrt(lift*lift-1)*noise[i]*Math.sqrt(2/bins.length) : high[i]*lift
      return gain*Math.sqrt(.82)*body[i]+gain*Math.sqrt(.18)*top
    })
    const energy = a=>samples.subarray(a,a+100*ms).reduce((sum,v)=>sum+v*v,0)
    for (const a of starts) assert(Math.abs(10*Math.log10(energy(a+20*ms)/energy(a-150*ms))-1)<1e-5,name)
    writeMono(name,samples)
    const {report,notes,spans} = analyze(name,'matched-bed.wav')
    const bright = report.observations.filter(c=>c.kind==='sustained_brightness')
    assert(bright.some(c=>c.start<200*ms && c.end>(name==='common'?5400:600)*ms),name)
    assert.deepEqual(report.foundation.stages.map(s=>s.role),spans.length?['de_essing']:[],name)
    // The original voiced control received six 90 ms Wet intervals (540 ms).
    // Measure that exposure without requiring it to persist.
    if (name==='common') assert(!notes.length && !spans.length,name)
    if (name==='noise') {
      assert.equal(notes.length,starts.length,name)
      assert.equal(spans.length,starts.length,name)
      for (const t of starts) assert(spans.some(([a,z])=>a<t+70*ms && z>t+70*ms),name)
    }
    for (const [a,z] of spans) assert(starts.some(t=>a>=t && a<z && z<=t+140*ms),name)
    results[name] = {brightness:bright.length,cues:notes.length,spans,wet_frames:spans.reduce((s,[a,z])=>s+z-a,0)}
  }
  return results
}

// Keep the detector active with three anchors. A lone noise event could
// otherwise stay dry just because there are too few qualifying bursts.
function checkGap() {
  const ms = 48, tau = 2*Math.PI, anchors = [400,2400,4400]
  const lead = Float64Array.from({length:8000*ms},(_,i)=>.08*Math.sin(tau*i/ms))
  const body = lead.slice(0,5000*ms)
  for (const at of anchors) {
    for (let i=at*ms;i<(at+160)*ms;i++) lead[i] = .05*Math.sin(tau*7*i/ms)
  }
  // Include the 10 ms fades when matching RMS to the reference sine.
  function faded(x,peak) {
    let energy = 0
    for (let i=0;i<x.length;i++) {
      x[i] *= Math.min(1,i/(10*ms),(x.length-i)/(10*ms))
      energy += x[i]**2
    }
    const gain = peak*Math.sqrt(x.length/(2*energy))
    return x.map(v=>v*gain)
  }
  // A held 200 Hz harmonic stack with vibrato and a strong 3 kHz formant.
  const bright = new Float64Array(760*ms)
  for (let h=1;h<=48;h++) {
    const amp = .45/h+.8*Math.exp(-.5*((h-15)/1.8)**2)+.15*Math.exp(-.5*((h-34)/4)**2)
    for (let i=0;i<bright.length;i++) {
      const t = tau*i/48000
      bright[i] += amp*Math.sin(h*(200*t+.4*Math.sin(5*t))+.4*h*h)
    }
  }
  lead.set(faded(bright,.08),5000*ms)
  // Filter the same seeded noise through two windowed-sinc bandpasses.
  let seed = 162
  const noise = Float64Array.from({length:160*ms+128},()=>{
    seed = (Math.imul(1664525,seed)+1013904223)>>>0
    return seed/2**31-1
  })
  function burstNoise(low,high) {
    const band = new Float64Array(160*ms)
    for (let k=-64;k<=64;k++) {
      const sinc = hz=>k ? Math.sin(tau*k*hz/48000)/(Math.PI*k) : 2*hz/48000
      const weight = (sinc(high)-sinc(low))*(.5+.5*Math.cos(Math.PI*k/64))
      for (let i=0;i<band.length;i++) band[i] += weight*noise[i+k+64]
    }
    return faded(band,.05)
  }
  // The cues skip noise between two long silences, which could be a breath. The full cut takes every hiss that is as
  // loud as an S, so `marked` can be higher than `count`. It needs 5 seconds of
  // singing, which the shorter files below don't have.
  function inspectGaps(name,samples,count,marked=count) {
    writeMono(name,samples)
    const result = inspect(name,count,marked?['de_essing']:[])
    assert.equal(result.spans.length,marked,name)
    return result
  }
  const broad = burstNoise(5000,10000)
  lead.fill(0,(6400-120)*ms,(6560+120)*ms)
  lead.set(broad,6400*ms)
  const {report,notes,spans} = inspectGaps('gap',lead,anchors.length,anchors.length+1)
  assert(report.observations.some(c=>c.kind==='sustained_brightness' && c.start<=5100*ms && c.end>=5660*ms))
  for (const [i,at] of anchors.entries()) {
    const [a,z] = spans[i]
    assert(notes.length===anchors.length && a<=(at+40)*ms && z>=(at+120)*ms)
    assert(a>=at*ms && z<=(at+160)*ms,'Expected Wet only inside the three 7 kHz bursts')
  }
  assert(spans[3][0]>=6390*ms && spans[3][1]<=6570*ms,'Expected the last Wet interval inside the noise')

  // Repeat the noise alone at all three positions. Move the same samples
  // half a hop. Intermediate gaps can change selection with grid alignment.
  for (const [label,burst] of [['broad',broad],['narrow',burstNoise(6500,7500)]]) {
    for (const gap of [60,80]) for (const shift of [0,5]) {
      const name = [label,gap,shift].join('-')
      const voice = new Float64Array(body.length+shift*ms)
      voice.set(body,shift*ms)
      const starts = anchors.map(at=>(at+shift)*ms)
      for (const start of starts) {
        voice.fill(0,start-gap*ms,start+burst.length+gap*ms)
        voice.set(burst,start)
      }
      const {spans} = inspectGaps(name,voice,gap===60?starts.length:0)
      for (const [i,[a,z]] of spans.entries()) {
        const start = starts[i]
        assert(a+240<=start+40*ms && z-240>=start+120*ms,name+' missed the burst center')
        // The envelope may extend into silence, but never into the adjacent voice.
        assert(a>=start-gap*ms && z<=start+burst.length+gap*ms,name+' reached the voice')
      }
    }
  }
}

const weak = control('weak',burst(tone(7000,.014),tone(1000,.16)),4)
// These weak events miss the relative-level check at the original gain
// and fall below the event floor on both quieter exports.
const weakEvidence = weak.report.foundation.evidence
if (trim) {
  assert.equal(weakEvidence.sibilant_events,0)
  assert.equal(weakEvidence.response.burst_relative_db,null)
} else {
  assert.equal(weakEvidence.sibilant_events,4)
  assert(weakEvidence.response.burst_relative_db < -18)
}
assert.deepEqual(weakEvidence.response.deess_spans,[])
// Three moderate bursts, two equal in RMS to the 1 kHz control, one weak.
// The sustained tone has the same level and frequency as the strongest bursts.
// It must stay dry even though the detector alone could respond to it.
const protectedTone = 'if(between(t,4.75,5.42),'+hiss+','+vowel+')'
const source = burst(tone(7000,'if(lt(t,4),0.05,if(lt(t,6.5),0.08,0.006))'),protectedTone,1.3)
const {args,report,notes} = control('series',source,6,['de_essing'])
assert.equal(report.foundation.evidence.sibilant_events,5)
const controls = report.foundation.stages[0].controls
const setting = label => controls.find(c=>c.label===label).value
assert.equal(report.foundation.evidence.response.deess_cut_db,6)
assert.equal(setting('Threshold'),-39-trim)
assert.equal(setting('Ratio'),2)
assert.equal(setting('Auto Make Up Gain'),0)
assert.equal(setting('Hipass'),5000)
assert.equal(setting('Lowpass'),10000)
const starts = notes.map((n,i)=>{
  const start = 19200+i*62400
  assert(n.start<=start+1920 && n.end>=start+5760)
  return start
})
const points = report.foundation.stages[0].wet_points
const spans = report.foundation.evidence.response.deess_spans
assert.equal(spans.length,5)
if (trim) {
  // Compare against the same series at the original level without a second host run.
  make(source,'reference.wav',false)
  make(bed+'|'+bed,'reference-bed.wav',false)
  const baseline = JSON.parse(run(meek,['prepare','--vocal',file('reference.wav'),'--inst',
    file('reference-bed.wav'),'--responsive','--inspect','--json']))
  assert.deepEqual(report.plan,baseline.plan)
  assert.deepEqual(baseline.foundation.stages.map(s=>s.role),['de_essing'])
  const original = baseline.foundation.stages[0]
  assert.equal(original.controls.find(c=>c.label==='Threshold').value,-39)
  assert.deepEqual(controls,original.controls.map(c=>c.label==='Threshold'?{...c,value:c.value-trim}:c))
  assert.deepEqual(spans,baseline.foundation.evidence.response.deess_spans)
  assert.deepEqual(points,original.wet_points)
}
assert.equal(points.length,1+4*5)
assert.deepEqual(points[0],[0,0])
for (const [i,p] of points.entries()) {
  assert(p.length===2 && Number.isSafeInteger(p[0]))
  if (i) assert(p[0]>points[i-1][0])
}
for (let i=0; i<5; ++i) {
  const group = points.slice(1+4*i,5+4*i)
  assert.deepEqual(group.map(p=>p[1]),[0,1,1,0])
  const [a,b,c,d] = group.map(p=>p[0])
  assert.deepEqual([a,d],spans[i])
  // Each burst lasts 160 ms.
  assert(a>=starts[i] && d<=starts[i]+7680,'Wet outside the burst')
  assert(b<=starts[i]+1920 && c>=starts[i]+5760,'Missing wet plateau')
}
if (ini==='-') {
  checkGap()
  console.log(JSON.stringify({starts,evidence:report.foundation.evidence,matched:checkVoiced()}))
  process.exit(0)
}
const profile = fs.realpathSync(ini)
const {verified,input,on,bypassed,fader} = checkInsert({
  meek,profile,file,args,report,role:'de_essing',source:'series.wav'
})
let error=0, peak=0
for (let i=0; i<on.length; ++i) {
  peak = Math.max(peak,Math.abs(on[i]),Math.abs(bypassed[i]))
  error = Math.max(error,Math.abs(bypassed[i]-(input[Math.floor(i/2)]??0)*fader))
}
assert(error<=1e-5 && peak<1,'Unexpected bypass residual or clipping')
function energy(x,start,end) {
  let e=0
  for (let i=2*start; i<2*end; ++i) e+=x[i]**2
  return e
}
const reduction = (a,z) => 10*Math.log10(energy(bypassed,a,z)/energy(on,a,z))
// ReaComp filters the detector and ducks the whole signal. Compare settled
// interiors (40-120 ms) and controls far from attack/release boundaries.
const events = starts.map(start=>({
  start_frame:start,
  reduction_db:reduction(start+1920,start+5760),
  before_db:reduction(start-5760,start-2880),
  recovered_db:reduction(start+14400,start+19200)
}))
// 4.90-5.30 s is well inside the sustained tone. Also check all complete
// 10 ms blocks outside the five Wet intervals across the original input.
const sustained_db = reduction(235200,254400)
let outside_peak_db = 0
for (let i=0,span=0; i<on.length; ++i) {
  const frame=Math.floor(i/2)
  while (span<spans.length && frame>=spans[span][1]) ++span
  if (span===spans.length || frame<spans[span][0]) {
    assert(on[i]===bypassed[i],'Unexpected change outside a Wet interval')
  }
}
for (let a=0; a<input.length; a+=480) {
  if (spans.some(([from,to])=>a<to && a+480>from)) continue
  outside_peak_db = Math.max(outside_peak_db,Math.abs(reduction(a,a+480)))
}
const evidence = {host:verified.host,bypass_error:error,peak,events,sustained_db,outside_peak_db}
write('reduction.json',JSON.stringify(evidence,null,2)+'\n')
console.log(JSON.stringify(evidence))
assert(Math.abs(sustained_db)<0.01 && outside_peak_db<0.01,'Unexpected change outside cues')
for (const [i,e] of events.entries()) {
  assert(Math.abs(e.before_db)<0.01 && Math.abs(e.recovered_db)<0.01,'Vowel ducked')
  // A typical burst loses 6 dB. At 2 to 1, one that is 4.08 dB louder loses another 2.04 dB.
  if (i<5) assert(Math.abs(e.reduction_db-(i<3?6:8.04))<0.5,'Unexpected cut')
  else assert(Math.abs(e.reduction_db)<0.01,'Weak burst ducked')
}
