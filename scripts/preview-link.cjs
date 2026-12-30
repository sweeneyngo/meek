// Private link for automatically prepared two-way bypass comparisons.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {isDeepStrictEqual} = require('node:util')
const {parseEvidence,expectSources,review} = require('./listen.cjs')

const digest = bytes=>createHash('sha256').update(bytes).digest('hex')
function check(ok) {
  if (!ok) throw new Error('Invalid preview link')
}

// Use the exact reports and ordered mix digests from rendering, and compare's
// original card IDs and playback checks. Ratings remain editable while blind.
function seal(reports,prints,cards) {
  const values=[...reports.map(digest),...prints,...cards.flatMap(c=>[c.trial_id,c.check])]
  check(reports.length===2 && prints.length===2 && [1,2].includes(cards.length) &&
    values.every(v=>typeof v==='string' && /^[0-9a-f]{64}$/.test(v)))
  return digest(JSON.stringify(['aa-preview-link-v1',...values]))
}

function reviewPreview(dir,reveal=false,onPlayback) {
  try {
    check(typeof reveal==='boolean')
    const trial=path.join(dir,'trial')
    const reports=[dir,trial].map(d=>fs.readFileSync(path.join(d,'verified.json')))
    const [original,revision]=reports.map(b=>parseEvidence(b.toString('utf8'),'Duplicate report field'))
    const c=revision.comparison
    check(original.project==='Space' && revision.project==='Trial' && c.rollback_project===original.project &&
      c.backing_identical===true && c.listening==='pending' && original.frames===revision.frames &&
      Number.isSafeInteger(original.frames) && [original,revision].every(r=>r.passed===true && r.sample_rate===48000 &&
        Array.isArray(r.failures) && !r.failures.length && r.processing?.variant==='Space'))
    check(['leveling','de_essing','low_mid'].includes(c.trial_bypass))
    const eq=c.trial_bypass==='low_mid'
    const stages=original.processing.stages
    const hits=stages.filter(s=>s.role===c.trial_bypass)
    check(hits.length===1 && hits[0].track==='Vocal' && hits[0].effect===(eq?'ReaEQ':'ReaComp') &&
      stages.every(s=>s.status==='confirmed'))
    const bypass=stages.map(s=>s===hits[0]?{...s,status:'bypassed'}:s)
    check(isDeepStrictEqual(bypass,revision.processing.stages))
    if (eq) check(c.eq_check.lift_vocal_db===null)
    const folders=[path.join(trial,'listen')], monitors=[c.monitor]
    if (eq && c.eq_check.control_monitor) {
      folders.push(path.join(trial,'control'))
      monitors.push(c.eq_check.control_monitor)
    }
    const token=fs.readFileSync(path.join(trial,'listen.sha256'),'utf8')
    const expected=expectSources([path.join(dir,'mix.wav'),path.join(trial,'mix.wav')])
    return review(folders,reveal,(passages,sets,cards)=>{
      check(passages.every((p,i)=>p.end_frame_exclusive<=original.frames &&
        ['start_frame','end_frame_exclusive','residual_lu'].every(k=>p[k]===monitors[i][k])))
      const prints=expected(passages,sets)
      check(token===seal(reports,prints,cards)+'\n')
    },reveal && onPlayback ? (_,distinct)=>onPlayback(distinct) : undefined)
  } catch {
    throw new Error('Check the linked two-way preview, reports, prints and comparison folders')
  }
}

module.exports={seal,reviewPreview}
if (require.main===module) {
  try {
    check(process.argv.length===3)
    const {status,passages}=reviewPreview(process.argv[2])
    console.log(JSON.stringify({status,passages:passages.length}))
  } catch {
    console.error('Expected a linked two-way preview folder')
    process.exitCode=1
  }
}
