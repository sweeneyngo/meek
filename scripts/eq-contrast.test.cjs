const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { fitGain, main } = require('./eq-contrast.cjs')
const { rate, wav } = require('./paired-fixture.cjs')
const markPrint = require('./print.cjs')
const { measureEq } = require('./trial.cjs')

function stereo(sample) {
  const bytes=Buffer.alloc(24000*8)
  for (let i=0;i<24000;i++) {
    const [l,r]=sample(i)
    bytes.writeFloatLE(l,i*8)
    bytes.writeFloatLE(r,i*8+4)
  }
  return bytes
}

const tone=(i,hz=350,phase=0)=>.125*Math.sin(2*Math.PI*i*hz/rate+phase)
const both=fn=>stereo(i=>[fn(i),fn(i)])
const db=gain=>20*Math.log10(gain)
const near=(x,y,tol=1e-7)=>assert(Math.abs(x-y)<tol,x+' differs from '+y)

test('one scalar recovers a cut or lift even when the stereo sum cancels',()=>{
  const signal=k=>stereo(i=>[k*tone(i),-k*tone(i)])
  for (const change of [-1,.5]) {
    const {fit,difference_dbfs}=fitGain(signal(10**(change/20)),signal(1))
    near(fit.gain_db,change)
    near(fit.residual_fraction,0,1e-11)
    near(fit.explained_fraction,1,1e-11)
    near(difference_dbfs,db(.125*Math.abs(10**(change/20)-1)/Math.sqrt(2)),1e-6)
  }
})

test('a phase shift alone leaves residual energy at equal RMS',()=>{
  const {fit}=fitGain(both(i=>tone(i,350,Math.PI/3)),both(i=>tone(i)))
  // Whole cycles, so gain = cos(60 degrees) and the residual is sin²(60 degrees).
  near(fit.gain_db,db(.5))
  near(fit.residual_fraction,.75)
  near(fit.explained_fraction,.25)
})

test('attenuating only one of two equal-energy frequencies leaves half the change',()=>{
  const signal=k=>both(i=>k*tone(i)+tone(i,1400))
  const {fit}=fitGain(signal(.75),signal(1))
  near(fit.gain_db,db(.875))
  near(fit.explained_fraction,.5)
  near(fit.residual_fraction,.5)
})

test('a single joint fit weights channels by bypass energy',()=>{
  const {fit}=fitGain(stereo(()=>[.0625,.25]),stereo(()=>[.125,.25]))
  near(fit.gain_db,db(.9))
  near(fit.residual_fraction,.8)
})

test('a change orthogonal to the bypass has a measured zero explained share',()=>{
  const {fit}=fitGain(stereo(()=>[.125,.375]),stereo(()=>[.25,.25]))
  assert.deepEqual(fit,{gain_db:0,explained_fraction:0,residual_fraction:1})
})

test('silence, weak signals, tiny changes and nonpositive fits withhold fractions',()=>{
  const x=both(i=>tone(i)), zero=Buffer.alloc(x.length)
  const quiet=both(i=>tone(i)*.001)
  for (const [on,off,reason] of [
    [zero,zero,'quiet_vocal'],[x,zero,'quiet_vocal'],[zero,x,'quiet_vocal'],[quiet,x,'quiet_vocal'],
    [x,x,'negligible_difference'],[both(i=>tone(i)+1e-6),x,'negligible_difference'],
    [both(i=>-tone(i)),x,'no_positive_fit'],[both(i=>tone(i,350,Math.PI/2)),x,'no_positive_fit']
  ]) {
    const result=fitGain(on,off)
    assert.equal(result.reason,reason)
    assert.equal(result.fit,null)
  }
  assert.equal(fitGain(x,x).difference_dbfs,null)
  assert.throws(()=>fitGain(x,x.subarray(8)))
  assert.throws(()=>fitGain(x.subarray(4),x.subarray(4)))
  for (const value of [NaN,Infinity,-Infinity]) {
    zero.writeFloatLE(value,zero.length-4)
    assert.throws(()=>fitGain(x,zero),/Non-finite/)
  }
})

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aa-contrast-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const trial=path.join(dir,'trial')
  fs.mkdirSync(trial)
  const overlap=[4800,28800], control=[28800,52800], frames=55000
  function print(folder,enabled) {
    const file=path.join(folder,'vocal.wav')
    const signal=i=>enabled && i>=overlap[0] && i<overlap[1] ? .875*tone(i) : tone(i)
    fs.writeFileSync(file,wav(signal,1,frames))
    return markPrint(file)
  }
  const on=print(dir,true), off=print(trial,false)
  const stage={role:'low_mid',effect:'ReaEQ',status:'confirmed',controls:[{index:4,planned:-1,measured:-1}]}
  const original={passed:true,frames,project:'Space',processing:{stages:[stage,{role:'room',status:'confirmed'}]}}
  const eq={gain_db:-1,overlap,control,...measureEq(on,off,overlap),control_change:measureEq(on,off,control,false)}
  const bypass={...structuredClone(original),project:'Trial',comparison:{trial_bypass:'low_mid',
    rollback_project:'Space',backing_identical:true,eq_check:eq}}
  bypass.processing.stages[0].status='bypassed'
  const save=(folder,report)=>fs.writeFileSync(path.join(folder,'verified.json'),JSON.stringify(report))
  save(dir,original)
  save(trial,bypass)
  return {dir,trial,on,bypass,save}
}

test('reads only the saved windows, keeps an unchanged control and leaves inputs intact',t=>{
  const {dir}=fixture(t)
  const contents=()=>fs.readdirSync(dir,{recursive:true}).sort()
    .filter(name=>name!=='trial').map(name=>[name,fs.readFileSync(path.join(dir,name))])
  const before=contents()
  const result=main([dir])
  assert.deepEqual(contents(),before)
  assert(!JSON.stringify(result).includes('hidden-title'))
  assert(!JSON.stringify(result).includes('aa-contrast-'))
  const [first,last]=result.windows
  assert.equal(first.cue,'overlap')
  assert.deepEqual([first.start_frame,first.end_frame_exclusive],[4800,28800])
  near(first.fit.gain_db,db(.875))
  near(first.wet_change_db,db(.875))
  assert.equal(last.cue,'control')
  assert.equal(last.reason,'negligible_difference')
  assert.equal(last.fit,null)
})

test('preserves the measured fallback label without inferring an overlap or control',t=>{
  const {dir,trial,bypass,save}=fixture(t)
  const eq=bypass.comparison.eq_check
  eq.measured_window=eq.overlap
  eq.overlap=eq.control=null
  delete eq.control_change
  save(trial,bypass)
  const result=main([dir])
  assert.deepEqual(result.windows.map(w=>w.cue),['measured_window'])
  near(result.windows[0].fit.gain_db,db(.875))
})

test('rejects ambiguous, stale and inconsistent trial evidence',t=>{
  const {dir,trial,bypass,save}=fixture(t)
  for (const edit of [
    b=>b.passed=false,b=>b.frames--,b=>b.comparison.backing_identical=false,
    b=>b.comparison.trial_bypass='leveling',b=>b.processing.stages[0].status='confirmed',
    b=>b.processing.stages[1].status='bypassed',
    (b,e)=>e.control=null,(b,e)=>e.gain_db=-.5,(b,e)=>e.control[0]--,(b,e)=>e.overlap[0]=-.5,
    (b,e)=>e.measured_window=e.overlap,(b,e)=>e.wet_change_db+=.01,
    (b,e)=>e.control_change.peak_difference=.01,(b,e)=>e.control[1]=120000
  ]) {
    const changed=structuredClone(bypass)
    edit(changed,changed.comparison.eq_check)
    save(trial,changed)
    assert.throws(()=>main([dir]),String(edit))
  }
  fs.writeFileSync(path.join(trial,'verified.json'),'{"passed":false,'+JSON.stringify(bypass).slice(1))
  assert.throws(()=>main([dir]),/Duplicate/)
})

test('rejects unmarked, mismatched, truncated or changed vocal prints',t=>{
  const {dir,on}=fixture(t)
  const bytes=fs.readFileSync(on.file)
  for (const edit of [
    b=>b.write('junk',b.length-24),b=>b.writeUInt32LE(44100,24),b=>b.writeUInt16LE(1,22),
    b=>b.writeUInt32LE(on.length-8,on.offset-4),b=>b.writeFloatLE(.75,on.offset+4800*8)
  ]) {
    const bad=Buffer.from(bytes)
    edit(bad)
    fs.writeFileSync(on.file,bad)
    assert.throws(()=>main([dir]),String(edit))
  }
  fs.writeFileSync(on.file,bytes.subarray(0,-1))
  assert.throws(()=>main([dir]),/header/)
})
