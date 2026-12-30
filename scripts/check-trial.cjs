// Windows offscreen regression. Deliberately cause an intersample overload on a copy.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { preview, run } = require('./preview.cjs')
const [meek,profile,folder] = process.argv.slice(2)
assert(meek && profile && folder,'Supply meek.exe, test reaper.ini and a new test directory')
const root = path.resolve(folder)
fs.mkdirSync(root)
const file = name => path.join(root,name)
const json = name => JSON.parse(fs.readFileSync(file(name),'utf8'))
const env = 'clip((960-abs(n-96000))/480,0,1)'
function make(name,wave) {
  const expr = wave.replaceAll(',', '\\,')
  run('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
    'aevalsrc='+expr+'|'+expr+':s=48000:d=4','-c:a','pcm_f32le',file(name)])
}
make('lead.wav','0.04*cos(2*PI*1000*t)*(1-'+env+')+0.88*cos(PI*n/2+PI/4)*'+env)
make('bed.wav','(0.04+0.04*'+env+')*cos(2*PI*800*t)')
const attempt = (name,db) => preview(['--light','--meek',meek,'--profile',profile,'--vocal',file('lead.wav'),
  '--inst',file('bed.wav'),'--out',file(name),'--trial-vocal-db='+db])
assert.throws(()=>attempt('prints',1),/keep session\/Meek\.rpp.*true peak headroom/)
const before = json('prints/verified.json')
assert(before.passed && before.mix_true_peak_dbtp<0)
assert(!fs.existsSync(file('prints/trial/verified.json')))
assert(fs.existsSync(file('prints/session/Meek.rpp')))
assert.equal(json('prints/session/snapshot-1.json').vocal.db,0)
assert.equal(json('prints/session/snapshot-2.json').vocal.db,1)
const trial = JSON.parse(run(meek,['verify-render',...['mix','vocal','backing']
  .flatMap(part=>['--'+part,file('prints/trial/'+part+'.wav')])]))
assert(trial.passed && trial.mix.peak<1)
// A separate run from the original inputs checks an allowed attenuation.
attempt('lower',-0.5)
assert.deepEqual(json('lower/verified.json'),before)
const lower = json('lower/trial/verified.json')
assert(lower.passed && lower.mix_true_peak_dbtp<before.mix_true_peak_dbtp)
assert.equal(lower.comparison.rollback_project,'Meek')
assert.equal(lower.comparison.listening,'pending')
assert.equal(lower.comparison.change_db,-0.5)
assert(lower.comparison.backing_identical && lower.comparison.vocal_peak_error<=0.00001)
console.log(JSON.stringify({original_dbtp:before.mix_true_peak_dbtp,trial_sample_peak:trial.mix.peak,
  rejected:'true_peak',rollback:'Meek.rpp'}))
