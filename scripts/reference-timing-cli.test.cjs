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
      mix.writeFloatLE(center,j)
    }
  }
  for(let i=Math.max(0,lag);i<frames+Math.min(0,lag);i++) {
    for(const j of [offset+8*i,offset+8*i+4])
      mix.writeFloatLE(mix.readFloatLE(j)+bed.readFloatLE(j-8*lag),j)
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

function editionFixture(t,rate,lag,seconds=16) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'secret-edition-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const {mix,bed}=signals(rate,lag,seconds)
  const file=path.join(root,'private-mix.wav'), backing=path.join(root,'private-bed.wav')
  fs.writeFileSync(file,mix)
  fs.writeFileSync(backing,bed)
  const args=['--file',file,'--backing',backing,'--start','1','--end','16']
  function run(action,flags,ok=true) {
    const p=spawnSync(process.execPath,[path.join(__dirname,'reference.cjs'),action,...flags],
      {cwd:root,encoding:'utf8',windowsHide:true,timeout:30000})
    if(p.error) throw p.error
    assert.doesNotMatch(p.stdout+p.stderr,/private-|secret-|hidden-title|\.wav|\.flac/i)
    assert.equal(p.status,ok?0:1,p.stdout)
    const r=JSON.parse(p.stdout)
    assert.equal(r.ok,ok)
    if(!ok) assert(!r.metrics)
    return r
  }
  const read=(source,start)=>run('compare',['--file',source,'--start',start.toFixed(6),
    '--end',(start+15).toFixed(6),'--section','other','--library','private-empty']).metrics
  const edition=()=>run('edition',[...args,'--confirm-edition'])
  return {root,file,backing,bed,args,run,read,edition}
}

test('edition measures the fixed mix interval and the matching native backing frames',t=>{
  for(const [rate,lag] of [[48000,0],[48000,12000],[44100,-37]]) {
    const {root,file,backing,bed,edition,read,args}=editionFixture(t,rate,lag,17)
    if(rate===44100) {
      args[3]=path.join(root,'private-bed.flac')
      execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',backing,'-c:a','flac',args[3]],
        {windowsHide:true,timeout:15000})
    }
    if(lag===12000) {
      // A bright burst after the aligned interval appears only on the raw clock.
      const end=bed.length-rate*8
      for(let j=end-lag*8;j<end;j+=4) bed.writeFloatLE(.5*Math.sin(j*Math.PI/32),j)
      fs.writeFileSync(backing,bed)
    }
    // Independently count native samples from the file origin. A time seek
    // with resampling can change the last displayed digit near a boundary.
    const from=rate-lag, crop=path.join(root,'private-aligned.wav')
    execFileSync('ffmpeg',['-nostdin','-v','error','-n','-i',args[3],'-af',
      'atrim=start_sample='+from+':end_sample='+(from+15*rate),'-c:a','pcm_f32le',crop],
      {windowsHide:true,timeout:15000})
    const snapshot=()=>fs.readdirSync(root).sort().map(name=>
      createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex'))
    const before=snapshot(), r=edition()
    assert.deepEqual([r.status,r.sample_rate,r.lag_frames,r.aligned_lag_frames],['measured',rate,lag,0])
    const full=read(file,1), aligned=read(crop,0)
    assert.deepEqual(r.metrics.mix,full)
    assert.deepEqual(r.metrics.backing,aligned)
    for(const k of Object.keys(full))
      assert.equal(r.metrics.mix_minus_backing[k],Math.round(1000*(full[k]-aligned[k]))/1000 || 0)
    if(lag===12000) assert(Math.abs(read(backing,1).high_db-aligned.high_db)>.1)
    assert.deepEqual(snapshot(),before)
  }
})

test('edition withholds incomplete shifts, ambiguous timing and a newly exposed edit',t=>{
  const positive=editionFixture(t,48000,12000)
  function withheld(r,reason) {
    assert.equal(r.status,'withheld')
    assert.equal(r.reason,reason)
    assert.equal(r.metrics,null)
    assert(!Object.hasOwn(r,'lag_frames'))
  }
  const {run,args,bed,backing,edition}=positive
  withheld(run('edition',[...args.slice(0,4),'--start','0','--end','15','--confirm-edition']),
    'aligned_audio_unavailable')
  const end=bed.length-15*48000*8
  bed.fill(0,end-12000*8,end)
  fs.writeFileSync(backing,bed)
  assert.equal(run('timing',args).lag_frames,12000)
  withheld(edition(),'aligned_timing_review')
  withheld(editionFixture(t,44100,-37).edition(),'aligned_audio_unavailable')
  withheld(editionFixture(t,48000,48001,18).edition(),'timing_review')
  const loop=signals(48000,0,16).bed
  const start=loop.length-16*48000*8
  loop.fill(loop.subarray(start,start+4800*8),start+4800*8)
  fs.writeFileSync(backing,loop)
  fs.writeFileSync(positive.file,loop)
  const ambiguous=edition()
  withheld(ambiguous,'timing_review')
  assert(ambiguous.reasons.includes('ambiguous'))
})

test('edition requires explicit confirmation, one 15 s interval and no library or labels',t=>{
  const {run,args,file}=editionFixture(t,48000,0)
  run('edition',args,false)
  run('timing',[...args,'--confirm-edition'],false)
  const confirmed=[...args,'--confirm-edition']
  for(const extra of [['--confirm-edition'],['--library','private-store'],['--song','secret-song'],
    ['--section','verse'],['--id','private-id']]) run('edition',[...confirmed,...extra],false)
  for(const [index,value] of [[3,file],[3,'private-missing.wav'],[7,'15.9'],[7,'16.1']])
    run('edition',confirmed.with(index,value),false)
  run('edition',confirmed.with(5,'2').with(7,'17'),false)
})
