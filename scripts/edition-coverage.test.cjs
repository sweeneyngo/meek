const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {spawnSync}=require('node:child_process')
const {wav,rate}=require('./paired-fixture.cjs')
const {coverage}=require('./edition-coverage.cjs')

const song={file:'secret-mix.wav',backing:'secret-bed.wav',starts:[0]}
const pair={...song,second_file:'secret-second.wav'}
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

test('real edition preserves anonymous window order and detects unequal lag and a dropout',t=>{
  const {file,manifest,run,root,args}=fixture(t)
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
  // Delay the second mix by 37 frames, then drop only the first mix's ending.
  const second=Buffer.from(mix)
  second.fill(0,offset)
  mix.copy(second,offset+37*8,offset)
  fs.writeFileSync(file(pair.second_file),second)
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
  fs.writeFileSync(manifest,JSON.stringify([{...pair,starts:[15,1,32]}]))
  const pairedBefore=snapshot()
  const totals={requested:3,both:1,only_first:0,only_second:1,neither:1,
    failed:1,first_failed:1,second_failed:1,lag_disagreements:1,coverage:1/3}
  assert.deepEqual(run([...args,'--paired']),{ok:false,version:1,paired:true,total:totals,
    songs:[{...totals,outcomes:[
      {first:'timing_review',second:'measured',lag_disagreement:null},
      {first:'measured',second:'measured',lag_disagreement:true},
      {first:'failed',second:'failed',lag_disagreement:null}
    ]}]})
  assert.deepEqual(snapshot(),pairedBefore)
  fs.writeFileSync(manifest,JSON.stringify([{...pair,file:'secret-missing.wav',starts:[1]}]))
  const missing=run([...args,'--paired'])
  assert.equal(missing.ok,false)
  assert.deepEqual(missing.total,{requested:1,both:0,only_first:0,only_second:1,neither:0,
    failed:1,first_failed:1,second_failed:0,lag_disagreements:0,coverage:0})
  assert.deepEqual(missing.songs[0].outcomes,[{first:'failed',second:'measured',lag_disagreement:null}])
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

test('paired mode validates every print and backing before invoking edition',t=>{
  const {manifest,args,run,root}=fixture(t)
  const flags=[...args,'--paired']
  fs.writeFileSync(manifest,JSON.stringify([pair]))
  assert(run().error)
  assert(run([...flags,'--paired']).error)
  assert(run([...args.slice(0,2),'--paired']).error)
  fs.writeFileSync(manifest,JSON.stringify([song]))
  assert(run(flags).error)
  let calls=0
  for(const bad of [song,{...pair,file:null},{...pair,second_file:' '},{...pair,second_file:42},
    {...pair,second_file:'./'+pair.file},{...pair,second_file:pair.backing},{...pair,file:pair.backing},
    {...pair,second_file:'../secret.wav'},{...pair,file:'https://secret.invalid/mix.wav'},
    {...pair,backing:'../secret.wav'},{...pair,starts:Array(64).fill(1)},{...pair,extra:true}]) {
    assert.throws(()=>coverage([pair,bad],()=>{calls++},{paired:true,cwd:root}))
  }
  assert.equal(calls,0)
})

const response=props=>({status:0,stdout:JSON.stringify({ok:true,version:1,...props})})
const review=reason=>response({status:'withheld',reason,metrics:null})
const values={low_mid_db:0,high_db:0,dynamics_db:0,side_db:0}
const metrics={mix:values,backing:values,mix_minus_backing:values}
const good={status:'measured',metrics,lag_frames:-37,sample_rate:44100,aligned_lag_frames:0}

test('paired coverage keeps repeated starts, failures on either side and distinct song totals',()=>{
  const pass=response(good), withheld=review('aligned_timing_review')
  const fail={status:1,stdout:'secret'}
  const replies=[[pass,pass],[pass,withheld],[withheld,pass],[withheld,withheld],
    [fail,pass],[pass,fail],[fail,withheld],[pass,response({...good,lag_frames:37})]]
  const rows=[{...pair,starts:[0,1,2,3,0]},{...pair,starts:[4,5,6,7,null]}]
  const calls=[]
  const r=coverage(rows,({file,backing},i)=>{
    calls.push([file,backing,i])
    return replies[i][file===pair.file?0:1]
  },{paired:true})
  assert.deepEqual(calls,rows.flatMap(row=>row.starts.filter(Number.isFinite)
    .flatMap(i=>[[pair.file,pair.backing,i],[pair.second_file,pair.backing,i]])))
  assert.equal(r.ok,false)
  assert.deepEqual(r.total,{requested:10,both:3,only_first:2,only_second:2,neither:3,
    failed:4,first_failed:3,second_failed:2,lag_disagreements:1,coverage:.3})
  assert.deepEqual(r.songs.map(({outcomes,...counts})=>counts),[
    {requested:5,both:2,only_first:1,only_second:1,neither:1,failed:0,
      first_failed:0,second_failed:0,lag_disagreements:0,coverage:.4},
    {requested:5,both:1,only_first:1,only_second:1,neither:2,failed:4,
      first_failed:3,second_failed:2,lag_disagreements:1,coverage:.2}])
  assert.deepEqual(r.songs[0].outcomes.map(x=>x.lag_disagreement),[false,null,null,null,false])
  assert.doesNotMatch(JSON.stringify(r),hidden)
  const complete=coverage([pair],()=>withheld,{paired:true})
  assert(complete.ok)
  assert.equal(complete.total.neither,1)
  assert.equal(complete.total.coverage,0)
})

test('all withheld is a completed check with zero coverage, including repeated requests',()=>{
  const reasons=['aligned_timing_review','aligned_audio_unavailable','timing_review']
  const r=coverage([{...song,starts:[0,1,0,2]}],(_,i)=>review(reasons[i]))
  assert.equal(r.ok,true)
  assert.deepEqual(r.total,{requested:4,measured:0,withheld:4,failed:0,coverage:0})
  assert.deepEqual(r.songs[0].outcomes,[reasons[0],reasons[1],reasons[0],reasons[2]])
})

test('invalid requests and broken or unexpected responses stay in the denominator',()=>{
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
