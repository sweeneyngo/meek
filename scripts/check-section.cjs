// Windows offscreen regression using only generated tones and a dedicated profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { preview, run } = require('./preview.cjs')
const { checkTrialSnapshot, truePeak } = require('./trial.cjs')
const [meek,profile,folder] = process.argv.slice(2)
assert(meek && profile && folder,'Supply meek.exe, test reaper.ini and a new test directory')
const root = path.resolve(folder)
fs.mkdirSync(root)

function tone(name,expr,fade=false,seconds=28) {
  const wav = path.join(root,name+'.wav')
  run('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i',
    'aevalsrc='+expr.replaceAll(',','\\,')+':s=48000:d='+seconds,
    ...(fade?['-af','afade=t=in:d=0.05,afade=t=out:st=27.95:d=0.05']:[]),
    '-threads','1','-c:a','pcm_f32le',wav])
  return wav
}

function check(name,vocal,bed,start,db) {
  const dir = path.join(root,name)
  const file = part=>path.join(dir,part)
  const read = part=>JSON.parse(fs.readFileSync(file(part),'utf8'))
  const attempt = ()=>preview(['--light','--meek',meek,'--profile',profile,'--vocal',vocal,
    '--inst',bed,'--out',dir,'--trial-section=1'])
  if (name==='overload') assert.throws(attempt,/keep session\/Meek\.rpp.*true peak headroom/)
  else attempt()

  const original = read('verified.json')
  assert(original.passed && original.mix_true_peak_dbtp<0 && !original.comparison)
  assert(fs.existsSync(file('session/Meek.rpp')) && fs.existsSync(file('session/Trial.rpp')))
  const {plan,sections:[cue]} = read('session/report.json')
  const before = read('session/snapshot-1.json'), after = read('session/snapshot-2.json')
  assert.equal(before.vocal.static_fader,true)
  assert.equal(before.vocal.post_fx_volume,false)
  assert.equal(before.instrumental.post_fx_volume,false)
  assert(Math.abs(before.vocal.db-plan.vocal_db)<0.001)
  checkTrialSnapshot(after,{...before,vocal:{...before.vocal,static_fader:false,post_fx_volume:true}})
  if (start===0) {
    assert(plan.vocal_db!==0 && plan.rides.length===1 && before.vocal.points.length>=4)
  }
  if (db!==undefined) assert.equal(cue.audition_db,db)
  if (name==='overload') {
    // The samples fit, but the reconstructed waveform exceeds full scale.
    assert(!fs.existsSync(file('trial/verified.json')))
    assert.equal(truePeak(file('mix.wav')),original.mix_true_peak_dbtp)
    const trial = JSON.parse(run(meek,['verify-render',...['mix','vocal','backing']
      .flatMap(part=>['--'+part,file('trial/'+part+'.wav')])]))
    assert(trial.passed && trial.mix.peak<1)
    return
  }
  const trial = read('trial/verified.json')
  assert(trial.passed && trial.mix_true_peak_dbtp<0)
  const c = trial.comparison
  assert.deepEqual([cue.start,cue.end],[start*48000,(start+8)*48000])
  assert.deepEqual([c.section_number,c.start_frame,c.end_frame,c.ramp_frames,c.change_db],
    [1,cue.start,cue.end,28800,cue.audition_db])
  assert.equal(c.rollback_project,'Meek')
  assert.equal(c.listening,'pending')
  assert.equal(c.backing_identical,true)
  assert(Number.isFinite(c.vocal_peak_error) && c.vocal_peak_error>=0 && c.vocal_peak_error<=1e-5)
}

const lead = tone('lead','0.06*sin(2*PI*300*t)')
const bed = '0.06*sin(2*PI*350*t)*'
check('lift',lead,tone('louder',bed+'if(between(t,16,24-0.00001),2,1)'),16,1.5)
check('cut',lead,tone('quieter',bed+'if(between(t,16,24-0.00001),0.5,1)'),16,-1.5)
const steady = tone('steady',bed+'1')
// A mild vocal drop stays a suggestion.
check('buried',tone('hushed','0.06*sin(2*PI*300*t)*if(between(t,16,24-0.00001),0.56234133,1)'),steady,16,2.5)
// A long 10 dB drop is raised 7 dB in the main project. Measure it in the print.
const automatic = path.join(root,'automatic')
preview(['--light','--meek',meek,'--profile',profile,'--inst',tone('long',bed+'1',false,48),'--out',automatic,
  '--vocal',tone('deep','0.06*sin(2*PI*300*t)*if(between(t,8,24-0.00001),0.31622777,1)',false,48)])
const { plan, sections } = JSON.parse(fs.readFileSync(path.join(automatic,'session/report.json')))
assert.deepEqual([sections,plan.rides],[[],[{ start:8*48000, end:24*48000, gain_db:7 }]])
const loudness = (start,length) => {
  const { stderr } = require('node:child_process').spawnSync('ffmpeg',['-hide_banner','-ss',String(start),'-t',String(length),
    '-i',path.join(automatic,'vocal.wav'),'-af','volumedetect','-f','null','-'],{ encoding:'utf8' })
  return Number(/mean_volume: (-?[\d.]+)/.exec(stderr)[1])
}
assert(Math.abs(loudness(9,10)-loudness(2,4)+3)<=0.11,'The automatic lift is missing from the print')
check('first',tone('ride','0.045*sin(2*PI*300*t)*if(between(t,12,12.21-0.00001),3,1)'),
  tone('early',bed+'if(between(t,0,8-0.00001),2,1)'),0)
const x = '0.346*cos(PI*n/2+PI/4)'
check('overload',tone('burst',x,true),tone('hot',x+'*(1+clip(min(t-16,24-t)*4,0,1))',true),16,1.5)
console.log('Section lift, cut, mild and automatic buried vocal, start-of-project ride and intersample rejection passed.')
