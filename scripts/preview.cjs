// Optional Windows companion to meek prepare. Run only against a trusted local build.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { parseArgs } = require('node:util')
const markPrint = require('./print.cjs')
const { checkTrialSnapshot, listeningWindow, fallbackEqWindows, findEqChange, measureEq, deessPoints, measureDeess, measureRecovery, measureLeveling, trialLevel, checkTrial, checkSamples, checkSectionSamples, writeDifference, checkWetChange, checkSendSamples, measureActiveSend, measureSendCues, truePeak } = require('./trial.cjs')

const parts = ['mix', 'vocal', 'backing']
const write = (file, text) => fs.writeFileSync(file, text, { flag: 'wx' })
const read = file => fs.readFileSync(file, 'utf8')

function run(tool, args) {
  const result = spawnSync(tool, args, { windowsHide: true, encoding: 'utf8',
    timeout: 135000, maxBuffer: 16 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(result.stderr || result.stdout || 'Command failed')
  return result.stdout
}

function lua(x) {
  if (Array.isArray(x)) return '{' + x.map(lua).join(',') + '}'
  if (Number.isFinite(x)) return String(x)
  assert(typeof x === 'string' && /^[a-zA-Z0-9 .():_-]+$/.test(x), 'Unsupported control or media name')
  return JSON.stringify(x)
}

function expectations(report, manifest) {
  assert(report.ok && report.run === manifest.run && manifest.schema === 1)
  const plan = report.plan
  assert(plan.schema === 1 && plan.clock === 48000)
  const entry = report.space?.entry ? 'Space' : report.foundation?.entry ? 'Foundation' : 'Meek'
  const returns = report.space?.returns || []
  const stages = report.foundation?.stages || []
  const fx = stage => [stage.effect, stage.controls.map(c => [c.index, c.label, c.value])]
  const chains = [stages.map(fx), [], ...returns.map(s => [fx(s)])]
  const ramp = r => r.end-r.start>=192000 ? 28800 : 960
  const rides = plan.rides.flatMap(r => [[r.start, 0], [r.start+ramp(r), r.gain_db],
    [r.end-ramp(r), r.gain_db], [r.end, 0]])
  if (rides.length) rides.unshift([0, 0])
  // Each level holds through its phrase and moves to the next in the pause between them.
  const levels = plan.phrase_levels || []
  const phrases = levels.length ? [[0, levels[0].gain_db], ...levels.slice(1).flatMap((next,i) => {
    const last = levels[i], middle = Math.floor((last.end+next.start)/2)
    const half = Math.min(7200, Math.max(2400, Math.floor((next.start-last.end)/2)))
    return [[middle-half, last.gain_db], [middle+half, next.gain_db]]
  })] : []
  const lengths = [plan.vocal, plan.instrumental].map(s => s.frames / s.rate)
  const expected = { run_id: report.run, entry, chains, lengths, rides, phrases, sends: returns.map(s => s.send_db),
    gain: [plan.vocal_db, plan.instrumental_db], media: [manifest.vocal.file, manifest.instrumental.file] }
  const header = Object.entries(expected).map(([k,v]) => 'local '+k+'='+lua(v)+'\n').join('')
  const frames = Math.ceil(Math.max(...lengths)*48000) + 5*48000
  return { entry, header, frames, tracks: chains.length }
}

function renderCopy(template, part, dest, spec, receipt) {
  assert.equal(receipt, '7.76/x64 OK', 'Host readback failed. See session/host.txt')
  const direct = part==='direct' || part==='trial-direct'
  const omit = part==='without-room'?3:part==='without-echo'?4:0
  const extra = ((omit && omit<=spec.tracks) || direct || part==='predicted') && spec.entry==='Space' && [3,4].includes(spec.tracks)
  assert((parts.includes(part) || extra) && !/["$\r\n]/.test(dest))
  let project = template.replace(/\r\n/g, '\n')
  assert(project.startsWith('<REAPER_PROJECT 0.1 "7.76/win64"'))
  for (const [from, to] of [
    ['RENDER_FILE ""', 'RENDER_FILE "' + dest + '"'],
    ['RENDER_PATTERN ""', 'RENDER_PATTERN "' + part + '"'],
    ['RENDER_FMT 0 2 0', 'RENDER_FMT 48000 2 0'],
    ['<RENDER_CFG\n    ZXZhdxgAAQ==', '<RENDER_CFG\n    ZXZhdyAAAQ=='],
    ['RENDER_RANGE 1 0 0 0 1000', 'RENDER_RANGE 0 0 ' + spec.frames/48000 + ' 0 1000']
  ]) {
    assert.equal(project.split(from).length, 2, 'Unsupported render settings')
    project = project.replace(from, () => to)
  }
  let count = 0
  project = project.replace(/^    MUTESOLO 0 0 0$/gm, line => {
    const bed = ++count === 2
    const mute = omit ? bed || count===omit : direct ? count!==1 : part==='backing' ? !bed : part!=='mix' && bed
    return mute ? '    MUTESOLO 1 0 0' : line
  })
  assert.equal(count, spec.tracks)
  return project
}

function launch(dir, profile, part) {
  return run(path.join(process.env.ProgramFiles,'PowerShell/7/pwsh.exe'),
    ['-NoProfile','-NonInteractive','-File',path.join(__dirname,'preview.ps1'),
     '-Directory',dir,'-Profile',profile,'-Part',part])
}

function checkEdits(context) {
  for (const key of ['vocal_pre_fx','instrumental_pre_fx','vocal_post_fx','instrumental_post_fx','vocal_return_fx','instrumental_fx']) {
    assert.equal(context?.[key],'matched','Check '+key+' before rendering')
  }
  for (const key of ['vocal_media','instrumental_media']) {
    assert.equal(context?.[key]?.status,'matched','Check '+key+' before rendering')
  }
}

// Choose only an existing cue from this prepare result. Keep the import
// unchanged and use the same 48 kHz frame clock as sections.rs.
function sectionTrial(report,raw) {
  const number = Number(raw)
  assert(typeof raw==='string' && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(number),
    'Use a section number starting at 1')
  const plan = report.plan
  assert(plan.clock===48000 && !plan.neutral,'Use a non-neutral mix for a section trial')
  const space = report.space
  checkRouting(space)
  const cue = report.sections?.[number-1]
  assert(cue,'No such section. Check the suggested sections with prepare --inspect.')
  const {start,end,audition_db:delta} = cue
  const block = plan.clock*4
  // The evidence stays on whole four-second blocks. Only a vocal cue can
  // move either audition edge inward by up to four half-second steps.
  const refined = Object.hasOwn(cue,'evidence_start') || Object.hasOwn(cue,'evidence_end')
  const first = refined ? cue.evidence_start : start
  const last = refined ? cue.evidence_end : end
  const inset = n=>n>=0 && n<=2*plan.clock && n%(plan.clock/2)===0
  assert([start,end,first,last].every(Number.isSafeInteger) && first>=0 &&
    first%block===0 && last%block===0 && last-first>=2*block &&
    (!refined || (cue.basis==='vocal' && inset(start-first) && inset(last-end))) &&
    [plan.vocal,plan.instrumental].every(s=>last<=Math.round(s.frames*plan.clock/s.rate)) &&
    Number.isFinite(delta) && delta!==0 && delta>=-1.5 && delta<=(cue.basis==='vocal' ? 9 : 1.5),
    'Invalid section in the mix plan')
  return {number,start,end,delta,ramp:28800}
}

function checkSectionTrial(before,after) {
  // The post-FX Volume envelope is checked separately on reopen. No other
  // setting in either snapshot may change, including the original track trim.
  assert(before.vocal?.static_fader===true && before.instrumental?.static_fader===true,
    'The original needs two static faders')
  assert(before.vocal.post_fx_volume===false && before.instrumental.post_fx_volume===false,
    'The original needs two verified default Volume envelopes')
  checkTrialSnapshot(after,{...before,vocal:{...before.vocal,static_fader:false,post_fx_volume:true}},
    'Expected only the vocal Volume envelope to change')
}

function checkRouting(space) {
  if (space && !(space.entry===null && Array.isArray(space.returns) && !space.returns.length)) {
    const effects = ['ReaVerbate','ReaDelay']
    assert(space.entry==='Open Space.lua' && space.mode==='post_fader' && space.wet_only===true &&
      space.source==='Vocal' && Array.isArray(space.returns) && [1,2].includes(space.returns.length) &&
      space.returns.every((r,i)=>r.effect===effects[i] && Number.isFinite(r.send_db)),
      'Unsupported return routing')
  }
}

function sendTrial(report,role) {
  assert(['room','echo'].includes(role) && !report.plan.neutral,'Choose room or echo for a send trial')
  const space = report.space
  const index = role==='room'?1:2
  assert(space?.entry && space.returns?.[index-1],'No planned '+role+' send to reduce')
  checkRouting(space)
  const {send_db:db,effect} = space.returns[index-1]
  return {role,index,effect,db,target:Number((db-3).toFixed(2))}
}

function checkSendTrial(before,after,processing,send) {
  const {role,effect,db,target} = send
  // Allow only round-trip noise from linear gain to the snapshot's dB reading.
  const close = (value,planned)=>Number.isFinite(value) && Math.abs(value-planned)<=1e-6
  const expected = structuredClone(before)
  const matches = expected.native.filter(s=>s.effect===effect)
  assert(matches.length===1 && matches[0].routed && close(matches[0].send_db,db),'Wrong original send')
  const measured = after.native[expected.native.indexOf(matches[0])]?.send_db
  assert(close(measured,target),'Wrong trial send')
  matches[0].send_db = measured
  checkTrialSnapshot(after,expected,'Expected only the selected send to change')
  const revised = structuredClone(processing)
  const stage = revised.stages.find(s=>s.role===role)
  assert(stage?.effect===effect && stage.routing.routed && stage.routing.planned_send_db===db &&
    close(stage.routing.measured_send_db,db),'Unconfirmed send')
  stage.routing.planned_send_db = target
  stage.routing.measured_send_db = measured
  return revised
}

function verifySend(job,receipt,before,after,role,evidence) {
  const check = {...job,dest:path.join(job.dest,'trial','send-check')}
  fs.mkdirSync(check.dest)
  const original = read(path.join(job.dir,'Space.rpp'))
  const direct = renderStem(check,original,'direct')
  const changed = renderStem({...check,receipt},read(path.join(job.dir,'Trial.rpp')),'trial-direct')
  checkSamples(direct,changed,1,'Trial changed the direct vocal')
  const muted = renderStem(check,original,'without-'+role)
  return {direct_identical:true,...checkSendSamples(before.vocal,after.vocal,muted),
    active_vocal:measureActiveSend(before.vocal,muted,direct),
    cues:measureSendCues(before,after,muted,evidence)}
}

function sendNotes({trial_send,original_send_db,trial_send_db,send_check}) {
  const lines = [
    'Vocal '+trial_send+' send from '+original_send_db+' to '+trial_send_db+' dB',
    'Compare the original mix.wav with trial/mix.wav at the same playback volume.',
    'Listen in stereo and mono. Keep session/Space.rpp on a tie. The revision is session/Trial.rpp.',
    'These short RMS readings describe the prints. Listening is still pending.'
  ]
  const level = x => x===null ? 'silent' : x.toFixed(2)+' dBFS'
  function change(x) {
    if (x===null) return 'unavailable'
    if (x===0) return '0.00 dB'
    if (Math.abs(x)<0.005) return 'under 0.005 dB '+(x<0?'lower':'higher')
    return (x>0?'+':'')+x.toFixed(2)+' dB'
  }
  const active = send_check.active_vocal
  if (active) {
    const reading = x=>x.median_db===null ? 'unavailable ('+x.reason.replaceAll('_',' ')+')' : x.median_db.toFixed(2)+' dB'
    lines.push('', 'Direct vocal active in '+active.active_blocks+' of '+active.complete_blocks+' complete 100 ms blocks.',
      'Median original '+trial_send+' return relative to direct vocal | stereo '+reading(active.stereo)+' | mono '+reading(active.mono))
  }
  if (trial_send==='room') {
    const ending = send_check.cues.some(c=>c.cue==='room_gap')
      ? 'Compare a fading sung word outside the marked pause.'
      : 'No marked pause. Compare a fading sung word.'
    lines.push(ending+' Is the next word clearer with less Room?')
  } else {
    if (active) lines.push('Compare the space around a sung word with the tail in the next pause.')
    if (!send_check.cues.length) lines.push('', 'No marked pause or entry. Compare a phrase ending and the next word.')
  }
  for (const c of send_check.cues) {
    const gap = c.cue==='room_gap'
    const time = frame => (frame/48000).toFixed(2)
    lines.push('', (gap?'Pause':'Phrase entry')+' at '+time(c.start_frame)+'-'+time(c.end_frame)+' s',
      gap?'Does the last word decay naturally or leave a wash?':'Does the next consonant come through clearly?',
      'Start listening at '+time(Math.max(0,c.start_frame-3*48000))+' s and play through the following line.')
    for (const mode of ['stereo','mono']) {
      const m = c[mode]
      lines.push(mode+' | original '+trial_send+' return '+level(m.return_dbfs)+
        ' | original mix '+level(m.mix_dbfs)+' | mix level change '+change(m.mix_change_db)+
        ' | difference signal '+level(m.difference_dbfs))
    }
  }
  return lines.join('\n')+'\n'
}

function eqTrial(report) {
  const {stages,evidence} = report.foundation || {}
  assert(stages?.[0]?.role==='low_mid' && stages[0].effect==='ReaEQ' &&
    stages.filter(s=>s.effect==='ReaEQ').length===1,'Need a single planned low-mid ReaEQ')
  const {overlap,control} = Object.hasOwn(evidence,'eq_audition') ? evidence.eq_audition : {overlap:null,control:null}
  const {plan} = report
  const end = Math.min(...[plan.vocal,plan.instrumental].map(s=>Math.ceil(s.frames*48000/s.rate)))
  const valid = pair=>Array.isArray(pair) && pair.length===2 && pair.every(Number.isSafeInteger) &&
    pair[0]>=0 && pair[1]<=end && pair[1]-pair[0]>=24000 && pair[1]-pair[0]<=96000
  assert(!Object.hasOwn(evidence,'eq_audition') || valid(overlap) && (control===null || (valid(control) &&
    (overlap[1]<=control[0] || control[1]<=overlap[0]))),'Need a sustained low-mid overlap cue')
  const candidate = evidence.eq_control_candidate
  if (Object.hasOwn(evidence,'eq_control_candidate')) {
    const bed = plan.instrumental
    assert(overlap===null && plan.clock===48000 && valid(candidate) && candidate.every(i=>i%480===0) &&
      candidate[1]<=Math.floor(bed.frames*48000/bed.rate) &&
      plan.phrases.some(([a,z])=>a<=candidate[0] && candidate[1]<=z),'Invalid dry EQ control candidate')
  }
  const gain = evidence.eq_gain_db
  assert([-0.5,-1,-1.5].includes(gain),'Unexpected low-mid gain')
  assert.deepEqual(stages[0].eq_band,{index:1,type:8,enabled:true})
  assert.deepEqual(stages[0].controls.map(c=>[c.index,c.value]),[[3,350],[4,gain],[5,1]])
  const lift = plan.vocal_db<=5.5 && plan.vocal_db+0.5-plan.instrumental_db<=24.001
    ? trialLevel(plan,'0.5') : null
  return {index:0,overlap,control,gain,lift,...(candidate ? {candidate} : {})}
}

function checkEqTrial(before,after,processing,insert) {
  const band = {index:1,type:8,enabled:true}
  const stage = processing.stages[insert.index]
  assert.deepEqual(stage.eq_band,{planned:band,measured:band})
  assert.deepEqual(before.native[insert.index].eq_band,band)
  assert.deepEqual(stage.controls.map(c=>[c.index,c.planned,c.measured]),
    [[3,350,350],[4,insert.gain,insert.gain],[5,1,1]])
  return checkBypass(before,after,processing,insert.index,'low_mid')
}

function measureEqCues(pcm,bypassed,insert,report) {
  const {lift,overlap,candidate,gain} = insert
  const window = overlap ?? findEqChange(pcm.vocal,bypassed,pcm.backing,report)
  assert(window,'No active EQ comparison window clear of rides and de-essing')
  let control = insert.control
  if (candidate && fallbackEqWindows(window,candidate,pcm.vocal.length/8)) control = candidate
  const result = {overlap,control,gain_db:gain,lift_vocal_db:lift,...measureEq(pcm.vocal,bypassed,window)}
  if (!overlap) result.measured_window = window
  if (control) result.control_change = measureEq(pcm.vocal,bypassed,control,false)
  return result
}

function verifyEq(job,receipt,processing,pcm,alt,insert,shot,report) {
  const {lift} = insert
  const result = measureEqCues(pcm,alt.pcm.vocal,insert,report)
  if (lift===null) return result
  checkTrial(shot(2),shot(3),lift)
  const dest = path.join(job.dest,'trial','lift')
  fs.mkdirSync(dest)
  const raised = renderProject({...job,dest,receipt,processing},'Lift','lift-')
  checkSamples(alt.pcm.backing,raised.pcm.backing,1)
  result.lift_peak_error = checkSamples(alt.pcm.vocal,raised.pcm.vocal,10**(0.5/20))
  write(path.join(dest,'verified.json'),JSON.stringify({...raised.evidence,vocal_db:lift},null,2)+'\n')
  return result
}

function compareEq(job,trial,check,cards) {
  const inputs = [path.join(job.dest,'mix.wav'),path.join(trial,'mix.wav')]
  if (check.lift_vocal_db!==null) inputs.push(path.join(trial,'lift','mix.wav'))
  const [a,z] = check.overlap ?? check.measured_window
  const [start,end] = listeningWindow(Math.floor((a+z)/2),job.spec.frames)
  const monitor = require('./compare.cjs')([...inputs,path.join(trial,'listen'),String(start),String(end)])
  cards.push(monitor)
  if (check.control && (check.control[0]<start || check.control[1]>end)) {
    const [first,last] = check.control
    const [left,right] = listeningWindow(Math.floor((first+last)/2),job.spec.frames)
    const pair = require('./compare.cjs')([...inputs,path.join(trial,'control'),String(left),String(right)])
    cards.push(pair)
    check.control_monitor = {start_frame:left,end_frame_exclusive:right,residual_lu:pair.residual_lu}
  }
  write(path.join(trial,'listen.txt'),eqNotes(check,start))
  return {start_frame:start,end_frame_exclusive:end,residual_lu:monitor.residual_lu}
}

function eqNotes(check,start) {
  function clocks([first,last],origin) {
    const time = frame=>(frame/48000).toFixed(2)
    return 'Excerpt '+time(first-origin)+' to '+time(last-origin)+' s | Project '+time(first)+' to '+time(last)+' s'
  }
  const extra = []
  if (check.measured_window) extra.push('No sustained overlap cue. The strongest eligible change in the vocal with returns does not establish masking.')
  if (check.control) {
    const dry = 'Check vowel body where the dry backing has a low 250–500 Hz share.'
    if (check.control_monitor) {
      extra.push('In another empty tab run control/Compare.lua. Its take order is independent.',
        clocks(check.control,check.control_monitor.start_frame),
        (check.measured_window ? dry : 'Check for thin vowels with less overlap.')+
        ' Record that choice separately in control/rating.json.')
    } else {
      extra.push(check.measured_window ? dry : 'Also compare the passage where the backing is less crowded.',clocks(check.control,start))
    }
  }
  return [
    'Run listen/Compare.lua in a fresh empty REAPER tab for matched playback.',
    clocks(check.overlap ?? check.measured_window,start),
    'Can you hear each word without losing vowel body?',
    'Check the phrases either side for a lead that suddenly feels too thin or too loud.',...extra,
    'A tie is useful. Record your response in listen/rating.json before revealing the order.',
    'After rating every passage, see verified.json beside this note for the settings.',''
  ].join('\n')
}

function levelingTrial(report) {
  const stages = report.foundation?.stages || []
  const index = stages.findIndex(s=>s.role==='leveling')
  assert(index>=0 && stages[index].effect==='ReaComp' && stages.filter(s=>s.role==='leveling').length===1,
    'No unique leveling ReaComp to bypass')
  const response = report.foundation.evidence?.response
  const cue = response?.leveling_check
  const estimate = response?.estimated_crest_reduction_db
  const valid = pair => Array.isArray(pair) && pair.length===2 && pair.every(Number.isSafeInteger) &&
    pair[0]>=0 && pair[1]-pair[0]===1920
  assert(valid(cue?.peak) && valid(cue?.recovery) && cue.peak[1]<=cue.recovery[0] &&
    Number.isFinite(cue.drop_db) && cue.drop_db>=6 && Number.isFinite(estimate) && estimate>=0,
    'Need a planned peak and recovery before comparing leveling')
  return {index,cue,estimate}
}

function deessTrial(report) {
  const stages = report.foundation?.stages || []
  const index = stages.findIndex(s=>s.role==='de_essing')
  assert(index>=0 && index===stages.length-1 && stages[index].effect==='ReaComp' && stages.filter(s=>s.role==='de_essing').length===1,
    'No unique de-essing ReaComp to bypass')
  const response = report.foundation.evidence?.response
  const spans = response?.deess_spans
  // Every sharp S is marked once the cut is set, also long ones and those inside a ride.
  const all = response?.deess_cut_db>0
  assert(Array.isArray(spans) && spans.length>=3,'Need at least three selected consonants')
  const {vocal,rides} = report.plan
  assert(vocal.rate>=24000 && Array.isArray(rides),'Unsupported de-essing source')
  const limit = Math.ceil(vocal.frames*48000/vocal.rate)
  let last = 0
  for (const span of spans) {
    assert(Array.isArray(span) && span.length===2 && span.every(Number.isSafeInteger),'Invalid de-essing span')
    const [a,z] = span
    assert(a>last && z<=limit && z-a>=1440 && (all || z-a<=12480),'Invalid consonant timing')
    assert(all || !rides.some(r=>r.start<z && r.end>a),'Consonant overlaps a ride')
    last = z
  }
  assert.deepEqual(stages[index].wet_points,deessPoints(response),'Unexpected de-essing ramps')
  return {index,spans,points:stages[index].wet_points}
}

function checkDeessTrial(before,after,processing,{index,points}) {
  const env = before.native[index].wet_envelope
  assert(env?.active===true && env.points.length===points.length && points.every(([t,v],i)=>{
    const [frame,value,shape] = env.points[i]
    return Number.isFinite(frame) && Number.isFinite(value) && Math.abs(frame-t)<=0.001 &&
      Math.abs(value-v)<=1e-6 && shape===0
  }),'Unexpected de-essing Wet envelope')
  return checkBypass(before,after,processing,index,'de_essing')
}

function checkLevelingTrial(before,after,processing,{index}) {
  return checkBypass(before,after,processing,index,'leveling')
}

function checkBypass(before,after,processing,index,role) {
  const expected = structuredClone(before)
  const native = expected.native[index]
  const fx = expected.vocal.fx[index]
  const revised = structuredClone(processing)
  const stage = revised.stages[index]
  assert([native,stage].every(s=>s?.track==='Vocal' && s.slot===index && s.effect===(role==='low_mid'?'ReaEQ':'ReaComp')) &&
    stage.role===role && stage.status==='confirmed' && native.matched && native.offline===false &&
    native.enabled===true && fx?.enabled===true && fx.id, 'Unconfirmed '+role+' insert')
  native.enabled = fx.enabled = false
  checkTrialSnapshot(after,expected,'Expected only the '+role+' insert to be bypassed')
  stage.status = 'bypassed'
  return revised
}

function verifyBypass(job,receipt,original,trial,{cue,estimate,index,spans},report) {
  const before = original.vocal, after = trial.vocal
  const check = {...job,dest:path.join(job.dest,'trial',spans?'deess-check':'leveling-check')}
  fs.mkdirSync(check.dest)
  const direct = renderStem(check,read(path.join(job.dir,'Space.rpp')),'direct')
  const bypass = renderStem({...check,receipt},read(path.join(job.dir,'Trial.rpp')),'trial-direct')
  if (spans) {
    const dry = measureDeess(direct,bypass,spans,true,report)
    const wet = measureDeess(before,after,spans,false)
    // Pick the largest change in either direction, including an unexpected lift.
    const event = dry.events.reduce((a,b)=>Math.abs(a.reduction_db)>=Math.abs(b.reduction_db)?a:b)
    return {slot:index,direct:dry,wet,audition_frame:event.start_frame}
  }
  return {slot:index,estimated_crest_reduction_db:estimate,cue,
    direct:measureLeveling(direct,bypass,cue,report),wet:measureLeveling(before,after,cue),
    measured_recovery:measureRecovery(direct,bypass,before,after,original.mix,trial.mix,report)}
}

function levelingWindow({peak,recovery},frames) {
  const [start,end] = listeningWindow(recovery[0],frames)
  assert(peak[0]>=start && recovery[1]<=end,'Leveling cue outside comparison')
  return [start,end]
}

function compareBypass(job,trial,comparison,cards) {
  const deess = comparison.deess_check
  const measured = comparison.leveling_check?.measured_recovery
  const cue = comparison.leveling_check?.cue
  const frame = deess ? deess.audition_frame : cue.peak[0]
  const [start,end] = deess ? listeningWindow(frame,job.spec.frames) : levelingWindow(cue,job.spec.frames)
  const monitor = require('./compare.cjs')([path.join(job.dest,'mix.wav'),path.join(trial,'mix.wav'),
    path.join(trial,'listen'),String(start),String(end)])
  cards.push(monitor)
  const at = ((frame-start)/48000).toFixed(2)
  write(path.join(trial,'listen.txt'),[
    'Run listen/Compare.lua in an empty REAPER tab. Listen in context first.',
    deess ? 'Around '+at+' s in the excerpt, listen to the consonant and its neighboring vowels.' :
      'Around '+at+' s in the excerpt, compare the accent and the softer sound immediately after it.',
    deess ? 'Is the sharp edge softer without a lisp or a missing consonant? A tie is useful.' :
      'Does either take lose impact, hide the next syllable or pump? A tie is useful.',
    'Only the playback script applies the matching trims. Listening is pending.',
    'Record your choice in listen/rating.json before checking the order.',
    ...(measured ? ['After rating, compare the full projects at '+(measured.start_frame/48000).toFixed(2)+
      ' s from project start. Does the softer sound after the accent stay clear?'] : []),
    ''
  ].join('\n'))
  return {start_frame:start,end_frame_exclusive:end,residual_lu:monitor.residual_lu}
}

function preview(args) {
  const options = {}
  for (const key of ['trial-vocal-db','trial-section','trial-send','trial-bypass']) options[key] = { type:'string', multiple:true }
  for (const key of ['vocal','inst','out','profile','meek','bpm']) options[key] = { type: 'string' }
  for (const key of ['neutral','light','space','foundation','responsive','tone']) options[key] = { type: 'boolean' }
  const { values: v } = parseArgs({ args, options })
  const move = v['trial-vocal-db']
  const pick = v['trial-section']
  const trim = v['trial-send']
  const bypass = v['trial-bypass']
  if (bypass) assert(v.space && v.responsive && ['leveling','de_essing','low_mid'].includes(bypass[0]),
    'Use --space --responsive with --trial-bypass=leveling, de_essing or low_mid')
  if (trim) assert(v.space && ['room','echo'].includes(trim[0]),'Use --space with --trial-send=room or --trial-send=echo')
  if (move || pick || trim || bypass) assert([move,pick,trim,bypass].filter(Boolean).flat().length===1 && !v.neutral,
    'Choose one trial on a non-neutral mix')
  for (const key of ['vocal','inst','out','profile','meek']) assert(v[key], 'Missing --'+key)
  assert.equal(process.platform, 'win32', 'Requires Windows REAPER 7.76 x64')
  const profile = fs.realpathSync(v.profile)
  assert(/\\(aa-)?reaper-test\\reaper\.ini$/i.test(profile), 'Use a dedicated test profile')
  const meek = fs.realpathSync(v.meek)
  const dest = path.resolve(v.out)
  assert(!/["$\r\n]/.test(dest), 'Unsupported render directory')
  fs.mkdirSync(dest)
  const dir = path.join(dest,'session')
  const flags = ['neutral','light','space','foundation','responsive','tone'].filter(k => v[k]).map(k => '--'+k)
  if (v.bpm) flags.push('--bpm',v.bpm)
  const report = JSON.parse(run(meek, ['prepare','--vocal',path.resolve(v.vocal),'--inst',
    path.resolve(v.inst),'--out',dir,'--json',...flags]))
  const manifest = JSON.parse(read(path.join(dir,'manifest.json')))
  const spec = expectations(report,manifest)
  const level = move && trialLevel(report.plan,move[0])
  const section = pick && sectionTrial(report,pick[0])
  const send = trim && sendTrial(report,trim[0])
  const deess = bypass?.[0]==='de_essing'
  const eq = bypass?.[0]==='low_mid'
  const insert = bypass && (eq ? eqTrial(report) : deess ? deessTrial(report) : levelingTrial(report))
  if (insert) assert(spec.entry==='Space','A Space session with active returns is required')
  const host = part => launch(dir, profile, part)
  const script = spec.header + read(path.join(__dirname,'preview.lua'))
  write(path.join(dir,'inspect.lua'), script)
  host('inspect')
  const receipt = read(path.join(dir,'host.txt'))
  assert.equal(receipt,'7.76/x64 OK','Host readback failed. See session/host.txt')
  const state = JSON.parse(run(meek,['retained','--bundle',dir,'--snapshot',path.join(dir,'snapshot-1.json')]))
  assert(state.run===report.run && state.vocal==='kept' && state.instrumental==='kept' &&
    state.rides.every(r=>r.status==='kept'), 'Gain readback mismatch')
  checkEdits(state.edit_context)
  const shot = n => JSON.parse(read(path.join(dir,'snapshot-'+n+'.json')))
  const original = shot(1)
  assert(original.vocal?.static_fader===true && original.instrumental?.static_fader===true,
    'Original preview requires stopped playback and static faders')
  if (spec.entry==='Meek') assert.equal(state.fx,'unplanned')
  else assert(state.fx.variant===spec.entry && state.fx.stages.length>0 &&
    state.fx.stages.every(s=>s.status==='confirmed'), 'Native processing unavailable or changed')
  const link = insert && (!eq || insert.lift===null)
  const job = { dir, dest, meek, spec, host, receipt, processing:state.fx, link }
  const { evidence, pcm, mixDigest, projectDigest } = renderProject(job,spec.entry,'')
  const originalReport = JSON.stringify(evidence,null,2)+'\n'
  write(path.join(dest,'verified.json'),originalReport)
  if (move || section || send || insert) {
    // Finish the original first. A failed trial must leave a verified rollback.
    const trial = path.join(dest,'trial')
    fs.mkdirSync(trial)
    const rollback = path.join(dir,spec.entry+'.rpp')
    const saved = fs.readFileSync(rollback)
    const checkOriginal = () => assert(saved.equals(fs.readFileSync(rollback)),
      'Original project changed. Discard this preview and start again.')
    try {
      const setting = eq ? 'local trial_bypass=0\nlocal trial_eq=true\nlocal trial_lift='+(insert.lift===null?'nil':lua(insert.lift))
        : insert ? 'local trial_bypass='+lua(insert.index)
        : send ? 'local trial_send='+lua(send.index) : section
        ? 'local trial_section='+lua([section.start,section.end,section.delta,section.ramp])
        : 'local trial_db='+lua(level)
      write(path.join(dir,'trial.lua'), setting+'\n'+script)
      host('trial')
      const receipt = read(path.join(dir,'trial-host.txt'))
      assert.equal(receipt,'7.76/x64 OK','Trial failed. See session/trial-host.txt')
      let processing = job.processing
      if (insert) processing = (eq ? checkEqTrial : deess ? checkDeessTrial : checkLevelingTrial)(original,shot(2),processing,insert)
      else if (send) processing = checkSendTrial(original,shot(2),processing,send)
      else if (section) checkSectionTrial(original,shot(2))
      else checkTrial(original,shot(2),level)
      const alt = renderProject({...job,dest:trial,receipt,processing},'Trial','trial-')
      checkSamples(pcm.backing,alt.pcm.backing,1)
      const comparison = { rollback_project:spec.entry, original_vocal_db:report.plan.vocal_db,
        backing_identical:true, listening:'pending' }
      if (insert) {
        comparison.trial_bypass = bypass[0]
        if (eq) comparison.eq_check = verifyEq(job,receipt,processing,pcm,alt,insert,shot,report)
        else comparison[deess?'deess_check':'leveling_check'] = verifyBypass(job,receipt,pcm,alt.pcm,insert,report)
      } else {
        const delta = send ? -3 : section ? section.delta : Number(move[0])
        const curve = section && JSON.parse(read(path.join(dir,'section-curve.json')))
        const returns = section && spec.entry==='Space'
          ? checkSectionReturns(job,script,receipt,pcm.vocal,alt.pcm.vocal,section,curve) : null
        const sendCheck = send && verifySend(job,receipt,pcm,alt.pcm,send.role,report.space.evidence)
        const error = sendCheck ? sendCheck.peak_error : returns ? returns.peak_error : section
          ? checkSectionSamples(pcm.vocal,alt.pcm.vocal,section,curve)
          : checkSamples(pcm.vocal,alt.pcm.vocal,10**(delta/20))
        const change = send
          ? {trial_send:send.role,original_send_db:send.db,trial_send_db:send.target,send_check:sendCheck}
          : section
          ? {section_number:section.number, start_frame:section.start, end_frame:section.end, ramp_frames:section.ramp}
          : {trial_vocal_db:level}
        Object.assign(comparison,change,{change_db:delta,vocal_peak_error:error})
        if (returns) comparison.return_check = returns
      }
      checkOriginal()
      const cards = []
      if (eq) comparison.monitor = compareEq(job,trial,comparison.eq_check,cards)
      else if (insert) comparison.monitor = compareBypass(job,trial,comparison,cards)
      if (send) write(path.join(trial,'listen.txt'),sendNotes(comparison))
      const trialReport = JSON.stringify({...alt.evidence,comparison},null,2)+'\n'
      if (link) {
        const token = require('./preview-link.cjs').seal([originalReport,trialReport],[mixDigest,alt.mixDigest],cards)
        write(path.join(trial,'listen.sha256'),token+'\n')
        const projects = require('./preview-verdict.cjs').sealProjects(token,projectDigest,alt.projectDigest,manifest)
        write(path.join(trial,'projects.sha256'),projects+'\n')
      }
      write(path.join(trial,'verified.json'),trialReport)
      evidence.trial = comparison
    } catch (error) {
      checkOriginal()
      throw Error('Discard the trial and keep session/'+spec.entry+'.rpp. '+error.message)
    }
  }
  console.log(JSON.stringify(evidence))
  return {evidence,pcm}
}

function renderStem({dir,dest,spec,host,receipt},template,part,prefix='') {
  write(path.join(dir,prefix+part+'.rpp'),renderCopy(template,part,dest,spec,receipt))
  const file = path.join(dest,part+'.wav')
  assert(!fs.existsSync(file))
  host(prefix+part)
  assert(fs.existsSync(file),'Missing '+part+' print')
  const pcm = markPrint(file)
  assert.equal(pcm.length,spec.frames*8,'Unexpected print length')
  return pcm
}

function checkSectionReturns(job,script,trialReceipt,before,after,section,curve) {
  const {dir,dest,spec,host} = job
  const check = {...job,dest:path.join(dest,'trial','return-check')}
  fs.mkdirSync(check.dest)
  const direct = renderStem(check,read(path.join(dir,'Space.rpp')),'direct')
  const changed = renderStem({...check,receipt:trialReceipt},read(path.join(dir,'Trial.rpp')),'trial-direct')
  const direct_peak_error = checkSectionSamples(direct,changed,section,curve)

  // The sends see the post-fader signal. Render only its change through the
  // same linear returns so echoes of earlier words are never scaled twice.
  const difference = writeDifference(direct,changed,path.join(dir,'section-difference.wav'))
  markPrint(difference.file)
  write(path.join(dir,'delta.lua'),'local delta_frames='+lua(spec.frames)+'\n'+script)
  host('delta')
  const receipt = read(path.join(dir,'delta-host.txt'))
  assert.equal(receipt,'7.76/x64 OK','Return check failed. See session/delta-host.txt')
  const predicted = renderStem({...check,receipt},read(path.join(dir,'ReturnCheck.rpp')),'predicted')
  return {returns:spec.tracks-2,direct_peak_error,...checkWetChange(before,after,predicted,section)}
}

function renderProject(job,project,prefix) {
  const {dir,dest,meek,spec,processing} = job
  // Bind the bytes used for this render, before renderCopy rewrites settings.
  const raw = fs.readFileSync(path.join(dir,project+'.rpp'))
  const projectDigest = job.link ? createHash('sha256').update(raw).digest('hex') : undefined
  const template = raw.toString('utf8')
  const wav = part => path.join(dest,part+'.wav')
  const pcm = {}
  for (const part of parts) pcm[part] = renderStem(job,template,part,prefix)
  const check = JSON.parse(run(meek, ['verify-render', ...parts.flatMap(p => ['--'+p,wav(p)])]))
  assert(check.passed && check.frames === spec.frames, 'Unexpected render bounds')
  const tail = spawnSync('ffmpeg',['-nostdin','-v','error','-i',wav('vocal'),'-af',
    'atrim=start_sample='+(spec.frames-48000),'-f','f32le','-'],{windowsHide:true,timeout:60000})
  assert(tail.status === 0 && tail.stdout.length === 48000*8)
  let peak = 0
  for (let i=0; i<tail.stdout.length; i+=4) peak = Math.max(peak,Math.abs(tail.stdout.readFloatLE(i)))
  assert(peak <= 1e-5, 'Vocal decay still active')
  const evidence = { ...check, host:'7.76/x64', project, processing, extra_seconds:5,
    final_second_peak:peak, mix_true_peak_dbtp:truePeak(pcm.mix.file) }
  const mixDigest = job.link ? require('./listen.cjs').printDigest(wav('mix')) : undefined
  return { evidence, pcm, mixDigest, projectDigest }
}

module.exports = { eqTrial, checkEqTrial, measureEqCues, eqNotes, deessTrial, checkDeessTrial, levelingWindow, levelingTrial, checkLevelingTrial, sendNotes, sendTrial, checkSendTrial, sectionTrial, checkSectionTrial, checkEdits, expectations, renderCopy, renderProject, launch, preview, run }
if (require.main === module) {
  try { preview(process.argv.slice(2)) }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
