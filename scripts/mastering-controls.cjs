// Fixed, nonmusical test signals. Only the sum receives output processing.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const {rate,wav} = require('./paired-fixture.cjs')

const frames = 15*rate
function signals() {
  let seed = 173
  const noise = () => {
    seed = (Math.imul(seed,1664525)+1013904223)|0
    return seed/2147483648
  }
  const backing = wav(()=>0,1,frames)
  const offset = backing.length-8*frames
  const center = new Float32Array(frames)
  const low = [0,0]
  for (let i=0;i<frames;i++) {
    const t = (i%(5*rate))/rate
    const loud = t>=1.5 && t<2.8
    // Equalize the expected noise power before changing the backing level.
    for (let ch=0;ch<2;ch++) {
      const white = noise()
      low[ch] += .12*(white-low[ch])
      const sample = loud ? .09*white : .036*low[ch]*Math.sqrt(1.88/.12)
      backing.writeFloatLE(sample,offset+8*i+4*ch)
    }
    if (loud) center[i] = .054*noise()
  }
  return {backing,offset,center}
}

function render({backing,offset,center},{trim=0,level=0,compress=false}) {
  const mix = Buffer.from(backing)
  const output = 10**(trim/20), gain = 10**(level/20)
  const smooth = 1-Math.exp(-1/(.020*rate))
  let power = 0, minGain = 1, energy = 0
  for (let i=0;i<frames;i++) {
    const j = offset+8*i
    const l = backing.readFloatLE(j)+gain*center[i]
    const r = backing.readFloatLE(j+4)+gain*center[i]
    // Linked broadband 1.5:1 compression above 0.026 RMS, no makeup.
    power += smooth*((l*l+r*r)/2-power)
    const g = compress && power>.026**2 ? (.026**2/power)**(1/6) : 1
    minGain = Math.min(minGain,g)
    mix.writeFloatLE(l*g*output,j)
    mix.writeFloatLE(r*g*output,j+4)
    energy += mix.readFloatLE(j)**2+mix.readFloatLE(j+4)**2
  }
  return {mix,mix_rms_dbfs:Number((10*Math.log10(energy/(2*frames))).toFixed(3)),
    max_gain_reduction_db:Number((-20*Math.log10(minGain)).toFixed(3))}
}

function controls() {
  const stems = signals()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'mastering-controls-'))
  try {
    const file = path.join(dir,'mix.wav'), backing = path.join(dir,'backing.wav')
    fs.writeFileSync(backing,stems.backing)
    const cases = {baseline:{},trim_down:{trim:-6},trim_up:{trim:6},center_up:{level:6},compressed:{compress:true}}
    const rows = {}
    for (const [name,settings] of Object.entries(cases)) {
      const {mix,mix_rms_dbfs,max_gain_reduction_db} = render(stems,settings)
      fs.writeFileSync(file,mix)
      const proc = spawnSync(process.execPath,[path.join(__dirname,'reference.cjs'),
        'edition','--file',file,'--backing',backing,'--start','0','--end','15','--confirm-edition'],
        {encoding:'utf8',windowsHide:true,timeout:30000})
      if (proc.status!==0) throw Error('Edition control failed for '+name+'. Check Node, FFmpeg and ffprobe.')
      const result = JSON.parse(proc.stdout)
      if (result.status!=='measured' || result.lag_frames!==0 || result.aligned_lag_frames!==0)
        throw Error('Expected aligned measurement for '+name+' / '+result.reason+' / '+result.reasons)
      rows[name] = {mix_rms_dbfs,max_gain_reduction_db,mix_minus_backing:result.metrics.mix_minus_backing}
    }
    return rows
  } finally {
    fs.rmSync(dir,{recursive:true,force:true})
  }
}

module.exports = {controls}
if (require.main===module) console.log(JSON.stringify(controls(),null,2))
