// Generated Windows host control. Run in an empty scratch directory on the test profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { preview, launch, renderCopy, run } = require('./preview.cjs')

const [meek, ini, folder, mode] = process.argv.slice(2)
assert(!mode || mode==='--boundary')
const boundary = mode==='--boundary'
assert(meek && ini && folder, 'Supply meek.exe, test reaper.ini and a new test directory')
const profile = fs.realpathSync(ini)
const root = path.resolve(folder)
fs.mkdirSync(root)
const file = name => path.join(root,name)
const read = name => fs.readFileSync(file(name),'utf8')
const write = (name,s) => fs.writeFileSync(file(name),s,{flag:'wx'})
const make = (expr,name) => run('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i',
  'aevalsrc='+expr+':s=48000:d=8','-c:a','pcm_f32le',file(name)])
const bed = '0.04*sin(2*PI*800*t)'
make(bed+'|'+bed,'bed.wav')
const rise = boundary ? '+0.08*between(mod(t\\,2)\\,0.30\\,0.70)'
  : '+0.08*between(mod(t\\,2)\\,0.1\\,0.5)+0.12*between(mod(t\\,2)\\,0.4\\,0.5)'
const accent = boundary ? '+0.036*between(mod(t\\,2)\\,0.94\\,1.09)'
  : '+0.036*between(mod(t\\,2)\\,1.5\\,1.7)'
const [start,end] = boundary ? [45600,52320] : [72480,81600]
function control(name, shape, count, roles) {
  make('sin(2*PI*1000*t)*(0.04'+shape+')',name)
  const args = ['--vocal',file(name),'--inst',file('bed.wav'),'--responsive']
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
preview(['--meek',meek,'--profile',profile,...args,'--out',file('on')])
const verified = JSON.parse(read('on/verified.json'))
assert(verified.passed && verified.frames===13*48000)
assert.deepEqual(verified.processing.stages.map(s=>[s.effect,s.role,s.status]),
  [['ReaComp','leveling','confirmed']])
for (const {label,value} of controls) {
  assert.equal(verified.processing.stages[0].controls.find(c=>c.label===label).planned,value)
}
assert.deepEqual(JSON.parse(read('on/session/plan.json')).rides,report.plan.rides)

// Check a real bypass on a copy after all normal enabled checks and the snapshot.
const off = file('off')
fs.mkdirSync(off)
for (const name of ['vocal.wav','instrumental.wav','Open Foundation.lua','Snapshot.lua']) {
  fs.copyFileSync(file('on/session/'+name),path.join(off,name),fs.constants.COPYFILE_EXCL)
}
const hook = '\nend\n\nlocal ok,err'
const bypass = [
  '  assert(r.TrackFX_GetCount(vocal)==1 and r.TrackFX_GetEnabled(vocal,0))',
  '  r.TrackFX_SetEnabled(vocal,0,false)',
  '  assert(not r.TrackFX_GetEnabled(vocal,0))',
  '  r.Main_SaveProjectEx(0,dir.."Bypass.rpp",8)',
  '  assert(r.file_exists(dir.."Bypass.rpp"))',
  '  r.Main_openProject("noprompt:"..dir.."Bypass.rpp")',
  '  local reopened=r.GetTrack(0,0)',
  '  assert(r.TrackFX_GetCount(reopened)==1 and not r.TrackFX_GetEnabled(reopened,0))',
  '  assert(select(2,r.TrackFX_GetFXName(reopened,0,""))=="VST: ReaComp (Cockos)")'
].join('\n')
const inspect = read('on/session/inspect.lua').replace(/\r\n/g,'\n')
assert(inspect.includes(hook))
write('off/inspect.lua',inspect.replace(hook,'\n'+bypass+hook))
launch(off,profile,'inspect')
const copy = renderCopy(read('off/Bypass.rpp'),'vocal',off,
  {frames:verified.frames,tracks:2},read('off/host.txt'))
assert(copy.includes('RENDER_PATTERN "vocal"'))
write('off/vocal.rpp',copy.replace('RENDER_PATTERN "vocal"','RENDER_PATTERN "result"'))
launch(off,profile,'vocal')

function samples(name,n) {
  const b = execFileSync('ffmpeg',['-nostdin','-v','error','-i',file(name),'-f','f32le','-'],
    {maxBuffer:8*1024*1024,windowsHide:true,timeout:30000})
  assert.equal(b.length,n*4)
  return new Float32Array(b.buffer,b.byteOffset,n)
}
const input = samples('both.wav',8*48000)
const on = samples('on/vocal.wav',2*verified.frames)
const bypassed = samples('off/result.wav',on.length)
const fader = 10**(report.plan.vocal_db/20)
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
    const response = report.foundation.evidence.response
    assert.equal(response.active_windows,8)
    assert.equal(response.peak_windows,4)
    assert.equal(response.estimated_crest_reduction_db,0.28)
    assert(Math.abs(predicted-0.28)<0.01 && Math.abs(predicted-measured)<0.05,'Boundary crest reduction')
  } else {
    assert(predicted>1 && Math.abs(predicted-measured)<0.25,'Unexpected crest reduction')
  }
  assert(Math.abs(quiet)<0.1 && Math.abs(ridden)<0.1,'Unexpected extra ducking')
  events.push({start_frame:a,end_frame:z,predicted_db:predicted,measured_db:measured,
    quiet_change_db:quiet,ridden_change_db:ridden})
}
const evidence = {host:verified.host,bypass_error:error,peak,events}
write('reduction.json',JSON.stringify(evidence,null,2)+'\n')
console.log(JSON.stringify(evidence))
