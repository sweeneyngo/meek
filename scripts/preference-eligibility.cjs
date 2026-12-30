// Read-only preflight. Only aggregate counts leave the private inventory.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {parseEvidence} = require('./listen.cjs')

const text = x=>typeof x==='string' && x.trim().length>0
const digest = x=>typeof x==='string' && /^[0-9a-f]{64}$/.test(x)
const fields = ['song','split','vocal_sha256','instrumental_sha256','personal_balance','reason',
  'dry_vocal_verified','folder','manifest_sha256','before_sha256','after_sha256']
function check(ok) {
  if (!ok) throw new Error('Invalid evidence')
}
function read(dir,name,expected) {
  const file=path.join(dir,name)
  check(fs.lstatSync(file).isFile())
  const bytes=fs.readFileSync(file)
  if (expected!==undefined) check(digest(expected) && createHash('sha256').update(bytes).digest('hex')===expected)
  return parseEvidence(bytes.toString('utf8').replace(/^\uFEFF/,''),'Duplicate field')
}

// A re-export can share just one input. Close transitively over all links
// before filtering anything, including withdrawals and incomplete approvals.
function groups(records) {
  const links=new Map()
  const keys=records.map((r,i)=>{
    check(Object.keys(r).every(k=>fields.includes(k)) && text(r.song) &&
      ['candidate','holdout'].includes(r.split) && digest(r.vocal_sha256) &&
      digest(r.instrumental_sha256) && r.vocal_sha256!==r.instrumental_sha256)
    const ids=['song:'+r.song.normalize('NFKC').trim().toLowerCase(),r.vocal_sha256,r.instrumental_sha256]
    for (const id of ids) {
      if (!links.has(id)) links.set(id,[])
      links.get(id).push(i)
    }
    return ids
  })
  const result=[], seen=new Set()
  for (const i of records.keys()) {
    if (seen.has(i)) continue
    const group=[], queue=[i]
    while (queue.length) {
      const j=queue.pop()
      if (seen.has(j)) continue
      seen.add(j)
      group.push(records[j])
      for (const key of keys[j]) {
        for (const link of links.get(key)??[]) queue.push(link)
        links.delete(key)
      }
    }
    result.push(group)
  }
  return result
}

function matchedContext(x,plan) {
  const c=x.edit_context
  // A move, trim or replacement can leave every gain and envelope unchanged.
  const placement=['position','length','offset','playrate','source_path']
  for (const role of ['vocal','instrumental']) {
    if (!placement.every(k=>x.item_placement?.[role]?.[k]==='matched')) return false
  }
  return ['vocal_pre_fx','instrumental_pre_fx','vocal_post_fx','instrumental_post_fx','vocal_return_fx','instrumental_fx'].every(k=>c?.[k]==='matched') &&
    ['vocal_media','instrumental_media'].every(k=>{
      const media=c[k]
      return media?.status==='matched' && media.changes && typeof media.changes==='object' &&
        !Array.isArray(media.changes) && !Object.keys(media.changes).length
    }) && Array.isArray(x.rides) && x.rides.length===plan.rides.length &&
    x.rides.every((ride,i)=>ride.status==='kept' && Number.isSafeInteger(ride.start) && ride.start===plan.rides[i].start)
}

// Reject a "confirmed" stage with missing or contradictory control readings.
// Use the same display tolerances as readback.rs.
function matchedControls(stage,planned) {
  // Static host Wet is separate from the plug-in controls and absent in older reports.
  const wet=stage.host_wet_percent
  if (stage.role==='leveling' && Object.hasOwn(stage,'host_wet_percent') &&
      (wet?.planned!==100 || wet?.measured!==100)) return false
  return Array.isArray(stage.controls) && stage.controls.length>0 && Array.isArray(planned.controls) &&
    stage.controls.length===planned.controls.length && stage.controls.every((c,i)=>{
      const spec=planned.controls[i]
      const tolerance=/(Hipass|Lowpass)$/.test(spec.label)?1:0.001
      return Number.isSafeInteger(spec.index) && c.index===spec.index && c.planned===spec.value &&
        Number.isFinite(c.planned) && Number.isFinite(c.measured) && Math.abs(c.measured-c.planned)<=tolerance
    })
}

// Use retained's native control verdicts, including routing for wet returns.
// A gain-only project has no planned effects, even in a bundle offering Space.
function matchedEffects(fx,report) {
  if (fx==='unplanned') return true
  if (!['Foundation','Space'].includes(fx?.variant) || !Array.isArray(fx.stages)) return false
  const inserts=report.foundation?.stages
  if (!Array.isArray(inserts)) return false
  const space=fx.variant==='Space'
  const sends=space?report.space?.returns:[]
  if (space && (!Array.isArray(sends) || !sends.length || sends.length>2 ||
    report.space.wet_only!==true || report.space.mode!=='post_fader' || report.space.entry!=='Open Space.lua')) return false
  if (!space && report.foundation.entry!=='Open Foundation.lua') return false
  return fx.stages.length>0 && fx.stages.length===inserts.length+sends.length && fx.stages.every((s,i)=>{
    const j=i-inserts.length, planned=j<0?inserts[i]:sends[j]
    if (s.status!=='confirmed' || s.unavailable_reason!=null) return false
    if (!text(s.effect) || s.effect!==planned.effect || !matchedControls(s,planned)) return false
    if (i<inserts.length) {
      return s.track==='Vocal' && s.slot===i && text(s.role) && s.role===planned.role && s.routing===null &&
        (!planned.eq_band || ['index','type','enabled'].every(k=>s.eq_band?.measured?.[k]===planned.eq_band[k])) &&
        (!planned.wet_points || (s.wet_envelope?.status==='confirmed' &&
          s.wet_envelope.measured_points===planned.wet_points.length))
    }
    return s.role===['room','echo'][j] && s.track===['Vocal Room','Vocal Echo'][j] && s.slot===0 &&
      s.routing?.routed===true && Number.isFinite(planned.send_db) && s.routing.planned_send_db===planned.send_db &&
      Number.isFinite(s.routing.measured_send_db) && Math.abs(s.routing.measured_send_db-planned.send_db)<0.01-1e-12
  })
}

function verifiedBalance(x,planned) {
  const f=x.fader_balance
  // retained rounds the three readings independently to thousandths of a dB.
  return f && [f.planned_db,f.measured_db,f.delta_db].every(Number.isFinite) &&
    Math.abs(f.planned_db-planned)<=0.000501 && Math.abs(f.measured_db)<=174 &&
    Math.abs(f.measured_db-f.planned_db-f.delta_db)<=0.001001
}

// Same capture format as retained-study. The hash binds the approved file,
// but cannot establish that its observation is independent or in order.
function validCapture(c) {
  return typeof c?.id==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(c.id) &&
    /[1-9a-f]/i.test(c.id) && Number.isSafeInteger(c.unix_s) && c.unix_s>0
}

function evidence(root,r) {
  if (r.dry_vocal_verified!==true) return 'context'
  check(typeof r.folder==='string' && /^[a-zA-Z0-9_-]+$/.test(r.folder))
  const dir=path.join(root,r.folder)
  check(fs.lstatSync(dir).isDirectory() && [r.manifest_sha256,r.before_sha256,r.after_sha256].every(digest))
  const m=read(dir,'manifest.json',r.manifest_sha256)
  check(m.schema===1 && text(m.run) && digest(m.report_sha256) &&
    m.vocal.sha256===r.vocal_sha256 && m.instrumental.sha256===r.instrumental_sha256)
  const report=read(dir,'report.json',m.report_sha256), plan=report.plan
  const a=read(dir,'retained-before.json',r.before_sha256)
  const b=read(dir,'retained-after.json',r.after_sha256)
  check(report.ok===true && report.run===m.run && plan.neutral===false &&
    Array.isArray(plan.rides) && [plan.vocal_db,plan.instrumental_db].every(Number.isFinite) &&
    [a,b].every(x=>x.run===m.run && !Object.hasOwn(x,'status')))
  if (!validCapture(a.capture) || !validCapture(b.capture)) return 'unverified_capture'
  const first=a.capture.id.toLowerCase(), last=b.capture.id.toLowerCase()
  if (first===last) return 'reused_capture'
  if (a.capture.unix_s>=b.capture.unix_s) return 'unordered_capture'
  // A balance edit could compensate for a vocal lost in mono.
  if (Object.hasOwn(plan,'mono_cancellation')) return 'context'
  if (![a,b].every(x=>matchedContext(x,plan) && matchedEffects(x.fx,report)) ||
    a.fx.variant!==b.fx.variant) return 'context'
  const planned=plan.vocal_db-plan.instrumental_db
  if (![a,b].every(x=>verifiedBalance(x,planned)) || a.vocal!=='kept' || a.instrumental!=='kept' ||
    a.fader_balance.delta_db!==0 || a.fader_balance.planned_db!==b.fader_balance.planned_db ||
    ![b.vocal,b.instrumental].every(x=>['adjusted','kept'].includes(x))) return 'ambiguous_balance'
  if (Math.abs(b.fader_balance.delta_db)<0.01) return 'no_relative_change'
  if (![b.vocal,b.instrumental].includes('adjusted')) return 'ambiguous_balance'
  return ['run:'+m.run,'capture:'+first,'capture:'+last]
}

function classify(root,group) {
  if (group.some(r=>r.split==='holdout')) return group.some(r=>r.split==='candidate')?'split_conflict':'held_out'
  if (group.some(r=>r.personal_balance==='withdrawn')) return 'withdrawn'
  if (!group.every(r=>r.personal_balance==='approved' && text(r.reason))) return 'not_approved'
  // Only identical inventory repeats can collapse to a single decision.
  const first=group[0]
  if (!group.every(r=>fields.every(k=>r[k]===first[k]))) return 'conflicting_examples'
  try { return evidence(root,first) }
  catch { return 'unverified_evidence' }
}

function main(args) {
  check(args.length===1 && text(args[0]))
  const root=args[0], study=read(root,'study.json')
  check(study.version===1 && Object.keys(study).every(k=>['version','records'].includes(k)) &&
    Array.isArray(study.records) && study.records.some(r=>r.split==='holdout'))
  const songs=groups(study.records)
  const counts={held_out:0,eligible:0,split_conflict:0,withdrawn:0,not_approved:0,
    unverified_capture:0,reused_capture:0,unordered_capture:0,shared_evidence:0,
    conflicting_examples:0,unverified_evidence:0,context:0,ambiguous_balance:0,no_relative_change:0}
  // Only otherwise eligible groups return private keys. Count all uses before
  // admitting any group, so no ordering can select a winner in a collision.
  const candidates=[], uses=new Map()
  for (const song of songs) {
    const result=classify(root,song)
    if (typeof result==='string') { counts[result]++; continue }
    candidates.push(result)
    for (const key of result) uses.set(key,(uses.get(key)??0)+1)
  }
  for (const keys of candidates) {
    if (keys.some(key=>uses.get(key)>1)) counts.shared_evidence++
    else counts.eligible++
  }
  const {held_out,eligible,...excluded}=counts
  return {submitted:study.records.length,groups:songs.length,held_out,eligible,excluded}
}

module.exports={main}
if (require.main===module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))) }
  catch {
    console.log(JSON.stringify({error:'Check study.json, song identities and whole-song holdouts'}))
    process.exitCode=1
  }
}
