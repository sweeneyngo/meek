const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {spawnSync}=require('node:child_process')
const {wav,rate}=require('./paired-fixture.cjs')
const {coverage}=require('./edition-coverage.cjs')

const song={file:'secret-mix.wav',backing:'secret-bed.wav',starts:[0]}
const hidden=/secret|private-|hidden-title|\.wav|\.json|mix_minus_backing|sample_rate|chorus/i
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-coverage-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const file=name=>path.join(root,name)
  const manifest=file('secret.json')
  const args=['--manifest',manifest,'--confirm-edition']
  function run(flags=args) {
    const p=spawnSync(process.execPath,[path.join(__dirname,'edition-coverage.cjs'),...flags],
      {encoding:'utf8',timeout:60000,windowsHide:true})
    if(p.error) throw p.error
    assert.doesNotMatch(p.stdout+p.stderr,hidden)
    const r=JSON.parse(p.stdout)
    assert.equal(p.status,r.ok?0:1)
    return r
  }
  return {file,manifest,args,run,root}
}

test('real edition preserves anonymous song and window order through failures and a local dropout',t=>{
  const {file,manifest,run,root}=fixture(t)
  const n=30*rate, bed=wav(()=>0,1,n), mix=Buffer.from(bed), offset=mix.length-n*8
  let seed=93
  const noise=()=>{seed=(Math.imul(seed,1664525)+1013904223)|0;return seed/2147483648}
  for(let i=0;i<n;i++) {
    const center=.06*noise()
    for(const j of [offset+8*i,offset+8*i+4]) {
      const v=.2*noise()
      bed.writeFloatLE(v,j)
      mix.writeFloatLE(v+center,j)
    }
  }
  mix.fill(0,mix.length-8*rate/4)
  const bad='secret-invalid.wav'
  fs.writeFileSync(file(bad),'hidden-title')
  fs.writeFileSync(file(song.file),mix)
  fs.writeFileSync(file(song.backing),bed)
  fs.writeFileSync(manifest,JSON.stringify([{...song,file:bad},{...song,starts:[15,32,0]}]))
  const snapshot=()=>fs.readdirSync(root).sort().map(name=>{
    const s=fs.statSync(file(name),{bigint:true})
    return [name,s.size,s.mtimeNs]
  })
  const before=snapshot()
  assert.deepEqual(run(),{ok:false,version:1,
    total:{requested:4,measured:1,withheld:1,failed:2,coverage:1/4},
    songs:[
      {requested:1,measured:0,withheld:0,failed:1,coverage:0,outcomes:['failed']},
      {requested:3,measured:1,withheld:1,failed:1,coverage:1/3,outcomes:['timing_review','failed','measured']}
    ]})
  assert.deepEqual(snapshot(),before)
})

test('confirmation and a bounded local schedule are required before any comparisons',t=>{
  const {manifest,args,run}=fixture(t)
  const valid=JSON.stringify([song])
  fs.writeFileSync(manifest,valid)
  for(const flags of [args.slice(0,2),[...args,'--confirm-edition'],[...args,'--section','chorus'],
    [...args,'--manifest',manifest],['--manifest','../secret.json','--confirm-edition'],
    ['--manifest','https://secret.invalid/secret.json','--confirm-edition']]) assert(run(flags).error)
  for(const raw of ['secret','[]',valid.padEnd(65537),valid.replace('"starts"', '"starts":[15],"starts"'),
    JSON.stringify([{...song,starts:[]}]),JSON.stringify([{...song,section:'chorus'}])]) {
    fs.writeFileSync(manifest,raw)
    assert(run().error)
  }
  let calls=0
  const invoke=()=>{calls++}
  assert.throws(()=>coverage([song,{...song,starts:Array(64).fill(15)}],invoke))
  assert.throws(()=>coverage([song,null],invoke))
  assert.equal(calls,0)
})

const response=props=>({status:0,stdout:JSON.stringify({ok:true,version:1,...props})})
const review=reason=>response({status:'withheld',reason,metrics:null})
test('all withheld is a completed check with zero coverage, including repeated requests',()=>{
  const reasons=['aligned_timing_review','aligned_audio_unavailable','timing_review']
  const r=coverage([{...song,starts:[0,1,0,2]}],(_,i)=>review(reasons[i]))
  assert.equal(r.ok,true)
  assert.deepEqual(r.total,{requested:4,measured:0,withheld:4,failed:0,coverage:0})
  assert.deepEqual(r.songs[0].outcomes,[reasons[0],reasons[1],reasons[0],reasons[2]])
})

test('invalid requests and broken or unexpected responses stay in the denominator',()=>{
  const values={low_mid_db:0,high_db:0,dynamics_db:0,side_db:0}
  const metrics={mix:values,backing:values,mix_minus_backing:values}
  const good={status:'measured',metrics,lag_frames:-37,sample_rate:44100,aligned_lag_frames:0}
  const replies=[
    ()=>{throw Error('secret')},()=>({error:Error('secret'),status:null}),
    ()=>({status:0,stdout:'secret'}),()=>({...response(good),status:1}),
    ()=>response({...good,aligned_lag_frames:1}),()=>response({...good,metrics:null}),
    ()=>response({...good,metrics:{...metrics,mix_minus_backing:{...values,high_db:1}}}),
    ()=>response({...good,ok:false}),()=>response({...good,version:2}),
    ()=>review('secret'),()=>response({status:'withheld',reason:'timing_review',metrics}),
    ()=>review('timing_review'),()=>response(good)]
  const starts=[null,'chorus',...replies.keys()]
  const r=coverage([{...song,starts}],(_,i)=>replies[i]())
  assert.equal(r.ok,false)
  assert.deepEqual(r.total,{requested:15,measured:1,withheld:1,failed:13,coverage:1/15})
  assert.deepEqual(r.songs[0].outcomes,[...Array(13).fill('failed'),'timing_review','measured'])
  assert.doesNotMatch(JSON.stringify(r),hidden)
})
