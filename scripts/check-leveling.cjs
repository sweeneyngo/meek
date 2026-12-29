// Generated Windows host control. Run in an empty scratch directory on the test profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const checkInsert = require('./check-insert.cjs')
const { run } = require('./preview.cjs')

// Same crest and boundary-straddling ride, with equal input trims on both tracks.
const cases = {
  '--boundary': {trim:0, threshold:-22.4, reduction:0.47},
  '--quiet': {trim:-14, threshold:-36.4, reduction:0.47},
  '--limit': {trim:-14.55, threshold:-37, reduction:0.50}
}
const [meek, ini, folder, mode, ...extra] = process.argv.slice(2)
assert(!extra.length && (mode===undefined || Object.hasOwn(cases,mode)))
const boundary = cases[mode]
assert(meek && ini && folder, 'Supply meek.exe, test reaper.ini or -, and a new test directory')
const profile = ini==='-' ? null : fs.realpathSync(ini)
const root = path.resolve(folder)
fs.mkdirSync(root)
const file = name => path.join(root,name)
const write = (name,s) => fs.writeFileSync(file(name),s,{flag:'wx'})
const trim = boundary?.trim ?? 0
const make = (expr,name,db=trim) => run('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i',
  'aevalsrc='+expr+':s=48000:d=8',...(db?['-af','volume='+db+'dB:precision=double']:[]),
  '-c:a','pcm_f32le',file(name)])
const bed = '0.04*sin(2*PI*800*t)'
make(bed+'|'+bed,'bed.wav')
const rise = boundary ? '+0.08*between(mod(t\\,2)\\,0.30\\,0.70)'
  : '+0.08*between(mod(t\\,2)\\,0.1\\,0.5)+0.12*between(mod(t\\,2)\\,0.4\\,0.5)'
const accent = boundary ? '+0.036*between(mod(t\\,2)\\,0.94\\,1.09)'
  : '+0.036*between(mod(t\\,2)\\,1.5\\,1.7)'
const [start,end] = boundary ? [45600,52320] : [72480,81600]
function control(name, shape, count, roles, db=trim, backing='bed.wav') {
  make('sin(2*PI*1000*t)*(0.04'+shape+')',name,db)
  const args = ['--vocal',file(name),'--inst',file(backing),'--responsive']
  const report = JSON.parse(run(meek,['prepare',...args,'--inspect','--json']))
  assert.deepEqual(report.foundation.stages.map(s=>s.role),roles)
  assert.deepEqual(report.plan.rides,Array.from({length:count},(_,i)=>
    ({start:start+i*96000,end:end+i*96000,gain_db:-3})))
  return {args, report}
}
control('steady.wav','',0,[])
control('short.wav',accent,4,[])
const {args, report} = control('both.wav',rise+accent,4,['leveling'])
const controls = report.foundation.stages[0].controls
const setting = label => controls.find(c=>c.label===label).value
const ratio = setting('Ratio')
assert(ratio>1 && ratio<=2)
assert.equal(setting('Auto Make Up Gain'),0)
const response = report.foundation.evidence.response
if (boundary) {
  assert.equal(response.active_windows,8)
  assert.equal(response.peak_windows,4)
  assert.equal(response.estimated_crest_reduction_db,boundary.reduction)
  assert.equal(setting('Threshold'),boundary.threshold)
  assert.equal(ratio,1.95)
  if (trim) {
    // 0.12 peak at -14.6 dB is -36.03 dBFS RMS, just below the active cutoff.
    make(bed+'|'+bed,'below-bed.wav',-14.6)
    const below = control('below.wav',rise+accent,4,[],-14.6,'below-bed.wav').report
    assert.deepEqual(below.plan.rides,report.plan.rides)
    assert.equal(below.foundation.evidence.response.peak_windows,4)
    assert.equal(below.foundation.evidence.response.leveling_below_gate_dbfs,-36.03)
    assert.equal(below.foundation.evidence.leveling_threshold_db,null)
    assert.equal(below.foundation.evidence.response.leveling_ratio,null)
    assert(!Object.hasOwn(below.foundation.evidence.response,'leveling_check'))
  }
}
if (!profile) {
  console.log(JSON.stringify({trim,controls,response}))
  process.exit(0)
}
const {verified,input,on,bypassed,fader} = checkInsert({
  meek,profile,file,args,report,role:'leveling',source:'both.wav'
})
for (const {label,value} of controls) {
  const actual = verified.processing.stages[0].controls.find(c=>c.label===label).measured
  assert(Number.isFinite(actual) && Math.abs(actual-value)<=(label.endsWith('pass')?1:0.001),label)
}
let error=0, peak=0
for (let i=0; i<on.length; ++i) {
  const j = Math.floor(i/2)
  const t = j%96000
  peak = Math.max(peak,Math.abs(on[i]),Math.abs(bypassed[i]))
  // The separate envelope regression checks the two fader-scaled ramps.
  if ((t>=start && t<start+960) || (t>=end-960 && t<end)) continue
  const ride = t>=start+960 && t<end-960 ? 10**(-3/20) : 1
  const expected = (input[j]??0)*fader*ride
  error = Math.max(error,Math.abs(bypassed[i]-expected))
}
assert(error<=1e-5 && peak<1,'Bypass changed the source or rides, or a print clipped')

function rms(x,start,end) {
  let e=0
  for (let i=2*start; i<2*end; ++i) e+=x[i]**2
  return Math.sqrt(e/(2*(end-start)))
}
const db = x => 20*Math.log10(x)
const reduction = (start,end) => db(rms(bypassed,start,end)/rms(on,start,end))
const events = []
for (let t=0; t<8*48000; t+=96000) {
  // Final 30 ms of the crest. The transfer curve only predicts settled reduction.
  const z=t+(boundary?33600:24000), a=z-1440
  const drive = db(rms(bypassed,a,z)/fader)
  const predicted = Math.max(0,drive-setting('Threshold'))*(1-1/ratio)
  const measured = reduction(a,z)
  const quiet = reduction(t+62400,t+71040)
  const ridden = reduction(t+start+1920,t+end-2400)
  if (boundary) {
    assert(Math.abs(drive-(db(0.12/Math.SQRT2)+trim))<0.001,'Unexpected input trim')
    assert(Math.abs(predicted-boundary.reduction)<0.01 && Math.abs(predicted-measured)<0.05,'Boundary crest reduction')
  } else {
    assert(predicted>1 && Math.abs(predicted-measured)<0.25,'Unexpected crest reduction')
  }
  assert(Math.abs(quiet)<0.1 && Math.abs(ridden)<0.1,'Unexpected extra ducking')
  events.push({start_frame:a,end_frame:z,predicted_db:predicted,measured_db:measured,
    quiet_change_db:quiet,ridden_change_db:ridden})
}
// The first 40 ms after a peak can still be attenuated even when the
// later quiet plateau recovers. Check the exact ranges shown by the CLI.
const cue = response.leveling_check
const crestEnd = boundary ? 33600 : 24000
assert.deepEqual(cue.peak,[crestEnd-1920,crestEnd])
assert.deepEqual(cue.recovery,[crestEnd,crestEnd+1920])
assert.equal(cue.drop_db,boundary ? 9.54 : 15.56)
const peak_db = reduction(...cue.peak)
const recovery_db = reduction(...cue.recovery)
assert(Math.abs(peak_db-events[0].measured_db)<0.05)
assert(recovery_db>0 && recovery_db<peak_db)
if (boundary) assert(recovery_db < (trim ? 0.20 : 0.15))
else assert(recovery_db>2)
const listening_check = {...cue,peak_db,recovery_db}
const evidence = {host:verified.host,trim_db:trim,threshold_db:setting('Threshold'),ratio,bypass_error:error,peak,events,listening_check}
write('reduction.json',JSON.stringify(evidence,null,2)+'\n')
console.log(JSON.stringify(evidence))
