const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createHash,randomUUID} = require('node:crypto')
const {spawnSync} = require('node:child_process')
const paired = require('./paired.cjs')
const {main} = require('./retained-study.cjs')

// Synthetic only. Exercise reserved-recording checks without media or host access.
function fixture(t,id,vocal='voice-'+id,backing='shared backing') {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-study-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const log=path.join(root,'log'), bundle=path.join(root,'bundle')
  paired.main(['init',log])
  fs.mkdirSync(bundle)
  const save=(dir,file,data)=>fs.writeFileSync(path.join(dir,file),JSON.stringify(data))
  const recording='private-song-'+id, run='private-run-'+id
  function sheet(kind) {
    const s=paired.template(kind)
    Object.assign(s,{recording,mixer:'private-mixer',host_version:'private-host',material:'reserved',
      prior_aa_exposure:false,ready_for_creative_mixing:true,still_needs_work:false,
      repairs:0,reversed_edits:0,private_notes:'private-note',
      frames_48000:{verse:[0,48000],chorus:[48000,96000],protected:[96000,144000]}})
    for (const key of Object.keys(s.seconds)) s.seconds[key]=0
    if (kind==='assisted') s.manual_saved_first=s.same_inputs_and_monitoring=s.first_mix_preserved=true
    return s
  }
  const manual=sheet('manual'), assisted=sheet('assisted')
  const digest=value=>createHash('sha256').update(value).digest('hex')
  const manifest={schema:1,run,vocal:{sha256:digest(vocal)},instrumental:{sha256:digest(backing)}}
  const report={ok:true,run,plan:{neutral:false,rides:[{start:5000},{start:19000}]},
    foundation:{entry:'Open Foundation.lua',stages:[{role:'low_mid'},{role:'leveling'}]}}
  const before={run,vocal:'kept',instrumental:'kept',rides:report.plan.rides.map(({start})=>({start,status:'kept'})),
    fx:{variant:'Foundation',stages:report.foundation.stages.map(({role})=>({role,status:'confirmed'}))},
    edit_context:{vocal_pre_fx:'matched',instrumental_pre_fx:'matched',
      vocal_post_fx:'matched',instrumental_post_fx:'matched',vocal_return_fx:'matched',
      instrumental_fx:'matched',vocal_media:{status:'matched'},instrumental_media:{status:'matched'}}}
  const after=structuredClone(before)
  before.capture={id:randomUUID(),unix_s:1700000000}
  after.capture={id:randomUUID(),unix_s:1700000010}
  function write() {
    manifest.report_sha256=digest(JSON.stringify(report))
    save(bundle,'manifest.json',manifest)
    save(bundle,'report.json',report)
    save(log,'manual.json',manual)
    save(log,'assisted.json',assisted)
    save(log,'retained-before.json',before)
    save(log,'retained-after.json',after)
    return [log,bundle]
  }
  return {log,bundle,manual,assisted,manifest,report,before,after,write}
}

test('count departures only from verified starts and count a recording once across rides',t=>{
  const a=fixture(t,1), b=fixture(t,2)
  a.after.vocal='removed'
  a.after.instrumental='adjusted'
  a.after.rides[0].status='removed'
  a.after.rides[1].status='bypassed'
  a.after.fx.stages[0].status='bypassed'
  a.after.fx.stages[1].status='unavailable'
  a.after.edit_context.vocal_pre_fx=a.after.edit_context.vocal_return_fx='changed'
  a.after.edit_context.vocal_media={status:'changed',changes:{take_gain:0.7}}
  b.before.vocal='adjusted'
  b.before.instrumental='unknown'
  b.before.rides[0].status='unknown'
  b.after.rides[1].status='adjusted'
  b.after.edit_context.vocal_pre_fx='changed'
  b.after.fx='unplanned'
  b.before.fx='unplanned'
  const result=main([...a.write(),...b.write()])
  assert.equal(result.eligible,2)
  assert.equal(result.coverage.compared,2)
  const c=result.controls
  assert.equal(c.vocal.removed,1)
  assert.equal(c.vocal.baseline_mismatch,1)
  assert.equal(c.vocal.kept,0)
  assert.equal(c.instrumental.unknown,1)
  assert.equal(c.instrumental.adjusted,1)
  assert.deepEqual(c.rides,{planned:4,kept:0,adjusted:1,removed:1,bypassed:1,unknown:1,
    baseline_mismatch:0,recordings_planned:2,recordings_changed:2,source_groups_planned:1,source_groups_changed:1})
  assert.equal(c.low_mid.planned,1)
  assert.equal(c.low_mid.bypassed,1)
  assert.equal(c.leveling.unknown,1)
  assert.equal(c.room.planned,0)
  assert.equal(result.context.vocal_media.changed,1)
  assert.equal(result.context.vocal_media.matched,1)
  assert.deepEqual(result.repeated_changes,['rides'])
  assert.doesNotMatch(JSON.stringify(result),/private-|sha256|take_gain/)
  assert.deepEqual(main([...b.write(),...a.write()]),result)
})

test('a confirmed leveler needs consistent host Wet when supplied at either endpoint',t=>{
  const a=fixture(t,1), read=()=>main(a.write())
  const legacy=read()
  assert.equal(legacy.controls.leveling.kept,1)
  const start=a.before.fx.stages[1], end=a.after.fx.stages[1]
  const full={planned:100,measured:100}
  start.host_wet_percent=end.host_wet_percent=full
  assert.deepEqual(read(),legacy)
  for (const stage of [start,end]) {
    for (const wet of [null,{planned:100},{planned:100,measured:null},{planned:100,measured:0},
      {planned:100,measured:75},{planned:0,measured:100},{planned:100,measured:'private-reading'}]) {
      stage.host_wet_percent=wet
      const result=read()
      assert.deepEqual(result.controls.leveling,{...legacy.controls.leveling,kept:0,unknown:1})
      assert.deepEqual(result.context.vocal_return_fx,{matched:0,unknown:1,changed:0,baseline_mismatch:0})
      assert.equal(result.controls.low_mid.kept,1)
      assert.equal(result.coverage.compared,1)
      assert.doesNotMatch(JSON.stringify(result),/host_wet_percent|private-reading/)
    }
    stage.host_wet_percent=full
  }
  end.status='adjusted'
  a.after.edit_context.vocal_return_fx='changed'
  for (const measured of [0,100]) {
    end.host_wet_percent={planned:100,measured}
    const result=read()
    assert.equal(result.controls.leveling.adjusted,1)
    assert.equal(result.controls.leveling.source_groups_changed,1)
    assert.equal(result.context.vocal_return_fx.changed,1)
  }
})

test('an unavailable reason cannot establish a kept stage or a recurring edit',t=>{
  const a=fixture(t,1,'A','X'), b=fixture(t,2,'B','Y')
  const read=()=>main([...a.write(),...b.write()])
  for (const x of [a,b]) {
    x.after.fx.stages[1].status='adjusted'
    x.after.edit_context.vocal_return_fx='changed'
  }
  const adjusted=read()
  assert.deepEqual(adjusted.repeated_changes,['leveling'])
  assert.equal(adjusted.controls.leveling.source_groups_changed,2)
  for (const x of [a,b]) x.after.fx.stages[1].unavailable_reason='empty_vocal_chain'
  const result=read()
  assert.deepEqual(result.repeated_changes,[])
  assert.deepEqual(result.controls.leveling,{...adjusted.controls.leveling,adjusted:0,unknown:2,
    recordings_changed:0,source_groups_changed:0})
  assert.equal(result.controls.low_mid.kept,2)
  assert.equal(result.context.vocal_return_fx.changed,2)
  for (const status of ['bypassed','unavailable']) {
    a.after.fx.stages[1].status=status
    assert.deepEqual(read(),result)
  }
  a.after.fx.stages[1].status='removed'
  assert.throws(read,/Check retained status for leveling/)

  for (const endpoint of ['before','after']) {
    const x=fixture(t,3)
    x[endpoint].fx.stages[0].unavailable_reason='offline'
    const r=main(x.write())
    assert.equal(r.controls.low_mid.unknown,1)
    assert.equal(r.controls.low_mid.kept,0)
    assert.equal(r.context.vocal_return_fx.unknown,1)
    assert.doesNotMatch(JSON.stringify(r),/unavailable_reason|offline/)
  }
})

test('keep recording recurrence and count source groups separately for each planned control',t=>{
  const a=fixture(t,1,'A','X'), b=fixture(t,2,'B','Y'), c=fixture(t,3,'C','Z')
  a.after.vocal=b.after.vocal='adjusted'
  a.after.fx.stages[0].status='bypassed'
  b.before.fx.stages[0].status='adjusted'
  c.before.fx=c.after.fx='unplanned'
  const read=()=>main([a,b,c].flatMap(x=>x.write()))
  const disjoint=read()
  assert.equal(disjoint.controls.vocal.source_groups_planned,3)
  assert.equal(disjoint.controls.vocal.source_groups_changed,2)
  assert.equal(disjoint.controls.low_mid.source_groups_planned,2)
  assert.equal(disjoint.controls.low_mid.source_groups_changed,1)
  for (const [role,source] of [['vocal','vocal'],['instrumental','instrumental'],['instrumental','vocal']]) {
    const original=b.manifest[role]
    b.manifest[role]=a.manifest[source]
    const linked=read()
    b.manifest[role]=original
    const v=linked.controls.vocal
    assert.equal(v.recordings_planned,3)
    assert.equal(v.recordings_changed,2)
    assert.equal(v.source_groups_planned,2)
    assert.equal(v.source_groups_changed,1)
    assert.equal(linked.controls.low_mid.source_groups_planned,1)
    assert.equal(linked.controls.low_mid.source_groups_changed,1)
    assert.deepEqual(linked.repeated_changes,['vocal'])
    assert.deepEqual(linked.coverage,disjoint.coverage)
    assert.doesNotMatch(JSON.stringify(linked),/private-|[a-f0-9]{64}/i)
  }
})

test('an unchanged, stopped or missing bridge links both inputs regardless of log order',t=>{
  const a=fixture(t,1,'A','X'), b=fixture(t,2,'B','Y'), bridge=fixture(t,3,'A','Y')
  a.after.vocal=b.after.vocal='adjusted'
  a.before.fx=a.after.fx=b.before.fx=b.after.fx='unplanned'
  for (const state of ['unchanged','missing','import_stopped','excluded']) {
    if (state==='import_stopped') bridge.after.status='import_stopped'
    else delete bridge.after.status
    bridge.manual.material=bridge.assisted.material=state==='excluded'?'generated':'reserved'
    const rows=[a,b,bridge].map(x=>x.write())
    if (state==='missing') fs.unlinkSync(path.join(bridge.log,'retained-before.json'))
    const result=main(rows.flat())
    assert.deepEqual(main(rows.reverse().flat()),result)
    const {controls,coverage}=result
    assert.equal(coverage.compared,state==='unchanged'?3:2)
    if (state==='missing' || state==='import_stopped') assert.equal(coverage[state],1)
    assert.equal(controls.vocal.recordings_changed,2)
    assert.equal(controls.vocal.source_groups_planned,state==='excluded'?2:1)
    assert.equal(controls.vocal.source_groups_changed,state==='excluded'?2:1)
    assert.equal(controls.low_mid.source_groups_planned,state==='unchanged'?1:0)
    assert.equal(controls.low_mid.source_groups_changed,0)
  }
})

test('count only planned returns, preserve ties and keep missing context separate from matches',t=>{
  const args=[1,2,3].flatMap(i=>{
    const x=fixture(t,i)
    x.report.space={entry:'Open Space.lua',returns:[{effect:'ReaVerbate'}]}
    if (i!==1) x.report.space.returns.push({effect:'ReaDelay'})
    for (const r of [x.before,x.after]) {
      r.fx.variant='Space'
      r.fx.stages.push({role:'room',status:'confirmed'})
      if (i!==1) r.fx.stages.push({role:'echo',status:'confirmed'})
    }
    x.after.fx.stages[2].status='bypassed'
    if (i!==1) {
      x.after.fx.stages[3].status='adjusted'
      x.after.vocal='adjusted'
    }
    x.after.edit_context.vocal_return_fx='changed'
    if (i===1) x.before.edit_context.vocal_return_fx='changed'
    if (i===2) delete x.before.edit_context.instrumental_media
    if (i===3) x.after.edit_context.instrumental_media.status='unknown'
    return x.write()
  })
  const {controls,context,repeated_changes}=main(args)
  assert.deepEqual(repeated_changes,['room','vocal','echo'])
  assert.equal(controls.room.bypassed,3)
  assert.equal(controls.echo.adjusted,2)
  assert.equal(controls.echo.recordings_planned,2)
  assert.equal(controls.echo.unknown,0)
  assert.equal(controls.low_mid.kept,3)
  assert.equal(context.vocal_return_fx.baseline_mismatch,1)
  assert.equal(context.vocal_return_fx.changed,2)
  assert.equal(context.instrumental_media.unknown,2)
  for (const row of Object.values(controls)) {
    const {planned,recordings_changed,recordings_planned,source_groups_changed,source_groups_planned,...outcomes}=row
    assert.equal(Object.values(outcomes).reduce((a,b)=>a+b,0),planned)
    assert(recordings_changed<=recordings_planned && recordings_planned<=3)
    assert(source_groups_changed<=recordings_changed && source_groups_planned<=recordings_planned)
    assert(source_groups_changed<=source_groups_planned && source_groups_planned<=1)
  }
})

function matchedPlacement() {
  const track=()=>({position:'matched',length:'matched',offset:'matched',playrate:'matched',source_path:'matched'})
  return {vocal:track(),instrumental:track()}
}

function checkCoverage({coverage,eligible,context,fader_balance}) {
  const total=row=>Object.values(row).reduce((a,b)=>a+b,0)
  assert.equal(total(coverage),eligible)
  assert.equal(total(fader_balance),coverage.compared)
  for (const [name,row] of Object.entries(context)) assert.equal(total(row),coverage.compared,name)
}

function balanceFixture(t,id,start=0,end=0) {
  const x=fixture(t,id)
  Object.assign(x.report.plan,{vocal_db:1.15,instrumental_db:-1})
  const reading=delta_db=>({planned_db:2.15,measured_db:Number((2.15+delta_db).toFixed(3)),delta_db})
  x.before.fader_balance=reading(start)
  x.after.fader_balance=reading(end)
  return x
}

// Only the trusted CLI is mocked. Supply two explicit files outside the
// worksheet folder, with spaces and shell metacharacters in their names.
function snapshotFixture(t) {
  const x=balanceFixture(t,1)
  x.write()
  const files=['private before & 1.json','--private after (2).json'].map(f=>path.join(x.bundle,f))
  const reports=[x.before,x.after]
  const shots=reports.map(r=>({schema:1,run:r.run,capture:{...r.capture},variant:r.fx.variant}))
  const write=()=>shots.forEach((s,i)=>fs.writeFileSync(files[i],JSON.stringify(s)))
  write()
  const args=['--snapshots','--meek',process.execPath,x.bundle,...files]
  t.mock.method(paired,'main',()=>assert.fail('Unexpected worksheet access'))
  const cli=t.mock.method(require('node:child_process'),'spawnSync',(_tool,argv)=>({
    status:0,stdout:JSON.stringify(reports[files.indexOf(argv[4])]),stderr:'private-diagnostic'
  }))
  return {...x,files,shots,args,writeBundle:x.write,write,cli}
}

test('two explicit snapshots give anonymous counts without a worksheet or a decision',t=>{
  const x=snapshotFixture(t), initial=fs.readdirSync(x.bundle)
  const unchanged=main(x.args)
  assert.deepEqual(Object.keys(unchanged),['controls','context','fader_balance'])
  assert.equal(unchanged.controls.leveling.matched,1)
  assert.equal(unchanged.fader_balance.unchanged,1)
  assert.equal(x.cli.mock.callCount(),2)
  x.cli.mock.calls.forEach(({arguments:[tool,argv,options]},i)=>{
    assert.equal(tool,process.execPath)
    assert.deepEqual(argv,['retained','--bundle',x.bundle,'--snapshot',x.files[i]])
    assert.equal(options.shell,false)
    assert.deepEqual(options.stdio,['ignore','pipe','pipe'])
  })
  x.after.vocal=x.after.instrumental='adjusted'
  x.after.rides[0].status='removed'
  x.after.fx.stages[1].status='unavailable'
  x.after.edit_context.vocal_return_fx='changed'
  x.after.private_notes='private-never-print'
  const r=main(x.args)
  assert.equal(r.fader_balance.shared_trim,1)
  assert.deepEqual(r.controls.rides,{planned:2,matched:1,adjusted:0,removed:1,bypassed:0,unknown:0,baseline_mismatch:0})
  assert.equal(r.controls.leveling.unknown,1)
  assert.equal(r.context.vocal_return_fx.changed,1)
  assert.equal(r.context.vocal_item_timing.unknown,1)
  assert.doesNotMatch(JSON.stringify(r),/private|unix_s|capture|sha256|kept|eligible|recordings_|seconds|revers|listening|approval/)
  x.before.fx=x.after.fx='unplanned'
  x.shots.forEach(s=>{s.variant='Meek'})
  x.write()
  x.after.fader_balance={planned_db:2.15,measured_db:2.65,delta_db:0.5}
  const moved=main(x.args)
  assert.equal(moved.controls.leveling.planned,0)
  assert.equal(moved.fader_balance.vocal_higher,1)
  assert.deepEqual(fs.readdirSync(x.bundle),initial)
})

test('snapshot text keeps changed media and extra points visible beside matching faders and rides',t=>{
  const x=snapshotFixture(t)
  x.before.item_placement=matchedPlacement()
  x.after.item_placement=matchedPlacement()
  x.after.edit_context.vocal_pre_fx='changed'
  x.after.edit_context.vocal_media={status:'changed',changes:{take_gain:0}}
  x.after.edit_context.instrumental_media={status:'changed',changes:{item_muted:true}}
  x.after.private_notes='private-never-print'
  const counts=main(x.args)
  const text=main([...x.args,'--text'])
  assert.equal(text,[
    'Faders | vocal matched, backing matched',
    'Fader difference | within tolerance of the first reading',
    'Pre-FX rides | 2 matched',
    'Planned effects | low-mid EQ matched, leveling matched',
    'Changed | vocal pre-FX envelope, vocal media or pan, backing media or pan',
    'Listen with both tracks. Fader positions alone cannot confirm the mix balance.'
  ].join('\n'))
  assert.deepEqual(main(x.args),counts)
  assert.equal(counts.fader_balance.unchanged,1)
  assert.equal(counts.controls.rides.matched,2)
  assert.equal(x.cli.mock.callCount(),6)
})

test('a post-FX Volume edit is separate from static faders, mute and pre-FX rides',t=>{
  const x=snapshotFixture(t)
  x.after.vocal='unknown'
  x.after.fader_balance=null
  x.after.edit_context.vocal_post_fx='changed'
  const text=()=>main([...x.args,'--text'])
  assert.match(text(),/Changed \| vocal post-FX Volume envelope/)
  const {context,controls,fader_balance}=main(x.args)
  assert.equal(context.vocal_post_fx.changed,1)
  assert.equal(context.instrumental_post_fx.matched,1)
  assert.equal(context.vocal_pre_fx.matched,1)
  assert.equal(controls.vocal.unknown,1)
  assert.equal(fader_balance.unknown,1)
  x.after.edit_context.vocal_post_fx='matched'
  assert.doesNotMatch(text(),/Changed \| vocal post-FX/)
  delete x.before.edit_context.vocal_post_fx
  x.after.edit_context.instrumental_post_fx='unknown'
  assert.match(text(),/Unknown \| vocal post-FX Volume envelope, backing post-FX Volume envelope/)
  x.before.edit_context.vocal_post_fx='changed'
  assert.match(text(),/Different from plan at start \| vocal post-FX Volume envelope/)
})

test('snapshot text separates first readings, unknowns and departures without exposing raw observations',t=>{
  const x=snapshotFixture(t)
  x.before.item_placement=matchedPlacement()
  x.after.item_placement=matchedPlacement()
  x.before.item_placement.instrumental.source_path='changed'
  x.before.edit_context.instrumental_fx='changed'
  x.after.item_placement.vocal.offset='changed'
  x.after.item_placement.vocal.source_path='unknown'
  x.after.edit_context.vocal_media=null
  x.after.vocal='unknown'
  x.after.fader_balance=null
  x.before.rides[0].status='adjusted'
  x.after.rides[1].status='bypassed'
  x.after.fx.stages[0].status='bypassed'
  x.after.fx.stages[1].status='unavailable'
  x.after.edit_context.vocal_return_fx='unknown'
  const args=['--snapshots','--text',...x.args.slice(1)]
  const text=main(args)
  assert.match(text,/Faders \| vocal unknown, backing matched\nFader difference \| unknown/)
  assert.match(text,/Pre-FX rides \| 1 bypassed, 1 different from plan at start/)
  assert.match(text,/Planned effects \| low-mid EQ bypassed, leveling unknown/)
  assert.match(text,/Changed \| vocal item placement or rate\n/)
  assert.match(text,/Unknown \| vocal or return effects, vocal media or pan, vocal source location\n/)
  assert.match(text,/Different from plan at start \| backing effects, backing source location\n/)
  assert.doesNotMatch(text,/private|unix|capture|sha256|5000|19000|\.json|[a-f\d]{8}-|unchanged|score|seconds/i)
  assert.throws(()=>main([...args,'--text']),/once/)
  x.shots[1].capture=x.shots[0].capture
  x.write()
  assert.throws(()=>main(args),/distinct captures/)
  assert.equal(x.cli.mock.callCount(),2)
})

test('snapshot text describes relative fader movement and shared trim without inferring loudness',t=>{
  const x=snapshotFixture(t)
  x.before.fx=x.after.fx='unplanned'
  x.shots.forEach(s=>{s.variant='Meek'})
  x.write()
  const text=()=>main([...x.args,'--text'])
  x.after.vocal=x.after.instrumental='adjusted'
  const trim=text()
  assert.match(trim,/same trim on both faders within tolerance/)
  assert.doesNotMatch(trim,/dB/)
  x.after.instrumental='kept'
  x.after.fader_balance={planned_db:2.15,measured_db:2.65,delta_db:0.5}
  assert.match(text(),/vocal higher relative to backing\nVocal minus backing \| \+2\.150 dB to \+2\.650 dB/)
  x.after.vocal='removed'
  x.after.fader_balance={planned_db:2.15,measured_db:1,delta_db:-1.15}
  const reset=text()
  assert.match(reset,/vocal at unity, backing matched\nFader difference \| vocal lower relative to backing/)
  assert.match(reset,/Vocal minus backing \| \+2\.150 dB to \+1\.000 dB/)
  assert.doesNotMatch(reset,/louder|quieter|Planned effects|private/)
})

test('snapshot text uses verified relative readings only and does not recover individual levels',t=>{
  const x=snapshotFixture(t)
  x.shots[0].vocal={static_fader:true,db:1.154}
  x.shots[1].vocal={static_fader:true,db:-1.75}
  x.write()
  x.before.fader_balance={planned_db:2.15,measured_db:2.154,delta_db:0.004}
  x.after.vocal='adjusted'
  x.after.fader_balance={planned_db:2.15,measured_db:-0.75,delta_db:-2.9}
  const text=()=>main([...x.args,'--text'])
  const result=text()
  assert.match(result,/Vocal minus backing \| \+2\.154 dB to -0\.750 dB/)
  assert.doesNotMatch(result,/1\.154|1\.750|private|capture|\.json|unix_s/)
  assert.equal(x.cli.mock.callCount(),2)
  x.after.instrumental='unknown'
  assert.doesNotMatch(text(),/dB/)
  x.after.instrumental='kept'
  x.after.fader_balance.measured_db='private-reading'
  assert.doesNotMatch(text(),/dB|private/)
})

function spaceSnapshots(t) {
  const x=snapshotFixture(t)
  const returns=[{effect:'ReaVerbate',send_db:-21},{effect:'ReaDelay',send_db:-30}]
  x.report.space={entry:'Open Space.lua',mode:'post_fader',wet_only:true,returns}
  x.writeBundle()
  x.shots.forEach(s=>{s.variant='Space'})
  x.write()
  for (const r of [x.before,x.after]) {
    r.fx.variant='Space'
    returns.forEach(({effect,send_db},i)=>r.fx.stages.push({
      role:i?'echo':'room',track:i?'Vocal Echo':'Vocal Room',slot:0,effect,status:'confirmed',
      controls:[{label:'private-control',planned:37,measured:37}],
      routing:{routed:true,planned_send_db:send_db,measured_send_db:send_db}
    }))
  }
  return x
}

test('snapshot text prints actual Room and Echo sends without changing JSON or disclosing extra data',t=>{
  const x=spaceSnapshots(t)
  x.before.fx.stages[2].routing.measured_send_db=-21.006
  const [room,echo]=x.after.fx.stages.slice(2)
  room.status=echo.status='adjusted'
  room.routing.measured_send_db=-24.5
  echo.routing.measured_send_db=-29.99
  const counts=main(x.args)
  const result=main([...x.args,'--text'])
  assert.match(result,/Room send \| -21\.006 dB to -24\.500 dB\nEcho send \| -30\.000 dB to -29\.990 dB/)
  assert.doesNotMatch(result,/private|ReaDelay|ReaVerbate|capture|\.json|unix_s|37/)
  assert.equal(counts.controls.room.adjusted,1)
  assert.equal(counts.controls.echo.adjusted,1)
  assert.doesNotMatch(JSON.stringify(counts),/send_db|measured|dB|-21\.006|-24\.5|-29\.99/)
  assert.deepEqual(main(x.args),counts)
  assert.equal(x.cli.mock.callCount(),6)
})

test('snapshot text withholds send values on non-gain edits, ambiguous routing and unverified stages',t=>{
  const x=spaceSnapshots(t)
  const room=x.after.fx.stages[2]
  room.status='adjusted'
  room.controls[0].measured=38
  const text=()=>main([...x.args,'--text'])
  assert.match(text(),/room adjusted/)
  for (const db of [-21,-21.009,null,'private-value']) {
    room.routing.measured_send_db=db
    assert.doesNotMatch(text(),/dB|private/)
  }
  room.routing.measured_send_db=-24
  for (const change of [
    s=>{s.status='bypassed'},s=>{s.status='unavailable'},s=>{s.unavailable_reason='offline'},
    s=>{s.effect='private-replacement'},s=>{s.track='private-track'},s=>{s.slot=1},
    s=>{s.routing.routed=false},s=>{s.routing.planned_send_db=-20},s=>{delete s.routing}
  ]) {
    const stage=structuredClone(room)
    change(stage)
    x.after.fx.stages[2]=stage
    assert.doesNotMatch(text(),/dB|private/)
  }
  x.after.fx.stages[2]=room
  x.before.fx.stages[2].status='adjusted'
  assert.doesNotMatch(text(),/dB/)
  x.before.fx.stages[2].status='confirmed'
  x.before.fx.stages[2].routing.measured_send_db=-21.008
  room.routing.measured_send_db=-21.012
  assert.doesNotMatch(text(),/dB/)
})

test('snapshot mode directs missing or invalid capture metadata to private individual review',t=>{
  const x=snapshotFixture(t), [first,last]=x.shots
  const guidance=/Missing or invalid capture ID or time.*each snapshot separately with meek retained --text/
  for (const [start,end] of [
    [undefined,last.capture],[first.capture,null],[undefined,undefined],
    [{...first.capture,id:'private-invalid'},last.capture],[first.capture,{id:last.capture.id}]
  ]) {
    x.shots[0]={...first,capture:start}
    x.shots[1]={...last,capture:end}
    x.write()
    assert.throws(()=>main(x.args),guidance)
  }
  assert.equal(x.cli.mock.callCount(),0)
  for (const flags of [[],['--text']]) {
    const result=spawnSync(process.execPath,[path.join(__dirname,'retained-study.cjs'),...x.args,...flags],
      {encoding:'utf8',windowsHide:true,timeout:10000})
    assert.equal(result.status,1)
    assert.doesNotMatch(result.stdout+result.stderr,/private|\.json|unix_s|[a-f\d]{8}-|later clock second/i)
    if (flags.length) {
      assert.equal(result.stdout,'')
      assert.match(result.stderr,guidance)
    } else {
      const error=JSON.parse(result.stdout)
      assert.equal(error.ok,false)
      assert.match(error.error,guidance)
    }
  }
})

test('snapshot mode requires two ordered captures from the verified run and variant',t=>{
  const x=snapshotFixture(t), [first,last]=x.shots
  assert.throws(()=>main(x.args.slice(0,-1)),/--snapshots/)
  assert.throws(()=>main([...x.args,x.files[1]]),/--snapshots/)
  for (const patch of [{run:'private-run-other'},{import_stopped:{}},{variant:'Meek'}]) {
    x.shots[1]={...last,...patch}
    x.write()
    assert.throws(()=>main(x.args))
  }
  for (const patch of [{id:first.capture.id},{unix_s:first.capture.unix_s},{unix_s:first.capture.unix_s-1}]) {
    x.shots[1]={...last,capture:{...last.capture,...patch}}
    x.write()
    assert.throws(()=>main(x.args),/distinct captures.*later clock second/)
  }
  assert.equal(x.cli.mock.callCount(),0)
  x.shots[1]=last
  x.write()
  for (const patch of [
    {run:'private-wrong'},{capture:first.capture},{capture:{...last.capture,unix_s:last.capture.unix_s+1}},
    {status:'import_stopped'},{fx:'unavailable'},{fx:'unplanned'},{rides:[]}
  ]) {
    const saved={...x.after}
    Object.assign(x.after,patch)
    assert.throws(()=>main(x.args))
    Object.assign(x.after,saved)
    delete x.after.status
  }
  fs.appendFileSync(path.join(x.bundle,'report.json'),' ')
  assert.throws(()=>main(x.args),/manifest/)
})

test('snapshot mode withholds child output and private paths on failure',t=>{
  const x=snapshotFixture(t)
  for (const response of [
    {status:1,stderr:'private-path'},{status:null,error:Error('private-path')},
    {status:0,stdout:'private-text'},{status:0,stdout:'{"run":"private-one","run":"private-two"}'}
  ]) {
    x.cli.mock.mockImplementation(()=>response)
    assert.throws(()=>main(x.args),e=>!e.message.includes('private'))
  }
  const bad=spawnSync(process.execPath,[path.join(__dirname,'retained-study.cjs'),...x.args.slice(0,-1),'private-missing'],
    {encoding:'utf8',windowsHide:true,timeout:10000})
  assert.equal(bad.status,1)
  assert.equal(JSON.parse(bad.stdout).ok,false)
  assert.doesNotMatch(bad.stdout+bad.stderr,/private|\.json|\.cjs/)
  const text=spawnSync(process.execPath,[path.join(__dirname,'retained-study.cjs'),...x.args.slice(0,-1),'private-missing','--text'],
    {encoding:'utf8',windowsHide:true,timeout:10000})
  assert.equal(text.status,1)
  assert.equal(text.stdout,'')
  assert.match(text.stderr,/Check the local meek executable/)
  assert.doesNotMatch(text.stderr,/private|\.json|\.cjs/)
})

test('two shared trims and two relative moves can have identical fader recurrence',t=>{
  const rows=[1,2].map(id=>balanceFixture(t,id))
  const study=()=>main(rows.flatMap(x=>x.write()))
  for (const x of rows) x.after.vocal=x.after.instrumental='adjusted'
  const trims=study()
  assert.deepEqual(trims.repeated_changes,['vocal','instrumental'])
  assert.equal(trims.controls.vocal.recordings_changed,2)
  assert.equal(trims.controls.instrumental.recordings_changed,2)
  assert.deepEqual(trims.fader_balance,{shared_trim:2,vocal_higher:0,vocal_lower:0,unchanged:0,unknown:0})
  for (const x of rows) x.after.fader_balance={planned_db:2.15,measured_db:2.65,delta_db:0.5}
  const moves=study()
  assert.deepEqual(moves,{...trims,fader_balance:{...trims.fader_balance,shared_trim:0,vocal_higher:2}})
  assert.doesNotMatch(JSON.stringify(moves),/private-|planned_db|measured_db|delta_db|2\.65|sha256/)
})

test('relative changes use both captures, including either exact 0.01 dB boundary',t=>{
  const up=balanceFixture(t,1,0.001,0.011), down=balanceFixture(t,2,-0.001,-0.011)
  const trim=balanceFixture(t,3,0.002,0.011), kept=balanceFixture(t,4,0,-0.009)
  const reset=balanceFixture(t,5,0,-1.15), legacy=fixture(t,6), stopped=balanceFixture(t,7)
  up.after.vocal=down.after.instrumental='adjusted'
  trim.after.vocal=trim.after.instrumental='adjusted'
  reset.after.vocal='removed'
  stopped.after.status='import_stopped'
  const rows=[up,down,trim,kept,reset,legacy,stopped]
  const result=main(rows.flatMap(x=>x.write()))
  checkCoverage(result)
  assert.equal(result.coverage.import_stopped,1)
  assert.deepEqual(result.fader_balance,{shared_trim:1,vocal_higher:1,vocal_lower:2,unchanged:1,unknown:1})
  assert.deepEqual(main(rows.reverse().flatMap(x=>x.write())),result)
})

test('ambiguous or missing balance evidence stays unknown without losing individual readings',t=>{
  for (const edit of [
    x=>{x.before.vocal='adjusted'},x=>{x.before.instrumental='removed'},
    x=>{x.after.instrumental='unknown'},x=>{x.before.fader_balance=null},
    x=>{delete x.after.fader_balance},x=>{delete x.report.plan.instrumental_db},
    x=>{x.after.fader_balance.planned_db=2.151},
    x=>{x.report.plan.vocal_db++},x=>{x.after.fader_balance.delta_db='private-value'},
    x=>{x.after.fader_balance.measured_db=2.15},
    x=>{x.before.fader_balance={planned_db:2.15,measured_db:2.16,delta_db:0.01}},
    x=>{x.after.fader_balance={planned_db:2.15,measured_db:175,delta_db:172.85}},
    x=>{x.after.fader_balance=x.before.fader_balance},x=>{x.after.vocal='kept'}
  ]) {
    const x=balanceFixture(t,1,0,0.5)
    x.after.vocal='adjusted'
    edit(x)
    const result=main(x.write())
    checkCoverage(result)
    assert.equal(result.fader_balance.unknown,1)
    assert.equal(result.controls.vocal.planned,1)
    assert.doesNotMatch(JSON.stringify(result),/private-/)
  }
})

test('a shifted item can leave faders, rides and worksheet clocks unchanged',t=>{
  const x=fixture(t,1)
  x.before.item_placement=matchedPlacement()
  x.after.item_placement=matchedPlacement()
  x.manual.seconds.active_edit=100
  x.assisted.seconds.active_edit=90
  const clean=main(x.write()), clocks=paired.main(['summarize',x.log])
  assert.equal(clean.context.vocal_item_timing.matched,1)
  x.after.item_placement.vocal.position='changed'
  const moved=main(x.write())
  assert.equal(moved.context.vocal_item_timing.changed,1)
  assert.equal(moved.context.vocal_source_path.matched,1)
  assert.equal(moved.controls.vocal.kept,1)
  assert.equal(moved.controls.rides.kept,2)
  assert.deepEqual(moved.controls,clean.controls)
  assert.deepEqual(paired.main(['summarize',x.log]),clocks)
})

test('placement counts each compared recording once per row, including legacy gaps',t=>{
  const all=Array.from({length:7},(_,i)=>fixture(t,i))
  const [clean,moved,replaced,baseline,legacy,reused,stopped]=all
  for (const x of [clean,moved,replaced,baseline,reused,stopped]) {
    x.before.item_placement=matchedPlacement()
    x.after.item_placement=matchedPlacement()
  }
  Object.assign(moved.after.item_placement.vocal,{position:'changed',length:'changed',offset:'unknown'})
  replaced.after.item_placement.instrumental.source_path='changed'
  baseline.before.item_placement.vocal.offset='changed'
  reused.after.capture=reused.before.capture
  stopped.before.status='import_stopped'
  for (const x of [moved,legacy,stopped]) x.after.instrumental='adjusted'
  const result=main(all.flatMap(x=>x.write()))
  checkCoverage(result)
  assert.equal(result.coverage.compared,5)
  assert.equal(result.coverage.import_stopped,1)
  assert.equal(result.coverage.reused_capture,1)
  const row=(matched,changed,unknown,baseline_mismatch)=>({matched,changed,unknown,baseline_mismatch})
  assert.deepEqual(result.context.vocal_item_timing,row(2,1,1,1))
  assert.deepEqual(result.context.vocal_source_path,row(4,0,1,0))
  assert.deepEqual(result.context.instrumental_item_timing,row(4,0,1,0))
  assert.deepEqual(result.context.instrumental_source_path,row(3,1,1,0))
  assert.equal(result.controls.instrumental.recordings_changed,2)
  assert.deepEqual(result.repeated_changes,['instrumental'])
  assert.deepEqual(paired.main(['summarize',...all.map(x=>x.log)]).timing,{included:6,import_stopped:1})
  assert.deepEqual(main(all.reverse().flatMap(x=>x.write())),result)
})

test('placement requires known starts and distinguishes partial readings from mismatches',t=>{
  const x=fixture(t,1)
  for (const role of ['vocal','instrumental']) for (const key of Object.keys(matchedPlacement()[role])) {
    const row=role+(key==='source_path'?'_source_path':'_item_timing')
    x.before.item_placement=matchedPlacement()
    x.after.item_placement=matchedPlacement()
    delete x.after.item_placement[role][key]
    assert.equal(main(x.write()).context[row].unknown,1)
    x.after.item_placement[role][key]='changed'
    assert.equal(main(x.write()).context[row].changed,1)
    x.before.item_placement[role][key]='unknown'
    assert.equal(main(x.write()).context[row].unknown,1)
    x.before.item_placement[role][key]='changed'
    assert.equal(main(x.write()).context[row].baseline_mismatch,1)
  }
  x.after.item_placement.instrumental.source_path='private-path'
  assert.throws(()=>main(x.write()),/^Error: Check retained item placement$/)
})

test('use timing exclusions before reading evidence and retain gaps in coverage',t=>{
  const all=Array.from({length:7},(_,i)=>fixture(t,i))
  const [first,copy,practice,incomplete,missing,stopped,unverified]=all
  copy.assisted.recording=copy.manual.recording=' PRIVATE-SONG-0 '
  practice.assisted.material=practice.manual.material='generated'
  incomplete.manual.seconds.active_edit=null
  stopped.after.status='import_stopped'
  unverified.before.fx='unavailable'
  const args=all.flatMap(x=>x.write())
  for (const x of [first,copy,practice,incomplete]) fs.writeFileSync(path.join(x.log,'retained-before.json'),'{')
  fs.unlinkSync(path.join(missing.log,'retained-after.json'))
  const result=main(args)
  assert.equal(result.eligible,3)
  assert.equal(result.excluded.duplicate,2)
  assert.equal(result.excluded.generated,1)
  assert.equal(result.excluded.incomplete,1)
  assert.deepEqual(result.coverage,{compared:0,missing:1,import_stopped:1,unverified_variant:1,
    unverified_capture:0,reused_capture:0,unordered_capture:0})
  checkCoverage(result)
  assert.equal(result.controls.vocal.planned,0)
  assert.equal(result.controls.vocal.source_groups_planned,0)
  assert.equal(result.controls.vocal.source_groups_changed,0)
  assert.deepEqual(result.repeated_changes,[])
  assert.equal(main([practice.log,practice.bundle]).eligible,0)
})

test('a stopped snapshot in either report slot takes precedence over a missing endpoint in both summaries',t=>{
  const rows=['complete','missing','before','after','reported','practice'].map(id=>fixture(t,id))
  const [,missing,before,after,reported,practice]=rows
  reported.after.status='import_stopped'
  practice.manual.prior_aa_exposure=practice.assisted.prior_aa_exposure=true
  const args=rows.flatMap(x=>x.write())
  const file=(x,slot)=>path.join(x.log,'retained-'+slot+'.json')
  const stopped=(x,slot,patch={})=>fs.writeFileSync(file(x,slot),JSON.stringify({
    schema:1,run:x.manifest.run,capture:x[slot].capture,variant:null,native:null,vocal:null,instrumental:null,
    import_stopped:{reason:'missing_fx',muted_and_bypassed:false},...patch
  }))
  stopped(before,'before')
  stopped(after,'after')
  stopped(practice,'after')
  fs.unlinkSync(file(missing,'before'))
  fs.unlinkSync(file(before,'after'))
  fs.unlinkSync(file(after,'before'))
  const timing=paired.main(['summarize',...rows.map(x=>x.log)])
  const study=main(args)
  for (const key of ['submitted','eligible','excluded']) assert.deepEqual(study[key],timing[key])
  assert.equal(study.excluded.prior_exposure,1)
  assert.deepEqual(timing.timing,{included:2,import_stopped:3})
  assert.equal(study.coverage.import_stopped,timing.timing.import_stopped)
  assert.equal(study.coverage.missing,1)
  assert.equal(study.coverage.compared,1)
  assert.equal(study.controls.vocal.planned,1)
  assert.doesNotMatch(JSON.stringify(study),/private-|missing_fx/)

  stopped(before,'before',{run:'private-wrong-bundle'})
  assert.throws(()=>main(args),/run and status/)
  stopped(before,'before',{status:'unexpected'})
  assert.throws(()=>main(args),/retained reports/)
  stopped(before,'before')
  fs.writeFileSync(file(before,'after'),'{')
  assert.throws(()=>main(args),/retained reports/)
})

test('only distinct ordered captures contribute, even when the measured state is identical',t=>{
  const all=Array.from({length:7},(_,i)=>fixture(t,i))
  const [unchanged,copy,reexport,tied,reversed,legacy,partial]=all
  copy.after.capture=structuredClone(copy.before.capture)
  reexport.after.capture.id=reexport.before.capture.id.toUpperCase()
  tied.after.capture.unix_s=tied.before.capture.unix_s
  reversed.after.capture.unix_s=reversed.before.capture.unix_s-1
  delete legacy.before.capture
  delete legacy.after.capture
  partial.before.capture=null
  for (const x of [reexport,tied,reversed,legacy,partial]) {
    x.after.vocal='adjusted'
    x.after.edit_context.vocal_pre_fx='changed'
  }
  const args=all.flatMap(x=>x.write())
  const result=main(args)
  assert.equal(result.eligible,7)
  assert.deepEqual(result.coverage,{compared:1,missing:0,import_stopped:0,unverified_variant:0,
    unverified_capture:2,reused_capture:2,unordered_capture:2})
  assert.deepEqual(result.controls,main(unchanged.write()).controls)
  assert.equal(result.controls.vocal.kept,1)
  assert.equal(result.context.vocal_pre_fx.matched,1)
  assert.equal(result.context.vocal_pre_fx.changed,0)
  assert.deepEqual(result.repeated_changes,[])
  assert.doesNotMatch(JSON.stringify(result),/unix_s|17000000|16999999|[a-f0-9]{8}-[a-f0-9]{4}-/i)
  assert.deepEqual(main(all.reverse().flatMap(x=>x.write())),result)
})

test('malformed metadata stays unverified, and a capture cannot support multiple recordings',t=>{
  const a=fixture(t,1), b=fixture(t,2)
  const valid=b.after.capture
  for (const patch of [
    {id:'private-sentinel'}, {id:'00000000-0000-0000-0000-000000000000'}, {id:null},
    {unix_s:0}, {unix_s:1.5}, {unix_s:'1700000010'}, {unix_s:Number.MAX_SAFE_INTEGER+1}
  ]) {
    b.after.capture={...valid,...patch}
    const result=main(b.write())
    assert.equal(result.coverage.unverified_capture,1)
    assert.equal(result.controls.vocal.planned,0)
    assert(!JSON.stringify(result).includes('private-'))
  }
  b.after.capture={...valid,id:a.before.capture.id.toUpperCase()}
  assert.throws(()=>main([...a.write(),...b.write()]),/capture across recordings/i)
  assert.throws(()=>main([...b.write(),...a.write()]),/capture across recordings/i)
})

test('reject inconsistent runs, variants, planned controls and reused source pairs',t=>{
  const a=fixture(t,1), b=fixture(t,2)
  for (const edit of [
    x=>{x.after.run='private-other'},
    x=>{x.report.plan.neutral=true},
    x=>{x.after.fx='unplanned'},
    x=>{x.after.fx.variant=x.before.fx.variant='Meek'},
    x=>{x.after.rides[1].start++},
    x=>{x.after.rides.pop()},
    x=>{x.after.fx.stages[0].role='private-role'},
    x=>{x.after.fx.stages[0].status='private-invalid'},
    x=>{x.before.vocal='bypassed'},
    x=>{x.manifest.vocal=a.manifest.vocal}
  ]) {
    const x=fixture(t,3)
    edit(x)
    assert.throws(()=>main([...a.write(),...x.write()]))
  }
  const args=b.write()
  fs.appendFileSync(path.join(b.bundle,'report.json'),' ')
  assert.throws(()=>main(args))
})

test('CLI rejects duplicate fields without disclosing private input or paths',t=>{
  const a=fixture(t,1), args=a.write()
  const run=()=>spawnSync(process.execPath,[path.join(__dirname,'retained-study.cjs'),...args],
    {encoding:'utf8',windowsHide:true,timeout:10000})
  const ok=run()
  assert.equal(ok.status,0)
  assert.equal(JSON.parse(ok.stdout).controls.vocal.kept,1)
  const file=path.join(a.log,'retained-after.json')
  fs.writeFileSync(file,'{"vocal":"private-text",'+JSON.stringify(a.after).slice(1))
  const bad=run()
  assert.equal(bad.status,1)
  assert.equal(JSON.parse(bad.stdout).ok,false)
  assert.doesNotMatch(ok.stdout+bad.stdout+bad.stderr,/private-/)
})
