// Offscreen Windows control for lowering one post-fader send by 3 dB.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { preview, run } = require('./preview.cjs')
const [meek,profile,folder] = process.argv.slice(2)
assert(meek && profile && folder,'Supply meek.exe, test reaper.ini and a new test directory')
const root = path.resolve(folder)
fs.mkdirSync(root)

function tone(name,expr) {
  const wav = path.join(root,name+'.wav')
  run('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i',
    'aevalsrc='+expr.replaceAll(',','\\,')+':s=48000:d=28','-threads','1','-c:a','pcm_f32le',wav])
  return wav
}

function checkCues(dir,evidence,cues) {
  const names = ['room_gap','echo_entry'].filter(key=>evidence[key])
  assert(names.length>0)
  assert.deepEqual(cues.map(c=>c.cue),names)
  for (const cue of cues) {
    const {start,end} = evidence[cue.cue]
    assert.deepEqual([cue.start_frame,cue.end_frame],[start,end])
    const [a,b] = ['mix.wav','trial/mix.wav'].map(file=>{
      const bytes = execFileSync('ffmpeg',['-nostdin','-v','error','-threads','1','-i',path.join(dir,file),
        '-af','atrim=start_sample='+start+':end_sample='+end,'-f','f32le','-'],{windowsHide:true,timeout:30000})
      assert.equal(bytes.length,(end-start)*8)
      return new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
    })
    for (const mode of ['stereo','mono']) {
      const step = mode==='mono'?2:1
      const sample = (x,i)=>step===2?(x[i]+x[i+1])/2:x[i]
      let before=0, after=0, diff=0
      for (let i=0;i<a.length;i+=step) {
        const x=sample(a,i), y=sample(b,i)
        before+=x*x
        after+=y*y
        diff+=(x-y)**2
      }
      const checkDb = (value,power)=>power===0 ? assert.equal(value,null)
        : assert(Number.isFinite(value) && Math.abs(value-10*Math.log10(power))<0.001)
      const m = cue[mode]
      assert(m.return_dbfs===null || Number.isFinite(m.return_dbfs))
      checkDb(m.mix_dbfs,before*step/a.length)
      checkDb(m.mix_change_db,before?after/before:0)
      checkDb(m.difference_dbfs,diff*step/a.length)
    }
  }
}

const bed = '0.04*sin(2*PI*800*t)*if(between(t,16,23.99999),2,1)'
const inst = tone('backing',bed+'|'+bed)
function check(name,bpm,effects) {
  const dir = path.join(root,name)
  const read = file=>JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'))
  // Extend one syllable to leave stable audio on both sides of its loud accent.
  const ride = effects.length===2
  const onset = ride?'if(between(t,19,19.99999),0.15,0.45)':'0.45'
  const gain = ride?'0.03*if(between(t,19.5,19.69999),3,1)':'0.04'
  const vocal = tone(name+'-lead',gain+'*sin(2*PI*1000*t)*clip(min(mod(t,1)-'+onset+',0.97-mod(t,1))*200,0,1)')
  preview(['--meek',meek,'--profile',profile,'--out',dir,'--vocal',vocal,'--inst',inst,
    '--space','--bpm',String(bpm),'--trial-send='+name])
  const {plan,space} = read('session/report.json')
  assert.deepEqual(space.returns.map(r=>r.effect),effects)
  if (ride) assert(plan.vocal_db!==0 && plan.rides.length===1 && plan.rides[0].gain_db===-3)
  else assert.deepEqual(plan.rides,[])

  const original = read('verified.json'), trial = read('trial/verified.json')
  assert.deepEqual([original.project,trial.project],['Space','Trial'])
  const selected = space.returns.at(-1)
  const target = (Math.round(selected.send_db*100)-300)/100
  for (const print of [original,trial]) {
    assert(print.passed && print.mix_true_peak_dbtp<0)
    for (const r of space.returns) {
      const expected = print===trial && r===selected ? target : r.send_db
      const stage = print.processing.stages.find(s=>s.effect===r.effect)
      assert.equal(stage.status,'confirmed')
      const route = stage.routing
      assert.equal(route.routed,true)
      assert.equal(route.planned_send_db,expected)
      assert(Math.abs(route.measured_send_db-expected)<0.01)
    }
  }
  const c = trial.comparison
  assert.deepEqual([c.rollback_project,c.backing_identical,c.listening],['Space',true,'pending'])
  assert.deepEqual([c.trial_send,c.original_send_db,c.trial_send_db,c.change_db],
    [name,selected.send_db,target,-3])
  const result = c.send_check
  checkCues(dir,space.evidence,result.cues)
  const notes = fs.readFileSync(path.join(dir,'trial/listen.txt'),'utf8')
  assert(notes.includes('Vocal '+name+' send') && notes.includes('Pause at '))
  assert.equal(notes.includes('Phrase entry at '),Boolean(space.evidence.echo_entry))
  assert.doesNotMatch(notes,/NaN|Infinity|undefined|null/)
  assert.equal(result.direct_identical,true)
  assert(Number.isFinite(result.change_peak) && result.change_peak>0)
  for (const error of [c.vocal_peak_error,result.peak_error,result.mono_peak_error]) {
    assert(Number.isFinite(error) && error>=0 && error<=1e-5)
  }
}

check('room',40,['ReaVerbate'])
check('echo',120,['ReaVerbate','ReaDelay'])
console.log('Room and echo send trials passed.')
