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
  function fixture(key,hz,gain,bed,returnLevel=.05) {
    const tone = (offset,amp)=>i=>amp*Math.sin(2*Math.PI*(hz+offset)*i/rate)
    const direct=tone(0,.12), returns=tone(400,returnLevel), backing=tone(800,bed)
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
  assert.equal(saved.version,8)
  assert.equal(saved.saved,true)
  const recordFile = path.join(store,'ref-'+id+'.json')
  const bytes = fs.readFileSync(recordFile)
  assert(bytes.length<4096)
  assert.doesNotMatch(bytes.toString(),hidden)
  const record = JSON.parse(bytes)
  assert.equal(record.version,8)
  assert.deepEqual([record.metrics.direct_only_blocks,record.metrics.returns_only_blocks],[0,0])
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
  const missing=run('inspect',{pairs:true,id:second}).record.metrics
  assert.deepEqual([missing.depth_db,missing.direct_only_blocks,missing.returns_only_blocks],[null,null,null])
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
    assert.equal(group.holdout_delta_range_db,null)
    assert.equal(group.holdout_reversal,null)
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
  assert.equal(run('add-stems',{...ref,id:second,type:'estimate'}).version,9)
  const unlabelled=run('inspect',{pairs:true,id:second}).record
  assert.equal(unlabelled.version,9)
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
  assert.equal(run('add-stems',marked).version,9)
  const labelled=run('inspect',{pairs:true,id:third}).record
  assert.equal(labelled.passage,passage)
  assert.equal(labelled.version,9)
  const loud=fixture('four',300,1,.065)
  const other={...loud,song:ref.song,id:'secret-id-four',type:'estimate',passage:passage.toUpperCase()}
  assert.equal(run('add-stems',other).saved,true)
  const stats=()=>run('compare-stems',estimated).prominence
  const mixed=stats().groups[0]
  assert.equal(mixed.passage_weighted_songs,0)
  assert.deepEqual(mixed.splits,{same_passage:0,different_passages_only:0,unresolved:1})
  const entry=path.join(store,'ref-'+third+'.json')
  // Older records omit the split. Checked v6 estimates remain eligible.
  function old(r,version) {
    const {direct_only_blocks,returns_only_blocks,...metrics}=r.metrics
    return {...r,version,metrics}
  }
  const old6=old(labelled,6)
  fs.writeFileSync(entry,JSON.stringify(old6))
  assert.deepEqual(run('inspect',{pairs:true,id:third}).record,old6)
  assert.deepEqual(stats().groups[0],mixed)
  const old3=old(unlabelled,3), old4=old(labelled,4)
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
  const notices=report=>report.limitations.filter(s=>s.includes('which reference recording is left out'))
  const splitReport=run('compare-stems',estimated)
  const split=splitReport.prominence
  assert.equal(split.reason,'unstable_direction')
  assert.equal(split.groups[0].holdout_reversal,null)
  assert.deepEqual(notices(splitReport),[])
  assert.equal(split.groups[0].passage_weighted_songs,1)
  assert.deepEqual(split.groups[0].splits,{same_passage:1,different_passages_only:0,unresolved:0})
  for (const bad of [{version:3},{version:7},{type:'master'},{passage:'secret-passage/broken'},{passage:null}]) {
    fs.writeFileSync(entry,JSON.stringify({...labelled,...bad}))
    run('compare-stems',estimated,false)
  }
  fs.writeFileSync(entry,JSON.stringify(labelled))

  // The unkeyed personal passage prevents deduplication in that group only.
  for(const type of ['personal','master']) {
    const known={...ref,type,id:'secret-id-'+type,passage}
    run('add-stems',{...known,passage:'secret-passage/broken'},false)
    assert.equal(run('add-stems',known).version,8)
    const stored=run('inspect',{pairs:true,id:known.id}).record
    assert.equal(stored.version,8)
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
  const old5=old(knownRecord,5)
  fs.writeFileSync(knownFile,JSON.stringify(old5))
  assert.deepEqual(run('inspect',{pairs:true,id:knownRecord.id}).record,old5)
  assert.equal(run('compare-stems',candidate).depth.count,1)
  // Same five input prints remeasured under another label after migration.
  const alias={...ref,id:'secret-id-new',song:'secret-song-new',type:'master'}
  const live=run('compare-stems',{...ref,song:alias.song,source:'master'})
  assert.equal(live.depth.groups[0].legacy_reuse_warning.candidate_matches,1)
  assert.equal(run('add-stems',alias).version,8)
  const peers=run('compare-stems',{...candidate,source:'master'})
  assert.deepEqual(notices(peers),[])
  for (const metric of [peers.prominence,peers.depth]) {
    assert.equal(metric.count,2)
    assert.deepEqual(metric.groups[0].holdout_delta_range_db,Array(2).fill(metric.groups[0].delta_db))
    assert.equal(metric.groups[0].holdout_reversal,false)
    assert.equal(metric.groups[0].legacy_reuse_warning.peer_matches,2)
    assert(!metric.groups[0].reuse_warning)
  }
  assert.deepEqual(run('inspect',{pairs:true,id:knownRecord.id}).record,old5)
  assert(run('remove',{pairs:true,id:alias.id}).removed)
  // The two printed vocal-to-backing ratios now bracket the candidate.
  assert(run('add-stems',{...loud,id:alias.id,type:'master'}).saved)
  const focus=run('compare-stems',{...candidate,source:'master'})
  const bracket=focus.prominence
  assert.equal(bracket.reason,'unstable_direction')
  assert.equal(bracket.groups[0].holdout_reversal,true)
  assert.equal(notices(focus).length,1)
  assert.match(notices(focus)[0],/For prominence in the master group.*above or below the median/)
  const [low,high]=bracket.groups[0].holdout_delta_range_db
  close(low,.5)
  close(high,2)
  assert(run('remove',{pairs:true,id:alias.id}).removed)
  // Only the return-to-direct ratios bracket this candidate.
  const lowReturn=fixture('low-return',300,1,.26,.02)
  const middleReturn=fixture('middle-return',330,.25,.13,.035)
  assert(run('add-stems',{...lowReturn,id:alias.id,type:'master'}).saved)
  const depthOnly=run('compare-stems',middleReturn)
  // The personal group disagrees with the master median. That reason
  // takes priority without hiding the reversal within the master group.
  assert.equal(depthOnly.depth.reason,'conflicting_sources')
  assert.equal(depthOnly.depth.status,'fallback')
  assert.equal(depthOnly.depth.groups[0].holdout_reversal,true)
  assert.equal(depthOnly.depth.groups[1].holdout_reversal,null)
  assert.equal(depthOnly.prominence.groups[0].holdout_reversal,false)
  assert.equal(notices(depthOnly).length,1)
  assert.match(notices(depthOnly)[0],/For depth in the master group.*above or below the median/)
  assert(run('remove',{pairs:true,id:alias.id}).removed)
  for(const bad of [{version:4},{type:'estimate'},{passage:null},{passage:'secret-passage/broken'}]) {
    fs.writeFileSync(knownFile,JSON.stringify({...knownRecord,...bad}))
    run('list',{pairs:true},false)
  }
  fs.writeFileSync(knownFile,JSON.stringify(knownRecord))
  assert.deepEqual(fs.readFileSync(recordFile),bytes)

  // Keep a real one-sided split even when no blocks overlap. The old
  // aggregate counts alone cannot tell which signal was active.
  const silent=path.join(root,'private-silent.wav')
  fs.writeFileSync(silent,wav(()=>0,1))
  const sparse={...ref,id:'secret-id-sparse',direct:silent,returns:ref.vocal}
  assert(run('add-stems',sparse).saved)
  const inspectSparse=()=>run('inspect',{pairs:true,id:sparse.id}).record
  const current=inspectSparse(), m=current.metrics
  assert.equal(m.depth_status,'insufficient_overlap')
  assert.deepEqual([m.depth_blocks,m.direct_only_blocks,m.returns_only_blocks],[0,0,10])
  const sparseFile=path.join(store,'ref-'+sparse.id+'.json')
  const legacy=old(current,3)
  fs.writeFileSync(sparseFile,JSON.stringify(legacy))
  assert.deepEqual(inspectSparse(),legacy)
  assert.deepEqual(JSON.parse(fs.readFileSync(sparseFile)),legacy)

  for (const bad of [{depth_status:'missing_components'},{depth_db:null},{depth_blocks:-1},
    {direct_only_blocks:undefined},{returns_only_blocks:null},{direct_only_blocks:1},
    {direct_only_blocks:-1,returns_only_blocks:1},{direct_only_blocks:.5,returns_only_blocks:-.5},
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
