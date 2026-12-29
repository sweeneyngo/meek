// Offscreen Windows control for a post-FX section move feeding room and echo.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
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
    '--space','--bpm',String(bpm),'--trial-section=1'])
  const {plan,space,sections:[cue]} = read('session/report.json')
  assert.deepEqual(space.returns.map(r=>r.effect),effects)
  assert.deepEqual([cue.start,cue.end,cue.audition_db],[16*48000,24*48000,1.5])
  if (ride) {
    assert(plan.vocal_db!==0 && plan.rides.length===1)
    const r = plan.rides[0]
    assert(r.start>cue.start && r.end<cue.end && r.gain_db===-3)
  } else assert.deepEqual(plan.rides,[])

  const original = read('verified.json'), trial = read('trial/verified.json')
  assert(original.passed && original.mix_true_peak_dbtp<0 && !original.comparison)
  assert(trial.passed && trial.mix_true_peak_dbtp<0)
  assert.deepEqual([original.project,trial.project],['Space','Trial'])
  const c = trial.comparison
  assert.deepEqual([c.rollback_project,c.backing_identical,c.listening],['Space',true,'pending'])
  assert.deepEqual([c.section_number,c.start_frame,c.end_frame,c.ramp_frames,c.change_db],
    [1,cue.start,cue.end,28800,cue.audition_db])
  const result = c.return_check
  assert.equal(result.returns,effects.length)
  for (const error of [result.direct_peak_error,result.peak_error]) {
    assert(Number.isFinite(error) && error>=0 && error<=1e-5)
  }
  assert(Number.isFinite(result.tail_peak) && result.tail_peak>=0)
  assert(Number.isSafeInteger(result.tail_frames) && result.tail_frames>=0)
  assert(result.tail_frames>0 && result.tail_peak>1e-5)
}

check('room',40,['ReaVerbate'])
check('echo',120,['ReaVerbate','ReaDelay'])
console.log('Room and room-plus-echo section trials passed.')
