const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {spawnSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const {main} = require('./preference-eligibility.cjs')

// Generated JSON only. Approval flags below exercise the gate in disposable folders.
const hash=s=>createHash('sha256').update(s).digest('hex')
const identity=id=>({song:'private-song-'+id,vocal_sha256:hash('voice'+id),instrumental_sha256:hash('backing'+id)})
const capture=(id,seconds)=>({id:'afbf3000-1200-4ddd-9000-'+String(id).padStart(12,'0'),unix_s:1700000000+seconds})
const placement=()=>({position:'matched',length:'matched',offset:'matched',playrate:'matched',source_path:'matched'})
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-study-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  function save(dir,name,obj) {
    const bytes=JSON.stringify(obj)
    fs.writeFileSync(path.join(dir,name+'.json'),bytes)
    return hash(bytes)
  }
  const holdout={...identity(0),split:'holdout'}
  function candidate(id,edit=()=>{}) {
    const r={...identity(id),split:'candidate',folder:'private-'+id,personal_balance:'approved',
      reason:'private-reason',dry_vocal_verified:true}
    const dir=path.join(root,r.folder), run='private-run-'+id
    fs.mkdirSync(dir,{recursive:true})
    const manifest={schema:1,run,vocal:{sha256:r.vocal_sha256},instrumental:{sha256:r.instrumental_sha256}}
    const report={run,ok:true,plan:{neutral:false,vocal_db:-2,instrumental_db:-4,rides:[{start:48000}]}}
    const before={run,vocal:'kept',instrumental:'kept',fx:'unplanned',rides:[{start:48000,status:'kept'}],
      fader_balance:{planned_db:2,measured_db:2,delta_db:0},
      item_placement:{vocal:placement(),instrumental:placement()},
      edit_context:{vocal_pre_fx:'matched',instrumental_pre_fx:'matched',
        vocal_post_fx:'matched',instrumental_post_fx:'matched',vocal_return_fx:'matched',
        instrumental_fx:'matched',vocal_media:{status:'matched',changes:{}},instrumental_media:{status:'matched',changes:{}}}}
    const after=structuredClone(before)
    before.capture=capture(2*id,0)
    after.capture=capture(2*id+1,10)
    after.vocal='adjusted'
    after.fader_balance={planned_db:2,measured_db:2.5,delta_db:0.5}
    edit({manifest,report,before,after})
    manifest.report_sha256=save(dir,'report',report)
    r.manifest_sha256=save(dir,'manifest',manifest)
    r.before_sha256=save(dir,'retained-before',before)
    r.after_sha256=save(dir,'retained-after',after)
    return r
  }
  function run(...records) {
    save(root,'study',{version:1,records:[holdout,...records]})
    const result=main([root])
    assert.equal(result.groups,result.held_out+result.eligible+Object.values(result.excluded).reduce((a,b)=>a+b,0))
    assert.doesNotMatch(JSON.stringify(result),/private-|[a-f0-9]{64}|delta_db|host_wet_percent|0\.5|afbf3000|unix_s|17000000/i)
    return result
  }
  return {root,holdout,candidate,run}
}

test('only explicit approval of the exact evidence counts, and withdrawal precedes all reads',t=>{
  const {run,candidate}=fixture(t)
  const a=candidate(1)
  assert.equal(run(a).eligible,1)
  const read=fs.readFileSync
  const opened=[]
  t.mock.method(fs,'readFileSync',function(file,...args) {
    if (path.basename(file)!=='study.json') opened.push(file)
    return read.call(this,file,...args)
  })
  for (const personal_balance of [undefined,null,true,'declined','approved ']) {
    assert.equal(run({...a,personal_balance}).excluded.not_approved,1)
  }
  assert.equal(run({...a,reason:' '}).excluded.not_approved,1)
  const revoked={...identity(1),split:'candidate',personal_balance:'withdrawn'}
  assert.equal(run(a,revoked).excluded.withdrawn,1)
  assert.deepEqual(run(a,revoked),run(revoked,a))
  assert.deepEqual(opened,[])
})

test('a marked mono cancellation excludes even an approved balance edit without relying on text',t=>{
  const {run,candidate}=fixture(t)
  const marked=candidate(1,({report})=>{
    report.plan.mono_cancellation=[4800,45120]
  })
  const unmarked=candidate(2,({report})=>{
    report.plan.reasons=['The dry vocal nearly cancels in mono.']
  })
  assert.equal(run(unmarked).eligible,1)
  const result=run(marked,unmarked)
  assert.equal(result.eligible,1)
  assert.equal(result.excluded.context,1)
  assert.equal(run({...marked,personal_balance:'declined'}).excluded.not_approved,1)
})

test('ten identical repeats leave one eligible song, conflicting revisions withhold the group',t=>{
  const {run,candidate}=fixture(t)
  const a=candidate(1), b=candidate(2)
  const repeated=run(...Array(10).fill(a),b)
  assert.equal(repeated.submitted,12)
  assert.equal(repeated.groups,3)
  assert.equal(repeated.eligible,2)
  const revision={...candidate(3),song:' PRIVATE-SONG-1 '}
  const result=run(a,b,revision)
  assert.equal(result.eligible,1)
  assert.equal(result.excluded.conflicting_examples,1)
  assert.deepEqual(result,run(revision,b,a))
})

test('whole-song split blocks new prints and transitive aliases before reading held-out evidence',t=>{
  const {root,holdout,run,candidate}=fixture(t)
  const a=candidate(1), unrelated=candidate(2)
  for (const overlap of [{song:' PRIVATE-SONG-0 '},{vocal_sha256:holdout.vocal_sha256},
    {instrumental_sha256:holdout.instrumental_sha256}]) {
    assert.equal(run({...a,...overlap}).excluded.split_conflict,1)
  }
  const bridge={...identity(3),vocal_sha256:holdout.vocal_sha256,instrumental_sha256:a.instrumental_sha256,
    split:'candidate',personal_balance:null}
  const original=fs.readFileSync
  const reads=[]
  t.mock.method(fs,'readFileSync',function(file,...args) {
    if (path.dirname(file)===path.join(root,a.folder)) reads.push(file)
    return original.call(this,file,...args)
  })
  const result=run(a,bridge,unrelated)
  assert.equal(result.excluded.split_conflict,1)
  assert.equal(result.eligible,1)
  fs.writeFileSync(path.join(root,a.folder,'retained-after.json'),'private-changed')
  assert.deepEqual(result,run(unrelated,bridge,a))
  assert.deepEqual(reads,[])
})

test('approval of exact bytes still needs two valid, distinct and ordered observations',t=>{
  const {run,candidate}=fixture(t)
  // Each change is made before recording the synthetic approval hashes.
  for (const [reason,edit] of [
    ['unverified_capture',(a,b)=>{delete a.capture;delete b.capture}],
    ['unverified_capture',a=>{delete a.capture}],
    ['unverified_capture',(_,b)=>{b.capture=null}],
    ['unverified_capture',a=>{a.capture.id='invalid'}],
    ['unverified_capture',a=>{a.capture.id='00000000-0000-0000-0000-000000000000'}],
    ['unverified_capture',a=>{delete a.capture.unix_s}],
    ['unverified_capture',a=>{a.capture.unix_s=0}],
    ['unverified_capture',(_,b)=>{b.capture.unix_s=Number.MAX_SAFE_INTEGER+1}],
    ['reused_capture',(a,b)=>{b.capture=a.capture}],
    ['reused_capture',(a,b)=>{b.capture.id=a.capture.id.toUpperCase()}],
    ['reused_capture',(a,b)=>Object.assign(b,a)],
    ['unordered_capture',(a,b)=>{b.capture.unix_s=a.capture.unix_s}],
    ['unordered_capture',(a,b)=>{b.capture.unix_s=a.capture.unix_s-1}],
    ['unordered_capture',(a,b)=>{const original=structuredClone(a);Object.assign(a,b);Object.assign(b,original)}]
  ]) {
    const result=run(candidate(1,({before,after})=>edit(before,after)))
    assert.equal(result.eligible,0)
    assert.equal(result.excluded[reason],1)
  }
})

test('withhold every group sharing a run or either capture regardless of inventory order',t=>{
  const {run,candidate}=fixture(t)
  const a=candidate(1), independent=candidate(4)
  function sameRun({manifest,report,before,after}) {
    manifest.run=report.run=before.run=after.run='private-run-1'
  }
  for (const edit of [
    sameRun,
    ({after})=>{after.capture.id=capture(2,0).id.toUpperCase()},
    ({before})=>{before.capture.id=capture(3,0).id},
    x=>{sameRun(x);x.before.capture=capture(2,0);x.after.capture=capture(3,10)}
  ]) {
    const b=candidate(2,edit)
    const result=run(a,b,independent)
    assert.equal(result.eligible,1)
    assert.equal(result.excluded.shared_evidence,2)
    assert.deepEqual(run(independent,b,a),result)
  }
  // B shares a run with A and a capture with C. All three must be withheld.
  const b=candidate(2,sameRun)
  const c=candidate(3,({after})=>{after.capture.id=capture(4,0).id})
  const result=run(a,b,c)
  assert.equal(result.eligible,0)
  assert.equal(result.excluded.shared_evidence,3)
  assert.deepEqual(run(c,b,a),result)
})

test('unknown or changed dry, media, envelope and wet evidence cannot support attribution',t=>{
  const {run,candidate}=fixture(t)
  for (const dry_vocal_verified of [undefined,null,false,'true']) {
    assert.equal(run({...candidate(1),dry_vocal_verified}).excluded.context,1)
  }
  for (const edit of [
    x=>{delete x.edit_context.vocal_post_fx}, x=>{x.edit_context.instrumental_post_fx='unknown'},
    x=>{x.edit_context.vocal_post_fx='changed'},
    x=>{delete x.edit_context}, x=>{delete x.edit_context.vocal_pre_fx},
    x=>{x.edit_context.instrumental_pre_fx='changed'}, x=>{x.edit_context.vocal_return_fx='unknown'},
    x=>{x.edit_context.instrumental_fx='changed'}, x=>{x.edit_context.vocal_media.changes.take_gain=0.94},
    x=>{x.edit_context.instrumental_media.status='unknown'}, x=>{x.rides[0].status='bypassed'},
    x=>{x.rides=[]}, x=>{x.fx='unavailable'}
  ]) for (const side of ['before','after']) {
    assert.equal(run(candidate(1,x=>edit(x[side]))).excluded.context,1)
  }
})

test('isolated balance requires every placement check on both tracks at both captures',t=>{
  const {run,candidate}=fixture(t)
  for (const side of ['before','after']) for (const role of ['vocal','instrumental']) {
    for (const key of Object.keys(placement())) for (const value of ['changed','unknown',undefined]) {
      // Undefined drops the field before hashing the generated report.
      const result=run(candidate(1,x=>{x[side].item_placement[role][key]=value}))
      assert.equal(result.eligible,0,[side,role,key,value].join(' '))
      assert.equal(result.excluded.context,1)
    }
  }
})

test('reports with missing or malformed placement count as context gaps without excluding an independent song',t=>{
  const {run,candidate}=fixture(t)
  const valid=candidate(1)
  for (const edit of [
    ({before,after})=>{delete before.item_placement;delete after.item_placement},
    ({before})=>{before.item_placement=null},
    ({after})=>{delete after.item_placement.instrumental},
    ({before})=>{before.item_placement.vocal={}},
    ({after})=>{after.item_placement.vocal.source_path=true},
    ({before})=>{before.item_placement.instrumental.source_path='private-path'}
  ]) {
    const result=run(valid,candidate(2,edit))
    assert.equal(result.eligible,1)
    assert.equal(result.excluded.context,1)
  }
})

test('Foundation requires the planned wet envelope and complete control readings',t=>{
  const {run,candidate}=fixture(t)
  function trial(edit=()=>{}) {
    return run(candidate(1,({report,before,after})=>{
      report.foundation={entry:'Open Foundation.lua',stages:[{role:'de_essing',effect:'ReaComp',
        controls:[{index:0,value:-20}],wet_points:[[0,0],[100,0],[340,0.25],[810,0.25],[1050,0]]}]}
      before.fx={variant:'Foundation',stages:[{track:'Vocal',slot:0,role:'de_essing',effect:'ReaComp',
        status:'confirmed',controls:[{index:0,planned:-20,measured:-20}],routing:null,
        wet_envelope:{status:'confirmed',planned_points:5,measured_points:5}}]}
      after.fx=structuredClone(before.fx)
      edit(after.fx.stages[0])
    }))
  }
  assert.equal(trial().eligible,1)
  for (const edit of [
    s=>{delete s.wet_envelope}, s=>{s.wet_envelope.status='adjusted'}, s=>{s.wet_envelope.measured_points=0},
    s=>{s.controls[0].measured=null}, s=>{s.controls[0].measured=-17}, s=>{s.controls=[]}, s=>{s.slot=1}
  ]) assert.equal(trial(edit).excluded.context,1)
})

test('a fader-only change requires consistent leveler host Wet and no unavailable reason at either endpoint',t=>{
  const {run,candidate}=fixture(t)
  function trial(edit=()=>{}) {
    return run(candidate(1,({report,before,after})=>{
      report.foundation={entry:'Open Foundation.lua',stages:[{role:'leveling',effect:'ReaComp',
        controls:[{index:0,value:-20}]}]}
      before.fx={variant:'Foundation',stages:[{track:'Vocal',slot:0,role:'leveling',effect:'ReaComp',
        status:'confirmed',controls:[{index:0,planned:-20,measured:-20}],routing:null}]}
      after.fx=structuredClone(before.fx)
      edit([before.fx.stages[0],after.fx.stages[0]])
    }))
  }
  assert.equal(trial().eligible,1)
  const full={planned:100,measured:100}
  assert.equal(trial(stages=>stages.forEach(s=>{s.host_wet_percent=full})).eligible,1)
  for (const i of [0,1]) {
    const conflict=trial(stages=>{
      stages[i].host_wet_percent=full
      stages[i].unavailable_reason='offline'
    })
    assert.equal(conflict.excluded.context,1)
    assert.doesNotMatch(JSON.stringify(conflict),/unavailable_reason|offline/)
    for (const wet of [null,{planned:100},{planned:100,measured:null},{planned:100,measured:0},
      {planned:100,measured:75},{planned:100,measured:'100'},{planned:0,measured:100}]) {
      assert.equal(trial(stages=>{stages[i].host_wet_percent=wet}).excluded.context,1)
    }
  }
})

test('Space requires a confirmed wet return on the same variant at both endpoints',t=>{
  const {run,candidate}=fixture(t)
  function trial(edit=()=>{}) {
    return run(candidate(1,({report,before,after})=>{
      report.foundation={stages:[]}
      report.space={entry:'Open Space.lua',mode:'post_fader',wet_only:true,
        returns:[{effect:'ReaVerbate',send_db:-20,controls:[{index:2,value:35}]}]}
      before.fx={variant:'Space',stages:[{role:'room',effect:'ReaVerbate',status:'confirmed',track:'Vocal Room',
        slot:0,controls:[{index:2,planned:35,measured:35}],
        routing:{routed:true,planned_send_db:-20,measured_send_db:-20}}]}
      after.fx=structuredClone(before.fx)
      edit(after.fx.stages[0],after,report)
    }))
  }
  assert.equal(trial().eligible,1)
  for (const edit of [
    s=>{s.unavailable_reason='offline'},
    s=>{s.status='bypassed'}, s=>{s.routing.routed=false}, s=>{delete s.routing.measured_send_db},
    s=>{s.routing.measured_send_db=-18}, s=>{s.routing.measured_send_db=-19.99},
    (_,x)=>{x.fx='unplanned'}, (_,x)=>{x.fx.stages=[]},
    (_,x,r)=>{r.space.wet_only=false}
  ]) assert.equal(trial(edit).excluded.context,1)
})

test('keep shared headroom changes, missing static readings and inconsistent plans out',t=>{
  const {run,candidate}=fixture(t)
  for (const status of ['kept','adjusted']) {
    const a=candidate(1,({before,after})=>{
      after.vocal=after.instrumental=status
      after.fader_balance=before.fader_balance
    })
    assert.equal(run(a).excluded.no_relative_change,1)
  }
  for (const edit of [
    x=>{x.after.fader_balance=null}, x=>{x.before.vocal='adjusted'}, x=>{x.after.vocal='removed'},
    x=>{x.after.vocal='kept'}, x=>{x.after.instrumental='unknown'}, x=>{x.report.plan.vocal_db++},
    x=>{x.after.fader_balance.measured_db=2}
  ]) assert.equal(run(candidate(1,edit)).excluded.ambiguous_balance,1)
})

test('either direction of relative adjustment survives a shared trim without exposing its size',t=>{
  const {run,candidate}=fixture(t)
  const summary=run(candidate(1))
  for (const delta_db of [-0.5,-0.01,0.01,0.5]) {
    const example=candidate(1,({after})=>{
      after.instrumental='adjusted'
      after.fader_balance={planned_db:2,measured_db:2+delta_db,delta_db}
    })
    assert.deepEqual(run(example),summary)
  }
})

test('approval cannot transfer to a different report, source, run or neutral plan',t=>{
  const {run,candidate,root}=fixture(t)
  for (const edit of [
    x=>{x.manifest.vocal.sha256=hash('other')}, x=>{x.before.run='other'},
    x=>{x.after.status='import_stopped'}, x=>{x.report.plan.neutral=true}
  ]) assert.equal(run(candidate(1,edit)).excluded.unverified_evidence,1)
  for (const file of ['manifest','report','retained-before','retained-after']) {
    const a=candidate(1)
    fs.appendFileSync(path.join(root,a.folder,file+'.json'),' ')
    assert.equal(run(a).excluded.unverified_evidence,1)
  }
})

test('CLI fails closed on ambiguous inventories and discloses only counts or a fixed error',t=>{
  const {root,run,holdout,candidate}=fixture(t)
  const a=candidate(1), file=path.join(root,'study.json')
  const cli=()=>spawnSync(process.execPath,[path.join(__dirname,'preference-eligibility.cjs'),root],
    {encoding:'utf8',windowsHide:true,timeout:10000})
  const expected=run(a)
  const original=fs.readFileSync(file,'utf8')
  const ok=cli()
  assert.equal(ok.status,0)
  assert.deepEqual(JSON.parse(ok.stdout),expected)
  assert.equal(fs.readFileSync(file,'utf8'),original)
  for (const input of [
    original.replace('"personal_balance":','"personal_balance":"withdrawn","personal_balance":'),
    original.replace('"reason":','"withdrawn":true,"reason":'),
    JSON.stringify({version:1,records:[a]}),
    JSON.stringify({version:1,records:[{...holdout,song:null},a]}),
    JSON.stringify({version:1,records:[{...holdout,vocal_sha256:null},a]}),
    '{private-note'
  ]) {
    fs.writeFileSync(file,input)
    const bad=cli()
    assert.equal(bad.status,1)
    assert.deepEqual(Object.keys(JSON.parse(bad.stdout)),['error'])
    assert.doesNotMatch(bad.stdout+bad.stderr,/private-|[a-f0-9]{64}|study-|\.cjs/)
  }
})
