// Generated regression only. Never select an EQ setting from a listening cue.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {rate,wav} = require('./paired-fixture.cjs')
const {preview,launch,renderProject,run} = require('./preview.cjs')
const {checkSamples} = require('./trial.cjs')
const {score} = require('./bell-response.cjs')

const [exe,ini,folder,mode] = process.argv.slice(2)
const edges = mode==='--edges'
assert(exe && ini && folder && process.argv.length===(edges?6:5),'Supply meek, test reaper.ini or -, a new directory and optionally --edges')
const meek = fs.realpathSync(exe)
const root = path.resolve(folder)
fs.mkdirSync(root)
const file = name => path.join(root,name)
const write = (name,data) => fs.writeFileSync(name,data,{flag:'wx'})
const read = name => fs.readFileSync(name,'utf8').replaceAll('\r','')
const copy = (src,dst,name) => fs.copyFileSync(path.join(src,name),path.join(dst,name),fs.constants.COPYFILE_EXCL)

// Measure whole cycles over the middle 400 ms of each half-second step.
const lowSteps = [175,250,300,320,330,340,345,350,350,360,375,375,390,400,405,410,420,445,495,625,850]
const hz = lowSteps.concat(edges ? [
  890,910,920,930,975,1000,1000,1050,1080,1090,1100,1140,1500,2400,3300,3990,4080,4120,4150,4200,
  4360,4450,4500,4500,4580,4760,4830,4890,4930,4980,5100,5500,6500,8500
] : [
  1250,1750,1950,2080,2120,2140,2180,2220,2300,2340,2340,2380,2460,2510,2550,2570,2610,2800,3000,4100
])
const slot = rate/2, frames = hz.length*slot
const tone = i => {
  const j = i%slot
  return Math.min(1,j/240,(slot-j)/240)*Math.sin(2*Math.PI*hz[Math.floor(i/slot)]*j/rate)
}
const bed = i => Math.sin(2*Math.PI*350*i/rate)
const media = ['vocal.wav','instrumental.wav']
write(file(media[0]),wav(tone,.04,frames))
write(file(media[1]),wav(bed,.04,frames))
const args = ['--responsive','--vocal',file(media[0]),'--inst',file(media[1])]
const report = JSON.parse(run(meek,['prepare',...args,'--inspect','--json']))
const {foundation,plan} = report
assert.deepEqual(plan.rides,[])
assert.deepEqual(foundation.stages.map(s=>[s.effect,s.role]),[['ReaEQ','low_mid']])
const low = foundation.evidence.eq_gain_db
assert(low>=-1.5 && low<0)
assert.deepEqual(foundation.stages[0].controls.map(c=>c.value),[350,low,1])
const trials = (edges ? [1000,4500] : [2340,375]).map(center=>({center,gain:-1,width:.25,low}))
if (ini==='-') {
  console.log(JSON.stringify({generated:true,host_checked:false,trials,hz}))
  process.exit(0)
}
const profile = fs.realpathSync(ini)
const base = preview(['--meek',meek,'--profile',profile,...args,'--out',file('base')])
const spec = {tracks:2,frames:frames+5*rate}
assert.equal(base.evidence.frames,spec.frames)
const session = file('base/session')

function inspect(dir,{center,gain,width}) {
  fs.mkdirSync(dir)
  for (const name of [...media,'Open Foundation.lua','Snapshot.lua']) copy(session,dir,name)
  // Extend the diagnostic in a disposable copy. Keep the normal importer,
  // snapshot, reference prints and two-file plan intact.
  const source = name => read(path.join(__dirname,'../crates/cli/src',name+'.lua'))
  const hook = [source('eq'),source('foundation'),
    'local center,target,width='+[center,gain,width].join(','),
    read(path.join(__dirname,'check-bells.lua'))].join('\n')
  const parts = read(path.join(session,'inspect.lua')).split('\nend\n\nlocal ok,err=pcall(check)')
  assert.equal(parts.length,2,'Unknown preview script')
  write(path.join(dir,'inspect.lua'),parts[0]+'\n'+hook+'\nend\n\nlocal ok,err=pcall(check)'+parts[1])
  launch(dir,profile,'inspect')
  const receipt = read(path.join(dir,'host.txt'))
  assert.equal(receipt,'7.76/x64 OK','Check the diagnostic host.txt')
  return receipt
}

function samples({file,offset,length}) {
  const bytes = fs.readFileSync(file)
  assert.equal(length,8*spec.frames)
  return bytes.subarray(offset,offset+length)
}

function residual(print,source,db) {
  const pcm = samples(print)
  const gain = .04*10**(db/20)
  let max = 0
  for (let i=0; i<spec.frames; i++) {
    const expected = i<frames ? gain*source(i) : 0
    for (const k of [0,4]) max=Math.max(max,Math.abs(pcm.readFloatLE(8*i+k)-expected))
  }
  assert(max<=1e-5,'Unexpected change to the dry path')
  return max
}

function response(prints,channel) {
  return hz.map((freq,i)=>{
    assert(Number.isInteger(freq*2/5))
    const energy = pcm => {
      let sum=0
      for (let j=i*slot+2400; j<(i+1)*slot-2400; j++) sum+=pcm.readFloatLE(8*j+4*channel)**2
      assert(Number.isFinite(sum) && sum>0)
      return sum
    }
    const ref = energy(prints.Bypass)
    const db = key => 10*Math.log10(energy(prints[key])/ref)
    return {hz:freq,low:db('Low'),narrow:db('Narrow'),both:db('Both')}
  })
}

const backingError = residual(base.pcm.backing,bed,plan.instrumental_db)
for (const trial of trials) {
  const parent = file(String(trial.center))
  const receipt = inspect(parent,trial)
  const prints = {}, checks = {}
  let bypassError
  for (const state of ['Bypass','Low','Narrow','Both','Restore']) {
    const dir = path.join(parent,state), dest = path.join(dir,'prints')
    fs.mkdirSync(dir)
    fs.mkdirSync(dest)
    for (const name of [...media,state+'.rpp','host.txt']) copy(parent,dir,name)
    const host = part => launch(dir,profile,part)
    const {evidence,pcm} = renderProject({dir,dest,meek,spec,host,receipt},state,'')
    checkSamples(base.pcm.backing,pcm.backing,1)
    if (state==='Bypass') bypassError=residual(pcm.vocal,tone,plan.vocal_db)
    if (state==='Low' || state==='Restore') checkSamples(base.pcm.vocal,pcm.vocal,1)
    checks[state]=evidence
    prints[state]=samples(pcm.vocal)
  }
  const channels = [0,1].map(channel=>{
    const points = response(prints,channel)
    return {points,summary:score(points,trial)}
  })
  write(path.join(parent,'response.json'),JSON.stringify({trial,checks,backingError,bypassError,channels},null,2)+'\n')
  console.log(JSON.stringify({trial,backingError,bypassError,channels:channels.map(c=>c.summary)}))
}
