// One local stopwatch. Optional assisted preparation, no worksheet or host access.
const {createInterface}=require('node:readline')
const {execFile}=require('node:child_process')
const path=require('node:path')
const {parseArgs}=require('node:util')
const {template}=require('./paired.cjs')

const phases={prep:'file_prep',setup:'active_setup',swait:'setup_wait',edit:'active_edit',
  ewait:'edit_wait',break:'interruptions',export:'export'}

function stopwatch(run,now=process.hrtime.bigint,notice=()=>{}) {
  if (!['manual','assisted'].includes(run)) throw Error('Choose manual or assisted')
  const {seconds,first_repairs}=template(run)
  const repair_elapsed=first_repairs.map(()=>null)
  const timers={import:'import_elapsed'}
  if (run==='assisted') timers.cli='cli_elapsed'
  const fields={...phases,...timers}
  const active=new Set(), skipped=new Set(), totals=new Map()
  let phase=null, previous=0n, lastMark=0, finished=false
  const elapsed=k=>Number(totals.get(k)??0n)/1e9

  // Account for the interval once, before changing any clock at this boundary.
  // Invalid commands leave the previous state running.
  return line=>{
    if (finished) throw Error('Closed clock')
    const tick=now()
    if (typeof tick!=='bigint' || tick<previous) {
      finished=true
      throw Error('Invalid clock')
    }
    for (const k of active) totals.set(k,(totals.get(k)??0n)+(tick-previous))
    previous=tick
    const [cmd,arg,extra]=line.trim().split(/\s+/)
    if (extra!==undefined) return false
    if (cmd==='zero' && Object.hasOwn(fields,arg)) {
      if (active.has(arg) || skipped.has(arg) || totals.has(arg)) return false
      totals.set(arg,0n)
      notice('Zero recorded for '+fields[arg])
    } else if (cmd==='skip' && Object.hasOwn(fields,arg)) {
      skipped.add(arg)
      active.delete(arg)
      if (phase===arg) phase=null
      if (arg==='edit') repair_elapsed.fill(null)
    } else if (cmd==='mark' && phase==='edit' && /^[123]$/.test(arg) && Number(arg)>lastMark) {
      lastMark=Number(arg)
      repair_elapsed[lastMark-1]=elapsed('edit')
      notice('Repair '+lastMark+' marked')
    } else if (Object.hasOwn(timers,cmd) && !skipped.has(cmd)) {
      if (arg==='start' && !active.has(cmd)) active.add(cmd)
      else if (arg==='stop' && active.has(cmd)) active.delete(cmd)
      else return false
    } else if (arg===undefined && (cmd==='pause' || Object.hasOwn(phases,cmd)) && !skipped.has(cmd)) {
      active.delete(phase)
      phase=cmd==='pause'?null:cmd
      if (phase) active.add(phase)
      notice(phase?'Timing '+phases[phase]:'Phase paused. Keep this terminal open until finish.')
    } else if (cmd==='finish' && arg===undefined) {
      finished=true
      // Finish ends the main phase. A running auxiliary timer lacks its stop.
      active.delete(phase)
      for (const [k,field] of Object.entries(fields)) {
        if (!skipped.has(k) && !active.has(k) && totals.has(k)) seconds[field]=elapsed(k)
      }
      return {seconds,repair_elapsed}
    } else return false
    return true
  }
}

// Build one fixed prepare invocation. Never parse terminal lines as argv.
function prepareCommand(args) {
  const files=['prepare','vocal','inst','out']
  const flags=['light','foundation','responsive','tone','space','fixed-space']
  const options=Object.fromEntries([...files,'bpm',...flags].map(k=>[k,{type:flags.includes(k)?'boolean':'string'}]))
  let parsed
  try { parsed=parseArgs({args,options,tokens:true}) }
  catch { throw Error('Check assisted prepare options') }
  const {values:v,tokens}=parsed
  if (tokens.length!==Object.keys(v).length || !files.every(k=>v[k]?.trim()) ||
      /^[\\/]{2}/.test(v.prepare) || !/^meek(?:\.exe)?$/i.test(path.basename(v.prepare)) ||
      (v['fixed-space'] && !v.space) ||
      (v.light && ['foundation','responsive','tone','space'].some(k=>v[k])) ||
      (v.bpm!==undefined && ((!v.space && ['light','foundation','responsive','tone'].some(k=>v[k])) || !/^\d+$/.test(v.bpm) || +v.bpm<40 || +v.bpm>240)))
    throw Error('Check assisted prepare options')
  const argv=['prepare','--json','--vocal',path.resolve(v.vocal),'--inst',path.resolve(v.inst),'--out',path.resolve(v.out)]
  for (const k of flags) if (v[k]) argv.push('--'+k)
  if (v.bpm) argv.push('--bpm',v.bpm)
  return {exe:path.resolve(v.prepare),argv}
}

function withPrepare(step,{exe,argv},notice,launch) {
  let state='idle'
  function discard() {
    state='discarded'
    notice('No CLI time recorded. Keep this attempt separate. Use a fresh clock for a retry.')
  }
  function done(error,stdout) {
    if (state!=='running') return
    // Measure the outer process once, including probe and decode. Stop before
    // parsing its private output. A plan without a saved session does not count.
    // A regressing clock closes the stopwatch. Finish will reject the session.
    try { step('cli stop') } catch { state='discarded'; return }
    let report
    if (!error) try { report=JSON.parse(stdout) } catch {}
    if (report?.ok!==true || typeof report.run!=='string' || !report.run.trim() ||
        report.entry!=='Open Meek.lua' || report.plan?.neutral!==false) return discard()
    state='done'
    notice('Preparation complete. CLI time recorded. The current phase is unchanged.')
  }
  function commandLine(line) {
    const command=line.trim()
    if (/^(cli\b|zero\s+cli$)/.test(command)) return false
    if (command==='run') {
      if (state!=='idle') {
        discard()
        return true
      }
      state='running'
      notice('Preparing. Keep timing your own phases separately.')
      step('cli start')
      try { launch(exe,argv,{shell:false,windowsHide:true,maxBuffer:16*1024*1024},done) }
      catch { discard() }
      return true
    }
    if (/^skip\s+cli$/.test(command)) state='discarded'
    if (command==='finish' && state==='discarded') step('skip cli')
    return step(line)
  }
  return {step:commandLine,close(){
    if (state==='running') notice('Preparation may still complete. CLI time will be unknown.')
    state='closed'
  }}
}

async function session(args,input,now,notice,launch=execFile) {
  if (!['manual','assisted'].includes(args[0]) || (args.length!==1 && args[0]!=='assisted')) {
    throw Error('Choose manual or assisted')
  }
  const clock=stopwatch(args[0],now,notice)
  const auto=args.length>1 ? withPrepare(clock,prepareCommand(args.slice(1)),notice,launch) : null
  const step=auto?.step??clock
  const lines=createInterface({input,terminal:false,crlfDelay:Infinity})
  notice('prep setup swait edit ewait break export | pause | mark 1/2/3 | zero NAME | skip NAME | finish')
  notice('import start/stop'+(auto?' | run once to prepare':args[0]==='assisted'?' | cli start/stop':''))
  notice('Use break to time an interruption. Use pause to suspend only the current phase.')
  notice('Times and marks stay in memory until finish. Quitting early loses both.')
  try {
    for await (const line of lines) {
      const result=step(line)
      if (!result) notice('Invalid command. Clocks continue unchanged.')
      else if (result!==true) return result
    }
  } finally {
    auto?.close()
    lines.close()
  }
  throw Error('Unfinished clock')
}

module.exports={stopwatch,session}
if (require.main===module) {
  session(process.argv.slice(2),process.stdin,process.hrtime.bigint,console.error)
    .then(result=>console.log(JSON.stringify(result)))
    .catch(()=>{
      console.error('No timings issued. Run trial-clock.cjs manual or assisted and enter finish to end.')
      process.exitCode=1
    })
}
