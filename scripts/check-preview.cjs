// Windows-only host regression. Generate all sources in a new, empty directory.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { preview, launch, run, renderCopy } = require('./preview.cjs')

const [meek, ini, folder] = process.argv.slice(2)
assert(meek && ini && folder, 'Supply meek.exe, test reaper.ini and a new test directory')
const profile = fs.realpathSync(ini)
const root = path.resolve(folder)
fs.mkdirSync(root)
const file = name => path.join(root,name)
const read = name => fs.readFileSync(file(name),'utf8')
const write = (name,s) => fs.writeFileSync(file(name),s,{flag:'wx'})
const make = (expr,name,opts=[]) => run('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i',
  'aevalsrc='+expr,...opts,file(name)])
make('0.08*sin(2*PI*250*t)*gt(t\\,0.4)*(1+2*between(t\\,1.2\\,1.4)):s=48000:d=3',
  'lead.wav',['-c:a','pcm_f32le'])
make('0.1*sin(2*PI*500*t)|0.08*sin(2*PI*700*t):s=48000:d=4','bed.flac')
const args = ['--meek',meek,'--profile',profile,'--vocal',file('lead.wav'),'--inst',file('bed.flac')]
preview([...args,'--out',file('dry'),'--neutral'])
preview([...args,'--light','--out',file('both')])
assert.throws(() => preview([...args,'--light','--out',file('both')]), {code:'EEXIST'})

// Exercise the marker across both tools after renaming each print.
for (const part of ['mix','vocal','backing']) {
  const copy=file('renamed-'+part+'.wav')
  fs.copyFileSync(file('both/'+part+'.wav'),copy,fs.constants.COPYFILE_EXCL)
  assert.throws(()=>run(meek,['prepare','--inspect','--vocal',copy,'--inst',file('bed.flac')]),/AA print/)
}

const session = 'both/session/'
const plan = JSON.parse(read(session+'plan.json'))
assert.equal(plan.vocal_db,-0.49)
assert.equal(plan.instrumental_db,0)
assert.deepEqual(plan.rides,[{ start:57600, end:67680, gain_db:-3 }])
const oracle = String.raw`  if #rides>0 then
    local f=assert(io.open(dir.."curve.txt","w"))
    for i=2,#rides,4 do
      for _,first in ipairs({rides[i][1],rides[i+2][1]}) do
        for j=first,first+959 do
          local _,v=r.Envelope_Evaluate(env,j/48000,48000,1)
          local amp=r.ScaleFromEnvelopeMode(r.GetEnvelopeScalingMode(env),v)
          f:write(j," ",amp,"\n")
        end
      end
    end
    f:close()
  end`
for (const mode of ['wrong','fader','envelope']) {
  const dir = file(mode)
  fs.mkdirSync(dir)
  for (const name of ['vocal.wav','instrumental.flac','Snapshot.lua']) {
    fs.copyFileSync(file(session+name),path.join(dir,name),fs.constants.COPYFILE_EXCL)
  }
  let importer = read(session+'Open Meek.lua')
  let inspect = read(session+'inspect.lua')
  if (mode === 'fader') {
    importer = importer.replace(/^local points=.*$/m,'local points={}')
    inspect = inspect.replace(/^local rides=.*$/m,'local rides={}')
  } else {
    importer = importer.replace('local gains={-0.49,0}','local gains={0,0}')
    if (mode === 'envelope') {
      inspect = inspect.replace('local gain={-0.49,0}','local gain={0,0}')
        .replace('\nend\n\nlocal ok,err','\n'+oracle+'\nend\n\nlocal ok,err')
    }
  }
  write(mode+'/Open Meek.lua',importer)
  write(mode+'/inspect.lua',inspect)
  launch(dir,profile,'inspect')
  const receipt = read(mode+'/host.txt')
  if (mode === 'wrong') {
    assert.match(receipt,/Unexpected host value/)
    continue
  }
  const copy = renderCopy(read(mode+'/Meek.rpp'),'vocal',dir,{ frames:432000, tracks:2 },receipt)
  write(mode+'/vocal.rpp',copy.replace('RENDER_PATTERN "vocal"','RENDER_PATTERN "result"'))
  launch(dir,profile,'vocal')
}

function samples(name) {
  const bytes = fs.readFileSync(file(name))
  for (let i=12; i+8<=bytes.length;) {
    const size = bytes.readUInt32LE(i+4)
    if (bytes.toString('ascii',i,i+4) === 'data') {
      assert.equal(size,432000*8)
      return new Float32Array(bytes.buffer,bytes.byteOffset+i+8,size/4)
    }
    i += size+8+size%2
  }
  throw Error('Missing audio')
}
const dry = samples('dry/vocal.wav')
const curve = new Map(read('envelope/curve.txt').trim().split(/\r?\n/).map(row => row.split(' ').map(Number)))
assert.equal(curve.size,1920)
for (const mode of ['fader','envelope','both']) {
  const print = samples(mode+(mode==='both'?'/vocal.wav':'/result.wav'))
  let error=0, tail=0, onset=-1, peak=0
  const fader = mode==='envelope'?1:10**(plan.vocal_db/20)
  for (let i=0; i<print.length; ++i) {
    const j = Math.floor(i/2)
    if (onset<0 && Math.abs(print[i])>1e-5) onset=j
    const ride = mode==='fader'?1:curve.get(j)??(j>=58560 && j<66720?10**(-3/20):1)
    const delta = Math.abs(print[i]-dry[i]*fader*ride)
    error=Math.max(error,delta)
    if (j>=60000 && j<65000) peak=Math.max(peak,Math.abs(print[i]))
    if (j>=384000) tail=Math.max(tail,delta)
  }
  const levelError = 20*Math.log10(peak/(0.24*fader))+(mode==='fader'?0:3)
  console.log({ mode, onset, levelError, error, tail })
  assert(onset===19201 && Math.abs(levelError)<=0.001 && error<=1e-5 && tail<=1e-5)
}
