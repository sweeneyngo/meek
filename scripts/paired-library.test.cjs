const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const script = path.join(__dirname,'reference.cjs')
const {rate,wav} = require('./paired-fixture.cjs')

test('paired references save only valid measurements and compare privately across songs', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'secret-session '))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const library = path.join(root,'secret-library')
  const store = path.join(library,'.aa-pairs')
  const hidden = /secret-session|secret-library|hidden-title|private-|\.wav|RIFF|fLaC/i
  const keys = /secret-song|secret-id|secret-passage/i
  function run(command,options={},ok=true) {
    const flags = Object.entries(options).flatMap(([key,value])=>
      value===true ? ['--'+key] : ['--'+key,String(value)])
    const proc = spawnSync(process.execPath,[script,command,'--library',library,...flags],
      {cwd:root,encoding:'utf8',windowsHide:true,timeout:30000})
    if (proc.error) throw proc.error
    const output = proc.stdout+proc.stderr
    assert.doesNotMatch(output,hidden)
    if (!ok || command.endsWith('-stems')) assert.doesNotMatch(output,keys)
    assert.equal(proc.status===0,ok,output)
    const result = JSON.parse(proc.stdout)
    assert.equal(result.ok,ok)
    return result
  }
  function fixture(key,hz,gain,bed) {
    const tone = (offset,amp)=>i=>amp*Math.sin(2*Math.PI*(hz+offset)*i/rate)
    const direct=tone(0,.12), returns=tone(400,.05), backing=tone(800,bed)
    const vocal=i=>direct(i)+returns(i), file=i=>vocal(i)+backing(i)
    const input={song:'secret-song-'+key,type:'personal',section:'verse',start:0,end:1}
    for (const [role,sample] of Object.entries({file,vocal,backing,direct,returns})) {
      input[role]=path.join(root,'private-'+key+'-'+role+'.wav')
      fs.writeFileSync(input[role],wav(sample,gain))
    }
    return input
  }
  const close = (value,ratio)=>assert(Number.isFinite(value) &&
    Math.abs(value-20*Math.log10(ratio))<.02,String(value))
  const ref = fixture('one',300,1,.26)
  const candidate = fixture('two',330,.25,.13)
  const id = 'secret-id-one'
  const add = {...ref,id}
  const shifted = path.join(root,'private-shift.wav')
  const original = fs.readFileSync(ref.vocal)
  const delayed = Buffer.from(original)
  const offset = delayed.length-rate*8
  delayed.copyWithin(offset+8,offset)
  delayed.fill(0,offset,offset+8)
  fs.writeFileSync(shifted,delayed)

  const rejected = run('add-stems',{...add,vocal:shifted})
  assert.equal(rejected.saved,false)
  assert.equal(rejected.status,'fallback')
  assert.equal(rejected.diagnostic.code,'sum_mismatch')
  assert.equal(run('compare-stems',candidate).prominence.count,0)
  assert(!fs.existsSync(library))

  const saved = run('add-stems',add)
  assert.equal(saved.version,3)
  assert.equal(saved.saved,true)
  const recordFile = path.join(store,'ref-'+id+'.json')
  const bytes = fs.readFileSync(recordFile)
  assert(bytes.length<4096)
  assert.doesNotMatch(bytes.toString(),hidden)
  const record = JSON.parse(bytes)
  assert.equal(record.version,3)
  assert.equal(record.id,id)
  assert.equal(record.song,ref.song)
  assert.equal(record.type,'personal')
  close(record.metrics.prominence_db,.5)
  close(record.metrics.depth_db,5/12)
  run('add-stems',{...candidate,id},false)
  assert.deepEqual(fs.readFileSync(recordFile),bytes)
  assert.deepEqual(run('list').records,[])
  assert.deepEqual(run('list',{pairs:true}).records,[record])
  assert.deepEqual(run('inspect',{pairs:true,id}).record,record)
  run('inspect',{id},false)

  // Include the candidate in the store, then hold out that key in another case.
  const second = 'secret-id-two'
  const dry = {...candidate}
  delete dry.direct
  delete dry.returns
  assert.equal(run('add-stems',{...dry,id:second}).saved,true)
  assert.equal(run('inspect',{pairs:true,id:second}).record.metrics.depth_db,null)
  const compare = {...candidate,song:candidate.song.toUpperCase(),type:'master',source:'personal'}
  const result = run('compare-stems',compare)
  assert.equal(result.version,3)
  assert.equal(result.section,'verse')
  assert.equal(result.type,'master')
  for (const metric of [result.prominence,result.depth]) {
    assert.equal(metric.count,1)
    assert.equal(metric.status,'fallback')
    assert.equal(metric.reason,'limited_reference_evidence')
    assert.equal(metric.groups.length,1)
    const group = metric.groups[0]
    assert.equal(group.type,'personal')
    assert.equal(group.count,1)
    assert.equal(group.passage_weighted_songs,0)
    assert.equal(group.range_db,null)
  }
  close(result.prominence.candidate_db,1)
  close(result.prominence.groups[0].median_db,.5)
  close(result.prominence.groups[0].delta_db,2)
  close(result.depth.candidate_db,5/12)
  close(result.depth.groups[0].delta_db,1)
  const partial = run('compare-stems',dry)
  assert.equal(partial.prominence.count,1)
  assert.equal(partial.depth.status,'unavailable')
  assert.equal(partial.depth.reason,'missing_components')
  run('compare-stems',{...candidate,source:'estimate'},false)
  run('compare-stems',{...candidate,pairs:true},false)
  assert.equal(run('list',{pairs:true}).records.length,2)
  assert.equal(run('remove',{pairs:true,id:second}).removed,true)
  assert.deepEqual(run('list',{pairs:true}).records,[record])

  const estimated = {...candidate,type:'estimate'}
  assert.equal(run('compare-stems',estimated).prominence.reason,'no_comparable_songs')
  run('compare-stems',{...estimated,source:'master'},false)
  assert.equal(run('add-stems',{...ref,id:second,type:'estimate'}).version,6)
  const unlabelled=run('inspect',{pairs:true,id:second}).record
  assert.equal(unlabelled.version,6)
  assert(!Object.hasOwn(unlabelled,'passage'))
  const separated = run('compare-stems',estimated)
  assert.equal(separated.uncertain,true)
  assert.equal(separated.prominence.reason,'estimates_only')
  assert.deepEqual(separated.prominence.groups.map(g=>g.type),['estimate'])
  assert.deepEqual(run('compare-stems',candidate).prominence.groups.map(g=>g.type),['personal'])
  // Same local times can refer to different cropped audio. An explicit key
  // links repeated runs without disclosing it in comparison output.
  const passage='secret-passage-A'
  const third='secret-id-three'
  const marked={...ref,id:third,type:'estimate',passage}
  run('add-stems',{...marked,passage:'invalid/key'},false)
  run('compare-stems',{...estimated,passage},false)
  assert.equal(run('add-stems',marked).version,6)
  const labelled=run('inspect',{pairs:true,id:third}).record
  assert.equal(labelled.passage,passage)
  assert.equal(labelled.version,6)
  const loud=fixture('four',300,1,.065)
  const other={...loud,song:ref.song,id:'secret-id-four',type:'estimate',passage:passage.toUpperCase()}
  assert.equal(run('add-stems',other).saved,true)
  const stats=()=>run('compare-stems',estimated).prominence
  const mixed=stats().groups[0]
  assert.equal(mixed.passage_weighted_songs,0)
  assert.deepEqual(mixed.splits,{same_passage:0,different_passages_only:0,unresolved:1})
  const entry=path.join(store,'ref-'+third+'.json')
  // Legacy estimates remain available for local administration only.
  const old3={...unlabelled,version:3}, old4={...labelled,version:4}
  fs.writeFileSync(path.join(store,'ref-'+second+'.json'),JSON.stringify(old3))
  fs.writeFileSync(entry,JSON.stringify(old4))
  const filtered=run('compare-stems',estimated)
  for (const metric of [filtered.prominence,filtered.depth]) {
    assert.equal(metric.excluded.unchecked_estimates,2)
    assert.equal(metric.count,1)
    assert.equal(metric.reason,'estimates_only')
  }
  close(filtered.prominence.groups[0].median_db,2)
  const admin=run('list',{pairs:true}).records
  for (const old of [old3,old4]) {
    assert.deepEqual(admin.find(r=>r.id===old.id),old)
    assert.deepEqual(run('inspect',{pairs:true,id:old.id}).record,old)
  }
  assert.equal(run('remove',{pairs:true,id:second}).removed,true)
  fs.writeFileSync(entry,JSON.stringify(labelled))
  const split=stats()
  assert.equal(split.reason,'unstable_direction')
  assert.equal(split.groups[0].passage_weighted_songs,1)
  assert.deepEqual(split.groups[0].splits,{same_passage:1,different_passages_only:0,unresolved:0})
  for (const bad of [{version:3},{version:7},{type:'master'},{passage:'secret-passage/broken'},{passage:null}]) {
    fs.writeFileSync(entry,JSON.stringify({...labelled,...bad}))
    run('compare-stems',estimated,false)
  }
  fs.writeFileSync(entry,JSON.stringify(labelled))

  // Keyed known stems have their own version. The legacy personal passage
  // prevents deduplication for that recording in the personal group only.
  for(const type of ['personal','master']) {
    const known={...ref,type,id:'secret-id-'+type,passage}
    run('add-stems',{...known,passage:'secret-passage/broken'},false)
    assert.equal(run('add-stems',known).version,5)
    const stored=run('inspect',{pairs:true,id:known.id}).record
    assert.equal(stored.version,5)
    assert.equal(stored.type,type)
    assert.equal(stored.passage,passage)
  }
  const known=run('compare-stems',candidate)
  for(const metric of [known.prominence,known.depth]) {
    assert.equal(metric.count,1)
    assert.deepEqual(metric.groups.map(g=>[g.type,g.count,g.passage_weighted_songs]),
      [['master',1,1],['personal',1,0]])
  }
  run('compare-stems',{...candidate,passage},false)
  const knownFile=path.join(store,'ref-secret-id-master.json')
  const knownRecord=JSON.parse(fs.readFileSync(knownFile))
  for(const bad of [{version:4},{type:'estimate'},{passage:null},{passage:'secret-passage/broken'}]) {
    fs.writeFileSync(knownFile,JSON.stringify({...knownRecord,...bad}))
    run('list',{pairs:true},false)
  }
  fs.writeFileSync(knownFile,JSON.stringify(knownRecord))
  assert.deepEqual(fs.readFileSync(recordFile),bytes)

  for (const bad of [{depth_status:'missing_components'},{depth_db:null},{depth_blocks:-1},
    {active_blocks:1},{paired_blocks:0},{prominence_db:'private-metadata'}]) {
    fs.writeFileSync(recordFile,JSON.stringify({...record,metrics:{...record.metrics,...bad}}))
    run('list',{pairs:true},false)
  }
  // An unexpected field must not be reflected in management or comparison output.
  fs.writeFileSync(recordFile,JSON.stringify({...record,extra:'private-metadata'}))
  run('inspect',{pairs:true,id},false)
  run('compare-stems',candidate,false)
  assert.deepEqual(fs.readFileSync(ref.vocal),original)
})
