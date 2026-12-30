// Compare local retained reports for a paired study or two explicit snapshots.
// Never expose run IDs (which can contain names), file hashes or worksheet text.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {parseEvidence} = require('./listen.cjs')
const paired = require('./paired.cjs')

class StudyError extends Error {}
function check(ok,message) {
  if (!ok) throw new StudyError(message)
}

function read(dir,file,digest) {
  const name=path.join(dir,file)
  check(fs.lstatSync(name).isFile(),'Expected a regular file for '+file)
  const bytes=fs.readFileSync(name)
  if (file==='report.json') check(createHash('sha256').update(bytes).digest('hex')===digest,
    'Bundle report differs from manifest')
  return parseEvidence(bytes.toString('utf8').replace(/^\uFEFF/,''),'Duplicate field')
}

// The public paired summary intentionally omits recording identities. Recover
// only the duplicate mask locally, including codes on incomplete worksheets.
function eligibleLogs(logs,summary) {
  if (summary.eligible===logs.length) return logs
  if (!summary.eligible) return []
  const seen=new Map()
  const keys=logs.map(({dir})=>{
    const codes=new Set(['manual.json','assisted.json'].map(file=>read(dir,file).recording?.trim().toLowerCase()).filter(Boolean))
    for (const k of codes) seen.set(k,(seen.get(k)??0)+1)
    return [...codes]
  })
  const included=logs.filter(({dir},i)=>keys[i].every(k=>seen.get(k)===1) && paired.main(['summarize',dir]).eligible)
  check(included.length===summary.eligible,'Check paired eligibility')
  return included
}

const inserts=['low_mid','leveling','de_essing']
const categories=['vocal','instrumental','rides',...inserts,'room','echo']
const contexts=['vocal_pre_fx','instrumental_pre_fx','vocal_post_fx','instrumental_post_fx','vocal_return_fx','instrumental_fx','vocal_media','instrumental_media']
const placementRows={}
for (const role of ['vocal','instrumental']) {
  placementRows[role+'_item_timing']={role,fields:['position','length','offset','playrate']}
  placementRows[role+'_source_path']={role,fields:['source_path']}
}
contexts.push(...Object.keys(placementRows))
const faders=['kept','adjusted','removed','unknown']
const stages=['confirmed','adjusted','bypassed','unavailable']

// A move and a trim on the same take count once. A known departure is
// observable even with a partial reading, but a match needs every field.
function placementState(x,{role,fields}) {
  const values=fields.map(k=>x.item_placement?.[role]?.[k]??'unknown')
  check(values.every(v=>['matched','changed','unknown'].includes(v)),'Check retained item placement')
  return values.includes('changed')?'changed':values.includes('unknown')?'unknown':'matched'
}

function plannedRoles(report,variant) {
  if (variant==='Meek') return []
  const roles=report.foundation.stages.map(s=>s.role)
  check(roles.every(r=>inserts.includes(r)) && new Set(roles).size===roles.length,'Check planned insert roles')
  if (variant==='Foundation') {
    check(report.foundation.entry==='Open Foundation.lua' && roles.length,'Missing Foundation plan')
  } else {
    const sends=report.space.returns
    check(variant==='Space' && report.space.entry==='Open Space.lua' && sends.length>=1 && sends.length<=2 &&
      sends.every((s,i)=>s.effect===['ReaVerbate','ReaDelay'][i]),'Check planned returns')
    roles.push(...['room','echo'].slice(0,sends.length))
  }
  return roles
}

// Retained reports vocal minus backing, with plan, reading and delta each
// rounded independently to 0.001 dB. Individual statuses alone cannot tell
// a shared trim from a relative move.
function balanceChange(plan,before,after) {
  const roles=['vocal','instrumental']
  if (roles.some(k=>before[k]!=='kept' || after[k]==='unknown') ||
      ![plan.vocal_db,plan.instrumental_db].every(Number.isFinite)) return 'unknown'
  const planned=plan.vocal_db-plan.instrumental_db
  const a=before.fader_balance, b=after.fader_balance
  const valid=f=>f && [f.planned_db,f.measured_db,f.delta_db].every(Number.isFinite) &&
    Math.abs(f.planned_db-planned)<=0.000501 && Math.abs(f.measured_db)<=174 &&
    Math.abs(f.measured_db-f.planned_db-f.delta_db)<=0.001001
  if (!valid(a) || !valid(b) || a.planned_db!==b.planned_db || Math.abs(a.delta_db)>=0.01) return 'unknown'

  // Use integer thousandths so a difference of exactly 0.01 dB counts.
  const change=Math.round(b.delta_db*1000)-Math.round(a.delta_db*1000)
  const moved=roles.filter(k=>after[k]!=='kept').length
  if (Math.abs(change)>=10) {
    if (!moved) return 'unknown'
    return change>0?'vocal_higher':'vocal_lower'
  }
  return moved===2?'shared_trim':moved===0?'unchanged':'unknown'
}

// Contradictory readings establish neither retention nor an edit. Leave
// invalid statuses for record() to reject. Older reports omit both fields.
function unverifiedStage(stage) {
  if (stage.unavailable_reason!=null && stages.includes(stage.status)) return true
  const wet=stage.host_wet_percent
  return stage.role==='leveling' && stage.status==='confirmed' && Object.hasOwn(stage,'host_wet_percent') &&
    (wet?.planned!==100 || wet?.measured!==100)
}

function compare({controls,context,fader_balance},report,before,after,variant) {
  const planned=new Set(), changed=new Set()
  function record(key,start,end,allowed) {
    check(allowed.includes(start) && allowed.includes(end),'Check retained status for '+key)
    const known=s=>s!=='unknown' && s!=='unavailable'
    const outcome=!known(start) ? 'unknown' : start!==allowed[0] ? 'baseline_mismatch' :
      !known(end) ? 'unknown' : end===allowed[0] ? 'kept' : end
    controls[key].planned++
    controls[key][outcome]++
    planned.add(key)
    if (['adjusted','bypassed','removed'].includes(outcome)) changed.add(key)
  }
  for (const k of ['vocal','instrumental']) record(k,before[k],after[k],faders)
  fader_balance[balanceChange(report.plan,before,after)]++
  const rides=report.plan.rides, roles=plannedRoles(report,variant)
  for (const x of [before,after]) {
    check(Array.isArray(x.rides) && x.rides.length===rides.length &&
      x.rides.every((r,i)=>Number.isSafeInteger(r.start) && r.start===rides[i].start &&
        (i===0 || r.start>x.rides[i-1].start)),'Check planned ride positions')
    if (variant!=='Meek') check(Array.isArray(x.fx.stages) && x.fx.stages.length===roles.length &&
      x.fx.stages.every((s,i)=>s.role===roles[i]),'Check planned stage order')
  }
  rides.forEach((_,i)=>record('rides',before.rides[i].status,after.rides[i].status,[...faders,'bypassed']))
  const status=s=>unverifiedStage(s)?'unavailable':s.status
  roles.forEach((role,i)=>record(role,status(before.fx.stages[i]),status(after.fx.stages[i]),stages))
  for (const k of planned) controls[k].recordings_planned++
  for (const k of changed) controls[k].recordings_changed++

  // An extra envelope point or a take edit can coexist with every ride kept.
  for (const k of contexts) {
    function state(x) {
      if (placementRows[k]) return placementState(x,placementRows[k])
      const field=x.edit_context?.[k]
      const value=(k.endsWith('_media')?field?.status:field)??'unknown'
      check(['matched','changed','unknown'].includes(value),'Check retained edit context')
      if (k==='vocal_return_fx' && value==='matched' && x.fx.stages?.some(unverifiedStage)) return 'unknown'
      return value
    }
    const start=state(before), end=state(after)
    context[k][start==='changed'?'baseline_mismatch':start==='unknown'?'unknown':end]++
  }
  return {planned,changed}
}

// Link either input across all eligible bundles before counting. A bundle
// without a comparison can still connect two otherwise disjoint source pairs.
function countSourceGroups(rows,controls) {
  const links=new Map()
  for (const row of rows) for (const hash of row.hashes) {
    if (!links.has(hash)) links.set(hash,[])
    links.get(hash).push(row)
  }
  const seen=new Set()
  for (const start of rows) {
    if (seen.has(start)) continue
    const queue=[start], planned=new Set(), changed=new Set()
    while (queue.length) {
      const row=queue.pop()
      if (seen.has(row)) continue
      seen.add(row)
      for (const hash of row.hashes) {
        for (const other of links.get(hash)??[]) queue.push(other)
        links.delete(hash)
      }
      if (!row.comparison) continue
      for (const k of row.comparison.planned) planned.add(k)
      for (const k of row.comparison.changed) changed.add(k)
    }
    for (const k of planned) controls[k].source_groups_planned++
    for (const k of changed) controls[k].source_groups_changed++
  }
}

// IDs belong to snapshot writes, not exports. A shared clock second cannot
// establish order, and unchanged controls alone say nothing about identity.
function captureGap(pair,seen) {
  const [start,end]=pair.map(x=>x.capture)
  const first=paired.captureId(start), last=paired.captureId(end)
  if (!first || !last) return 'unverified_capture'
  check(!seen.has(first) && !seen.has(last),'Repeated capture across recordings')
  seen.add(first)
  seen.add(last)
  if (first===last) return 'reused_capture'
  if (start.unix_s>=end.unix_s) return 'unordered_capture'
  return null
}

function counters() {
  const controls=Object.fromEntries(categories.map(k=>[k,{planned:0,kept:0,adjusted:0,removed:0,bypassed:0,
    unknown:0,baseline_mismatch:0,recordings_planned:0,recordings_changed:0,source_groups_planned:0,source_groups_changed:0}]))
  const context=Object.fromEntries(contexts.map(k=>[k,{matched:0,changed:0,unknown:0,baseline_mismatch:0}]))
  const fader_balance={shared_trim:0,vocal_higher:0,vocal_lower:0,unchanged:0,unknown:0}
  return {controls,context,fader_balance}
}

function checkedBundle(bundle) {
  const m=read(bundle,'manifest.json'), report=read(bundle,'report.json',m.report_sha256)
  check(m.schema===1 && typeof m.run==='string' && m.run.trim() && report.ok===true &&
    report.run===m.run && report.plan.neutral===false,'Check non-neutral assisted bundle')
  const hashes=[m.vocal.sha256,m.instrumental.sha256]
  check(hashes.every(s=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s)),'Check bundle source hashes')
  return {m,report,hashes}
}

function sameVariant(pair) {
  const [a,b]=pair.map(x=>{
    if (x.fx==='unplanned') return 'Meek'
    check(['Foundation','Space'].includes(x.fx?.variant),'Check retained project variant')
    return x.fx.variant
  })
  check(a===b,'Use the same project variant before and after editing')
  return a
}

// A single observation pair has no worksheet eligibility or recurrence.
// Only the explicitly supplied local CLI can produce the two readbacks.
function snapshots(args,text=false) {
  check(args.length===6 && args[1]==='--meek' && args.slice(2).every(x=>x.trim()),
    'Use --snapshots --meek EXECUTABLE BUNDLE BEFORE AFTER')
  const [meek,bundle,...files]=args.slice(2).map(x=>path.resolve(x))
  check(fs.statSync(meek).isFile(),'Supply the trusted local meek executable')
  const {m,report}=checkedBundle(bundle)
  const shots=files.map(file=>{
    check(fs.lstatSync(file).isFile(),'Supply two regular snapshot files')
    const s=parseEvidence(fs.readFileSync(file,'utf8'),'Duplicate snapshot field')
    check(s.schema===1 && s.run===m.run,'Check snapshot run and schema')
    check(!paired.reportsStop(s),'Cannot compare a stopped import')
    return {capture:s.capture,variant:s.variant}
  })
  const gap=captureGap(shots,new Set())
  check(gap!=='unverified_capture','Missing or invalid capture ID or time. Review each snapshot separately with meek retained --text.')
  check(!gap,'Use two distinct captures with the finish in a later clock second')
  check(['Meek','Foundation','Space'].includes(shots[0].variant) && shots[0].variant===shots[1].variant,
    'Use two snapshots of the same project variant')
  const pair=files.map((file,i)=>{
    const proc=require('node:child_process').spawnSync(meek,['retained','--bundle',bundle,'--snapshot',file],
      {shell:false,windowsHide:true,stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:135000,maxBuffer:16*1024*1024})
    check(!proc.error && proc.status===0,'Local retained check failed')
    const x=parseEvidence(proc.stdout,'Duplicate retained field')
    check(x.run===m.run && !Object.hasOwn(x,'status') && !paired.reportsStop(x) &&
      paired.captureId(x.capture)===paired.captureId(shots[i].capture) && x.capture.unix_s===shots[i].capture.unix_s,
      'Check retained run and capture')
    return x
  })
  const variant=sameVariant(pair)
  check(variant===shots[0].variant,'Check snapshot project variant')
  const counts=counters()
  compare(counts,report,...pair,variant)
  for (const [key,{planned,kept,adjusted,removed,bypassed,unknown,baseline_mismatch}] of Object.entries(counts.controls)) {
    counts.controls[key]={planned,matched:kept,adjusted,removed,bypassed,unknown,baseline_mismatch}
  }
  return text?snapshotText(counts,pair,report):counts
}

function gainRange(before,after) {
  const db=n=>(n>=0?'+':'')+n.toFixed(3)+' dB'
  return db(before)+' to '+db(after)
}

// An adjusted return can be a plugin edit alone. Check both actual sends
// against the same plan and each other using retained's strict dB tolerance.
function sendChange(pair,spec,role,label) {
  const valid=n=>Number.isFinite(n) && n>=-240 && n<=24
  const same=(a,b)=>Math.abs(a-b)<0.01-4*Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b))
  const planned=spec.send_db
  const stages=pair.map(x=>x.fx.stages.find(s=>s.role===role))
  if (!valid(planned) || !stages.every(s=>s.track==='Vocal '+label && s.slot===0 && s.effect===spec.effect &&
    s.routing?.routed===true && s.routing.planned_send_db===planned && valid(s.routing.measured_send_db))) return
  const [a,b]=stages.map(s=>s.routing.measured_send_db)
  if (same(a,planned) && !same(b,planned) && !same(a,b)) return gainRange(a,b)
}

// Only fixed labels, verified counts and measured numeric readbacks are public.
function snapshotText({controls,context,fader_balance},pair,report) {
  const labels={
    matched:'matched',adjusted:'adjusted',removed:'removed',bypassed:'bypassed',
    unknown:'unknown',baseline_mismatch:'different from plan at start'
  }
  const status=row=>labels[Object.keys(labels).find(k=>row[k])]
  const fader=row=>row.removed?'at unity':status(row)
  const difference={
    unchanged:'within tolerance of the first reading',shared_trim:'same trim on both faders within tolerance',
    vocal_higher:'vocal higher relative to backing',vocal_lower:'vocal lower relative to backing',
    unknown:'unknown'
  }
  const lines=[
    'Faders | vocal '+fader(controls.vocal)+', backing '+fader(controls.instrumental),
    'Fader difference | '+difference[Object.keys(difference).find(k=>fader_balance[k])]
  ]
  if (fader_balance.vocal_higher || fader_balance.vocal_lower)
    lines.push('Vocal minus backing | '+gainRange(...pair.map(x=>x.fader_balance.measured_db)))
  const rides=Object.keys(labels).filter(k=>controls.rides[k]).map(k=>controls.rides[k]+' '+labels[k])
  if (rides.length) lines.push('Pre-FX rides | '+rides.join(', '))
  const effects={low_mid:'low-mid EQ',leveling:'leveling',de_essing:'de-essing',room:'room',echo:'echo'}
  const planned=Object.keys(effects).filter(k=>controls[k].planned)
  if (planned.length) lines.push('Planned effects | '+planned.map(k=>effects[k]+' '+status(controls[k])).join(', '))
  for (const [role,label,index] of [['room','Room',0],['echo','Echo',1]]) {
    if (!controls[role].adjusted) continue
    const range=sendChange(pair,report.space.returns[index],role,label)
    if (range) lines.push(label+' send | '+range)
  }

  const names={
    vocal_pre_fx:'vocal pre-FX envelope',instrumental_pre_fx:'backing pre-FX envelope',
    vocal_post_fx:'vocal post-FX Volume envelope',instrumental_post_fx:'backing post-FX Volume envelope',
    vocal_return_fx:'vocal or return effects',instrumental_fx:'backing effects',
    vocal_media:'vocal media or pan',instrumental_media:'backing media or pan',
    vocal_item_timing:'vocal item placement or rate',instrumental_item_timing:'backing item placement or rate',
    vocal_source_path:'vocal source location',instrumental_source_path:'backing source location'
  }
  for (const [key,title] of [['changed','Changed'],['unknown','Unknown'],['baseline_mismatch','Different from plan at start']]) {
    const items=contexts.filter(k=>context[k][key]).map(k=>names[k])
    if (items.length) lines.push(title+' | '+items.join(', '))
  }
  lines.push('Listen with both tracks. Fader positions alone cannot confirm the mix balance.')
  return lines.join('\n')
}

function main(args) {
  if (args[0]==='--snapshots') {
    try {
      if (!args.includes('--text')) return snapshots(args)
      check(args.indexOf('--text')===args.lastIndexOf('--text'),'Use --text once')
      return snapshots(args.filter(arg=>arg!=='--text'),true)
    }
    catch (e) {
      if (e instanceof StudyError) throw e
      throw new StudyError('Check the local meek executable, bundle and snapshot files')
    }
  }
  check(args.length && args.length%2===0,'Supply groups of PAIRED_FOLDER BUNDLE')
  const logs=[]
  for (let i=0;i<args.length;i+=2) logs.push({dir:args[i],bundle:args[i+1]})
  const summary=paired.main(['summarize',...logs.map(x=>x.dir)])
  const {submitted,eligible,excluded}=summary
  const coverage={compared:0,missing:0,import_stopped:0,unverified_variant:0,
    unverified_capture:0,reused_capture:0,unordered_capture:0}
  const {controls,context,fader_balance}=counters()
  const runs=new Set(), sources=new Set(), captures=new Set(), rows=[]
  for (const {dir,bundle} of eligibleLogs(logs,summary)) {
    const {m,report,hashes}=checkedBundle(bundle)
    const source=hashes.join(':')
    check(!runs.has(m.run) && !sources.has(source),'Repeated run or source pair among eligible recordings')
    runs.add(m.run)
    sources.add(source)
    const row={hashes}
    rows.push(row)
    const pair=['retained-before.json','retained-after.json'].map(file=>{
      let x
      try { x=read(dir,file) }
      catch (e) { if (e.code==='ENOENT') return null; throw e }
      check(x.run===m.run && (!Object.hasOwn(x,'status') || x.status==='import_stopped'),'Check retained run and status')
      return x
    })
    if (pair.some(paired.reportsStop)) { coverage.import_stopped++; continue }
    if (pair.includes(null)) { coverage.missing++; continue }
    if (pair.some(x=>x.fx==='unavailable')) { coverage.unverified_variant++; continue }
    const variant=sameVariant(pair)
    const gap=captureGap(pair,captures)
    if (gap) { coverage[gap]++; continue }
    row.comparison=compare({controls,context,fader_balance},report,...pair,variant)
    coverage.compared++
  }
  countSourceGroups(rows,controls)
  const repeated_changes=categories.filter(k=>controls[k].recordings_changed>=2)
    .sort((a,b)=>controls[b].recordings_changed-controls[a].recordings_changed)
  return {submitted,eligible,excluded,coverage,controls,context,fader_balance,repeated_changes,
    limitations:['Check worksheet and bundle pairing and snapshot order privately.',
      'Both faders can change together. Check fader_balance before inferring a relative move.',
      'Repeated changes count recording codes. Check source_groups_changed for shared inputs. Separate groups cannot establish independent songs.',
      'Check coverage, reversals and blind listening before deciding.']}
}

module.exports={main}
if (require.main===module) {
  const args=process.argv.slice(2)
  try {
    const result=main(args)
    console.log(typeof result==='string'?result:JSON.stringify({ok:true,...result}))
  }
  catch (e) {
    const error=e instanceof StudyError?e.message:'Check worksheets, bundles and retained JSON'
    if (args[0]==='--snapshots' && args.includes('--text')) console.error(error)
    else console.log(JSON.stringify({ok:false,error}))
    process.exitCode=1
  }
}
