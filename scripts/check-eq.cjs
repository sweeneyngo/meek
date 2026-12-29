// Generated ReaEQ response check. Supply "-" for the profile to inspect without a host.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const [meek,ini,folder] = process.argv.slice(2)
assert(meek && ini && folder, 'Supply meek.exe, test reaper.ini or -, and a new directory')
const root = path.resolve(folder)
fs.mkdirSync(root)
const file = name => path.join(root,name)
const rate = 48000, slot = rate/2
const tones = [175,210,230,247.5,265,290,320,350,350,380,420,465,495,525,595,700]
function make(name,channels,sample) {
  const input = Buffer.alloc(8*rate*channels*4)
  for (let i=0; i<8*rate; ++i) {
    const x = sample(i)
    for (let c=0; c<channels; ++c) input.writeFloatLE(x,4*(i*channels+c))
  }
  execFileSync('ffmpeg',['-nostdin','-n','-v','error','-f','f32le','-ar',String(rate),
    '-ac',String(channels),'-i','pipe:0','-threads','1','-c:a','pcm_f32le',file(name)],
    {input,windowsHide:true,timeout:30000})
}
make('tones.wav',1,i=>{
  const j = i%slot
  const fade = Math.min(1,j/240,(slot-j)/240)
  return 0.04*fade*Math.sin(2*Math.PI*tones[Math.floor(i/slot)]*j/rate)
})
function control(hz) {
  const bed = 'bed-'+hz+'.wav'
  make(bed,2,i=>0.04*Math.sin(2*Math.PI*hz*i/rate))
  const args = ['--vocal',file('tones.wav'),'--inst',file(bed),'--responsive']
  const report = JSON.parse(execFileSync(meek,['prepare',...args,'--inspect','--json'],
    {windowsHide:true,timeout:30000,encoding:'utf8'}))
  assert.deepEqual(report.plan.rides,[])
  assert(report.foundation.evidence?.paired_frames>=300)
  return {args,report}
}
assert.deepEqual(control(1000).report.foundation.stages,[])
const {args,report} = control(350)
const role = 'low_mid', effect = 'ReaEQ'
assert.deepEqual(report.foundation.stages.map(s=>[s.role,s.effect]),[[role,effect]])
const setting = label => report.foundation.stages[0].controls.find(c=>c.label===label).value
assert.deepEqual(report.foundation.stages[0].eq_band,{index:1,type:8,enabled:true})
assert.equal(setting('Freq-Band 2'),350)
assert.equal(setting('BW-Band 2'),1)
const gain = setting('Gain-Band 2')
assert(gain<0 && gain===report.foundation.evidence.eq_gain_db)
if (ini==='-') {
  console.log(JSON.stringify({tones,gain,evidence:report.foundation.evidence}))
  process.exit(0)
}

const checkInsert = require('./check-insert.cjs')
const profile = fs.realpathSync(ini)
const {verified,input,on,bypassed,fader,samples} = checkInsert({
  meek,profile,file,args,report,role,effect,source:'tones.wav'
})
assert.deepEqual(verified.processing.stages[0].eq_band.measured,report.foundation.stages[0].eq_band)
const source = samples('bed-350.wav',2*8*rate)
const backing = samples('on/backing.wav',on.length)
const level = 10**(report.plan.instrumental_db/20)
let error=0, peak=0, backingError=0
for (let i=0; i<on.length; ++i) {
  backingError = Math.max(backingError,Math.abs(backing[i]-(source[i]??0)*level))
  peak = Math.max(peak,Math.abs(on[i]),Math.abs(bypassed[i]))
  error = Math.max(error,Math.abs(bypassed[i]-(input[Math.floor(i/2)]??0)*fader))
}
assert(backingError<=1e-5,'Unexpected backing change')
assert(error<=1e-5 && peak<1,'Unexpected bypass residual or clipping')

// The middle 400 ms contains whole cycles at every tested frequency.
function energy(signal,a,z) {
  let e=0
  for (let i=2*a;i<2*z;++i) e+=signal[i]**2
  return e
}
const response = tones.map((hz,i)=>{
  const a = i*slot+2400, z = (i+1)*slot-2400
  const db = 10*Math.log10(energy(on,a,z)/energy(bypassed,a,z))
  assert(Number.isFinite(db))
  return {hz,db,start_frame:a,end_frame:z}
})
const center = response.filter(x=>x.hz===350)
const measured = (center[0].db+center[1].db)/2
const half = measured/2
// Interpolate only between samples that bracket half of the measured cut in dB.
// An unbracketed crossing is unavailable. No assumed BW-to-Q conversion.
function crossing(points) {
  for (let i=1; i<points.length; ++i) {
    const a=points[i-1], b=points[i]
    if (a.db<half && b.db>=half) {
      const t = (half-a.db)/(b.db-a.db)
      return {hz:a.hz*(b.hz/a.hz)**t,bracket_hz:[a.hz,b.hz]}
    }
  }
  return null
}
const low = crossing(response.filter(x=>x.hz<=350).reverse())
const high = crossing(response.filter(x=>x.hz>=350))
const evidence = {host:verified.host,backing_error:backingError,bypass_error:error,peak,planned_db:gain,center_db:measured,
  half_gain_db:half,low,high,half_gain_q:low&&high?350/(high.hz-low.hz):null,
  measured_octaves:low&&high?Math.log2(high.hz/low.hz):null,response}
fs.writeFileSync(file('response.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
console.log(JSON.stringify(evidence))
assert(center.every(x=>Math.abs(x.db-gain)<0.05),'Unexpected ReaEQ center gain')
assert(response[0].db>measured && response.at(-1).db>measured,'No selective low-mid attenuation')
assert(low && high && Math.abs(evidence.measured_octaves-1)<0.05,'Unexpected half-gain bandwidth')
