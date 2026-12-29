// Offscreen Windows control for lowering one post-fader send by 3 dB.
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
    '--space','--bpm',String(bpm),'--trial-send='+name])
  const {plan,space} = read('session/report.json')
  assert.deepEqual(space.returns.map(r=>r.effect),effects)
  if (ride) assert(plan.vocal_db!==0 && plan.rides.length===1 && plan.rides[0].gain_db===-3)
  else assert.deepEqual(plan.rides,[])

  const original = read('verified.json'), trial = read('trial/verified.json')
  assert.deepEqual([original.project,trial.project],['Space','Trial'])
  const selected = space.returns.at(-1)
  for (const print of [original,trial]) {
    assert(print.passed && print.mix_true_peak_dbtp<0)
    for (const r of space.returns) {
      const expected = r.send_db - (print===trial && r===selected ? 3 : 0)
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
    [name,selected.send_db,selected.send_db-3,-3])
  const result = c.send_check
  assert.equal(result.direct_identical,true)
  assert(Number.isFinite(result.change_peak) && result.change_peak>0)
  for (const error of [c.vocal_peak_error,result.peak_error,result.mono_peak_error]) {
    assert(Number.isFinite(error) && error>=0 && error<=1e-5)
  }
}

check('room',40,['ReaVerbate'])
check('echo',120,['ReaVerbate','ReaDelay'])
console.log('Room and echo send trials passed.')
