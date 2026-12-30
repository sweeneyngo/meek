// One local, human-operated stopwatch. No worksheet or host access.
const {createInterface}=require('node:readline')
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

async function session(args,input,now,notice) {
  if (args.length!==1 || !['manual','assisted'].includes(args[0])) {
    throw Error('Choose manual or assisted')
  }
  const step=stopwatch(args[0],now,notice)
  const lines=createInterface({input,terminal:false,crlfDelay:Infinity})
  notice('prep setup swait edit ewait break export | pause | mark 1/2/3 | zero NAME | skip NAME | finish')
  notice('import start/stop'+(args[0]==='assisted'?' | cli start/stop':''))
  notice('Use break to time an interruption. Use pause to suspend only the current phase.')
  notice('Times and marks stay in memory until finish. Quitting early loses both.')
  try {
    for await (const line of lines) {
      const result=step(line)
      if (!result) notice('Invalid command. Clocks continue unchanged.')
      else if (result!==true) return result
    }
  } finally {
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
