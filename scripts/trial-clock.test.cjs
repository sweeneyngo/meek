const test=require('node:test')
const assert=require('node:assert/strict')
const {PassThrough,Readable}=require('node:stream')
const path=require('node:path')
const {template}=require('./paired.cjs')
const {stopwatch,session}=require('./trial-clock.cjs')

// Every timestamp is generated. One command boundary per injected reading.
function clock(run='assisted') {
  let tick=9007199254740993n
  const step=stopwatch(run,()=>tick)
  return (ms,line)=>{
    tick+=BigInt(ms)*1000000n
    return step(line)
  }
}

test('switches exclusive phases while import and CLI independently overlap and repeat',()=>{
  const step=clock()
  for (const [ms,line] of [
    [900,'prep'],[500,'setup'],[100,'cli start'],[200,'import start'],
    [300,'swait'],[400,'cli stop'],[500,'setup'],[600,'import stop'],
    [700,'pause'],[800,'cli start'],[900,'cli stop'],[100,'edit'],
    [200,'ewait'],[300,'break'],[400,'edit'],[500,'export']
  ]) assert.equal(step(ms,line),true)
  assert.deepEqual(step(600,'finish'),{
    seconds:{file_prep:0.5,active_setup:1.9,setup_wait:0.9,active_edit:0.7,
      edit_wait:0.3,interruptions:0.4,export:0.6,import_elapsed:1.8,cli_elapsed:1.8},
    repair_elapsed:[null,null,null]
  })
  assert.throws(()=>step(0,'finish'),/Closed/)
})

test('manual marks use only cumulative active edit seconds and preserve missing positions',()=>{
  const step=clock('manual')
  assert.equal(step(0,'cli start'),false)
  assert.equal(step(0,'edit'),true)
  assert.equal(step(250,'mark 2'),true)
  for (const line of ['mark 1','mark 2','mark 4','mark','mark 3 extra']) assert.equal(step(0,line),false)
  step(250,'ewait')
  assert.equal(step(1000,'mark 3'),false)
  step(1000,'break')
  step(1000,'pause')
  step(500,'edit')
  assert.equal(step(750,'mark 3'),true)
  const out=step(250,'finish')
  assert.deepEqual(out.repair_elapsed,[null,0.25,1.25])
  assert.deepEqual(out.seconds,{...template('manual').seconds,active_edit:1.5,edit_wait:2,interruptions:1})
})

test('untouched, skipped and unfinished readings stay null even after partial timing',()=>{
  const step=clock()
  step(0,'import start')
  step(100,'import stop')
  step(0,'cli start')
  step(0,'setup')
  step(100,'edit')
  step(10,'mark 1')
  step(50,'skip edit')
  assert.equal(step(100,'edit'),false)
  step(0,'skip setup')
  step(0,'skip cli')
  assert.equal(step(100,'cli start'),false)
  step(0,'import start')
  assert.deepEqual(step(250,'finish'),{seconds:template('assisted').seconds,repair_elapsed:[null,null,null]})
})

test('explicit zeros fill only unused clocks and never interrupt another phase',()=>{
  const step=clock()
  step(0,'edit')
  for (const k of ['break','swait','ewait','cli','import']) {
    assert.equal(step(100,'zero '+k),true)
    assert.equal(step(0,'zero '+k),false)
  }
  assert.deepEqual(step(0,'finish'),{seconds:{...template('assisted').seconds,active_edit:0.5,
    setup_wait:0,edit_wait:0,interruptions:0,cli_elapsed:0,import_elapsed:0},repair_elapsed:[null,null,null]})
})

test('zero cannot overwrite running, timed, skipped or unsupported clocks',()=>{
  const step=clock('manual')
  step(0,'setup')
  step(0,'import start')
  step(0,'skip break')
  for (const line of ['zero setup','zero import','zero break','zero cli','zero','zero pause',
    'zero mark','zero constructor','zero edit extra']) assert.equal(step(100,line),false)
  step(0,'pause')
  step(100,'import stop')
  assert.equal(step(0,'zero setup'),false)
  assert.equal(step(0,'zero import'),false)
  assert.deepEqual(step(0,'finish').seconds,{...template('manual').seconds,active_setup:0.9,import_elapsed:1})
})

test('bad commands cannot reset, overlap or stop a running clock',()=>{
  const step=clock('manual')
  step(0,'import start')
  step(0,'edit')
  for (const line of ['import start','import','cli stop','skip cli','setup extra','finish now',
    'constructor','__proto__','skip','skip unknown','mark 0','']) assert.equal(step(100,line),false)
  step(0,'import stop')
  assert.equal(step(100,'import stop'),false)
  const out=step(100,'finish')
  assert.equal(out.seconds.import_elapsed,1.2)
  assert.equal(out.seconds.active_edit,1.4)
})

test('clock regressions invalidate the run and submillisecond intervals survive',()=>{
  const step=clock()
  step(0,'prep')
  assert.throws(()=>step(-1,'pause'),/Invalid clock/)
  assert.throws(()=>step(2,'finish'),/Closed/)
  const ticks=[1n,2n,3n]
  const tiny=stopwatch('manual',()=>ticks.shift())
  tiny('edit')
  tiny('mark 1')
  const out=tiny('finish')
  assert.equal(out.repair_elapsed[0],1e-9)
  assert.equal(out.seconds.active_edit,2e-9)
})

test('warn before timing and on pause without changing marks or counting paused time',async()=>{
  for (const run of ['manual','assisted']) {
    const notices=[]
    let tick=0n
    const input=Readable.from(['edit\nmark 1\npause\nbreak\nedit\nfinish\n'])
    const out=await session([run],input,()=>tick+=1000000000n,s=>notices.push(s))
    const startup=notices.slice(0,notices.indexOf('Timing active_edit')).join('\n')
    assert.match(startup,/break to time an interruption.*pause to suspend only the current phase/)
    assert.match(startup,/Times and marks stay in memory until finish.*Quitting early loses both/)
    assert.match(notices[notices.indexOf('Repair 1 marked')+1],/Phase paused.*open until finish/)
    assert.deepEqual(out,{seconds:{...template(run).seconds,active_edit:3,interruptions:1},repair_elapsed:[1,null,null]})
  }
})

test('one explicit finish emits only anonymous timings and EOF yields no result',async()=>{
  const notices=[]
  function simulate(args,text) {
    let tick=0n
    return session(args,Readable.from([text]),()=>tick+=1000000000n,s=>notices.push(s))
  }
  const out=await simulate(['manual'],'edit\r\nprivate-song\r\nmark 1\r\nfinish\r\nexport\r\n')
  assert.deepEqual(out,{seconds:{...template('manual').seconds,active_edit:3},repair_elapsed:[2,null,null]})
  assert.deepEqual(notices.slice(-3),['Timing active_edit','Invalid command. Clocks continue unchanged.','Repair 1 marked'])
  assert.doesNotMatch(JSON.stringify([notices,out]),/private-|recording|ready_for|manual_saved|still_needs/)
  for (const text of ['','setup\n','edit\npause\n','import start\nfinish extra\n'])
    await assert.rejects(simulate(['assisted'],text),/Unfinished/)
  for (const args of [[],['private-song'],['manual','extra']])
    await assert.rejects(simulate(args,'finish\n'),/Choose manual or assisted/)
})

test('finish releases an open input stream without waiting for EOF',async t=>{
  const input=new PassThrough()
  t.after(()=>input.destroy())
  const ticks=[100n,500000100n]
  const result=session(['manual'],input,()=>ticks.shift(),()=>{})
  input.write('edit\nfinish\n')
  assert.equal((await result).seconds.active_edit,0.5)
  assert(input.isPaused())
})

// No process or media access. The injected callback stands in for execFile.
const prepare=['assisted','--prepare','./meek.exe','--vocal','private voice & 1.wav',
  '--inst','private-bed.wav','--out','private-output','--responsive','--space','--bpm','120']
const saved=JSON.stringify({ok:true,run:'private-run',entry:'Open Meek.lua',plan:{neutral:false}})
const turn=()=>new Promise(resolve=>setImmediate(resolve))

test('one outer prepare clock leaves the mixer in control of phases, marks and import',async t=>{
  const input=new PassThrough(),notices=[]
  t.after(()=>input.destroy())
  let tick=0n,complete
  const result=session(prepare,input,()=>tick,s=>notices.push(s),(exe,argv,options,done)=>{
    assert.equal(exe,path.resolve('./meek.exe'))
    assert.deepEqual(argv,['prepare','--json','--vocal',path.resolve(prepare[4]),'--inst',path.resolve(prepare[6]),
      '--out',path.resolve(prepare[8]),'--responsive','--space','--bpm','120'])
    assert.equal(options.shell,false)
    complete=done
  })
  const enter=async (at,cmd)=>{ tick=at; input.write(cmd+'\n'); await turn() }
  await enter(1n,'setup')
  await enter(3n,'run')
  await enter(4n,'cli stop')
  await enter(6n,'swait')
  await enter(7n,'import start')
  await enter(9n,'edit')
  await enter(10n,'mark 1')
  tick=12n
  complete(null,saved)
  await enter(13n,'import stop')
  await enter(14n,'pause')
  await enter(16n,'finish')
  const out=await result
  assert.deepEqual(out.seconds,{...template('assisted').seconds,cli_elapsed:9e-9,import_elapsed:6e-9,
    active_setup:5e-9,setup_wait:3e-9,active_edit:5e-9})
  assert.deepEqual(out.repair_elapsed,[1e-9,null,null])
  assert.doesNotMatch(JSON.stringify([notices,out]),/private/)
})

test('automatic preparation by itself supplies only the CLI reading',async()=>{
  let tick=0n
  const result=await session(prepare.slice(0,9),Readable.from(['run\nfinish\n']),()=>++tick,()=>{},
    (exe,argv,options,done)=>done(null,saved))
  assert.deepEqual(result.seconds,{...template('assisted').seconds,cli_elapsed:1e-9})
  const notices=[]
  let late
  await assert.rejects(session(prepare,Readable.from(['run\n']),()=>++tick,s=>notices.push(s),
    (exe,argv,options,done)=>{late=done}),/Unfinished/)
  late(null,saved)
  assert.doesNotMatch(notices.join('\n'),/CLI time recorded|private/)
})

test('prepare never accepts a partial, failed, skipped or repeated attempt as CLI time',async()=>{
  for (const [commands,mode] of [
    ['zero cli\ncli start\ncli stop','none'],['run private-extra','none'],
    ['skip cli\nrun','none'],['run','throw'],['run','failure'],['run','truncated'],
    ['run','inspection'],['run','neutral'],['run','missingEntry'],['run','late'],['run\nrun','late'],
    ['run\nrun','success'],['run\nskip cli','success'],['run\nzero cli','failure']
  ]) {
    const notices=[]
    let tick=0n,calls=0,late
    const launch=(exe,argv,options,done)=>{
      calls++
      if (mode==='throw') throw Error('private-path')
      if (mode==='late') { late=done; return }
      if (mode==='failure') done(Error('private-path'),saved)
      else if (mode==='truncated') done(null,'{"ok":')
      else if (mode==='inspection') done(null,'{"ok":true,"status":"planned","plan":{"neutral":false}}')
      else if (mode==='neutral') done(null,saved.replace('false','true'))
      else if (mode==='missingEntry') done(null,saved.replace('Open Meek.lua',''))
      else done(null,saved)
    }
    const result=await session(prepare,Readable.from([commands+'\nfinish\n']),()=>++tick,s=>notices.push(s),launch)
    late?.(null,saved)
    assert.equal(calls,mode==='none'?0:1)
    assert.deepEqual(result.seconds,template('assisted').seconds)
    assert.doesNotMatch(JSON.stringify([notices,result]),/private/)
  }
})

test('automatic launch requires assisted mode, a local meek executable and unambiguous prepare options',async()=>{
  let calls=0
  const altered=exe=>[...prepare.slice(0,2),exe,...prepare.slice(3)]
  for (const args of [
    ['manual',...prepare.slice(1)],altered('other.exe'),altered('meek.cmd'),altered('//remote/meek.exe'),
    altered('meek.exe && other'),prepare.slice(0,7),[...prepare,'--out','private-extra'],
    [...prepare,'--inspect'],[...prepare,'--neutral'],[...prepare,'--help'],[...prepare,'--private'],
    [...prepare.slice(0,-1),'121;other'],[...prepare.slice(0,9),'--light','--bpm','120'],[...prepare,'--light']
  ]) {
    await assert.rejects(session(args,Readable.from(['run\nfinish\n']),()=>0n,()=>{},()=>calls++),
      /Choose manual or assisted|Check assisted prepare options/)
  }
  assert.equal(calls,0)
})
