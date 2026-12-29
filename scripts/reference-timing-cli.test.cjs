const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync,spawnSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const {wav} = require('./paired-fixture.cjs')

// Stereo noise plus a separate gated center. Delay only the bed inside the mix.
function signals(rate,lag,seconds) {
  let seed=230
  const noise=()=>{
    seed=(Math.imul(seed,1664525)+1013904223)|0
    return seed/2147483648
  }
  const frames=seconds*rate, bed=wav(()=>0,1,frames)
  bed.writeUInt32LE(rate,24)
  bed.writeUInt32LE(rate*8,28)
  const mix=Buffer.from(bed), offset=bed.length-frames*8
  for (let i=0;i<frames;i++) {
    const center=i%rate<rate/2 ? .08*noise() : 0
    for (const j of [offset+8*i,offset+8*i+4]) {
      bed.writeFloatLE(.2*noise(),j)
      mix.writeFloatLE(center+(i<lag?0:bed.readFloatLE(j-8*lag)),j)
    }
  }
  return {mix,bed}
}

test('timing checks a private native-rate selection without writing or aligning files',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'secret-timing-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const file=name=>path.join(root,'private-'+name)
  for (const [rate,lag,seconds] of [[48000,0,15],[44100,37,16]]) {
    const {mix,bed}=signals(rate,lag,seconds)
    fs.writeFileSync(file(rate+'-mix.wav'),mix)
    fs.writeFileSync(file(rate+'-bed.wav'),bed)
  }
  execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',file('44100-bed.wav'),'-c:a','flac',file('bed.flac')],
    {windowsHide:true,timeout:15000})
  execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',file('48000-bed.wav'),'-ac','1',file('mono.wav')],
    {windowsHide:true,timeout:15000})
  fs.writeFileSync(file('silent.wav'),wav(()=>0,1,15*48000))
  fs.writeFileSync(file('bad.wav'),'private-invalid')
  const inventory=()=>fs.readdirSync(root).sort().map(name=>[name,
    createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex')])
  const before=inventory()
  const base={file:file('48000-mix.wav'),backing:file('48000-bed.wav'),start:0,end:15}
  function run(changes={},ok=true) {
    const flags=Object.entries({...base,...changes}).filter(([,v])=>v!==null).flatMap(([k,v])=>['--'+k,String(v)])
    const proc=spawnSync(process.execPath,[path.join(__dirname,'reference.cjs'),'timing',...flags],
      {cwd:root,encoding:'utf8',windowsHide:true,timeout:30000})
    if (proc.error) throw proc.error
    assert.doesNotMatch(proc.stdout+proc.stderr,/private-|secret-timing-|hidden-title|\.wav|\.flac/i)
    assert.equal(proc.status,ok?0:1,proc.stdout)
    const result=JSON.parse(proc.stdout)
    assert.equal(result.ok,ok)
    return result
  }
  const synced=run()
  assert.deepEqual([synced.status,synced.sample_rate,synced.lag_frames],['consistent',48000,0])
  const late=run({file:file('44100-mix.wav'),backing:file('bed.flac'),start:1,end:16})
  assert.deepEqual([late.status,late.sample_rate,late.lag_frames],['offset',44100,37])
  const quiet=run({backing:file('silent.wav')})
  assert.equal(quiet.status,'review')
  assert.equal(quiet.lag_frames,null)
  for (const key of Object.keys(base)) run({[key]:null},false)
  for (const invalid of [{start:-1,end:14},{end:14.99},{end:16},{start:1,end:16},{library:file('library')},
    {type:'estimate'},{file:path.basename(base.backing)},{file:file('bad.wav')},
    {backing:file('mono.wav')},{backing:file('bed.flac')}]) run(invalid,false)
  assert.deepEqual(inventory(),before)
})
