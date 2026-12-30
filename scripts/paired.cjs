// Compare the clocks of one manual-first pair. Never print private text.
const fs = require('node:fs')
const path = require('node:path')
const passages = ['verse','chorus','protected']
const clocks = ['file_prep','active_setup','setup_wait','active_edit','edit_wait','interruptions','export','import_elapsed']
const timesFor = run => run==='assisted' ? [...clocks,'cli_elapsed'] : clocks
const safeguards = ['manual_saved_first','same_inputs_and_monitoring','first_mix_preserved']
const problems = ['balance','phrase','tone','dynamics','sibilance','space','timing','other']
const blank = keys => Object.fromEntries(keys.map(k=>[k,null]))
class WorksheetError extends Error {}
const valid = (ok,message) => { if (!ok) throw new WorksheetError(message) }
const count = x => Number.isSafeInteger(x) && x>=0
const seconds = x => Number.isFinite(x) && x>=0 && x<=Number.MAX_SAFE_INTEGER/2
const text = x => typeof x==='string' && x.trim().length>0
const flag = x => typeof x==='boolean'
const sum = (a,b) => a===null || b===null ? null : a+b
const difference = (a,b) => a===null || b===null ? null : b-a

function template(run) {
  return {
    version:1,run,recording:null,mixer:null,host_version:null,material:null,prior_aa_exposure:null,
    frames_48000:Object.fromEntries(passages.map(k=>[k,[null,null]])),
    ready_for_creative_mixing:null,
    ...(run==='assisted' ? blank(safeguards) : {}),
    seconds:blank(timesFor(run)),
    repairs:null,reversed_edits:null,still_needs_work:null,
    remaining_repairs:null,publication_decision:null,publication_reason:null,
    first_repairs:Array.from({length:3},()=>blank(['elapsed','passage','problem','before','after','unit','kept','why'])),
    private_notes:null
  }
}

// Follow the template only. Extensions can contain unrelated field names.
function checkFieldNames(value,fields,run) {
  if (!value || typeof value!=='object' || !fields || typeof fields!=='object') return
  for (const key of Object.keys(value)) {
    const name=key.trim()
    if (!Object.hasOwn(fields,name)) continue
    valid(key===name,'Check whitespace in '+run+' worksheet field names')
    checkFieldNames(value[key],fields[name],run)
  }
}

function checkPassages(ranges,trials,sourceSets) {
  for (const [i,k] of passages.entries()) {
    const p=trials[i]
    valid(p.takes===3 && ranges.every(r=>r[k][0]===p.start_frame &&
      r[k][1]===p.end_frame_exclusive),'Check three-way comparison and range for '+k)
  }
  valid(sourceSets?.length===3 && sourceSets.every(text),
    'Missing source evidence. Regenerate all three comparisons from the same ordered prints and rate them again')
  valid(new Set(sourceSets).size===1,'Use the same three input prints in the same order for all passages')
  return sourceSets[0]
}

// Optional answers describe the edited version. Keep them out of the timing
// and listening eligibility checks and never forward the operator's reason.
function editedOutcome(x) {
  const {remaining_repairs:n,publication_decision:choice,publication_reason:reason}=x
  let remaining='unknown'
  if (n!=null) remaining=count(n) && (n>0)===x.still_needs_work ? n : 'invalid'
  let publication='unknown'
  if (choice!=null || reason!=null) {
    const conflict=choice==='publish' && (x.still_needs_work || remaining==='invalid')
    publication=['publish','hold','unsure'].includes(choice) && text(reason) && !conflict ? choice : 'invalid'
  }
  return {remaining,publication}
}

function pair(dir,folders=[],manualOnly=false) {
  const missing=[], conflicts=[]
  function read(run) {
    const file=path.join(dir,run+'.json')
    valid(fs.lstatSync(file).isFile(),'Check '+run+' worksheet')
    let x
    try {
      x=require('./listen.cjs').parseEvidence(fs.readFileSync(file,'utf8'),'Duplicate field')
    } catch {
      throw new WorksheetError('Check JSON syntax and duplicate fields in '+run+' worksheet')
    }
    const fields=template(run)
    checkFieldNames(x,fields,run)
    valid(x.version===1 && x.run===run,'Wrong '+run+' worksheet')
    function need(name,value,test) {
      if (value==null) missing.push(run+'.'+name)
      else valid(test(value),'Check '+run+'.'+name)
    }
    for (const k of ['recording','mixer','host_version']) need(k,x[k],text)
    need('material',x.material,v=>['reserved','familiar','generated'].includes(v))
    for (const k of ['prior_aa_exposure','still_needs_work']) need(k,x[k],flag)
    for (const k of ['ready_for_creative_mixing',...(run==='assisted'?safeguards:[])]) {
      need(k,x[k],flag)
      if (x[k]===false) conflicts.push(run+'.'+k)
    }
    // Enforce the same three distinct passages even when timing is checked
    // before any listening folders exist. Blank ranges are still incomplete.
    const seenRanges=new Set()
    for (const k of passages) {
      const range=x.frames_48000[k]
      valid(Array.isArray(range) && range.length===2,'Check '+run+'.'+k+' frame range')
      need(k+'.start',range[0],count)
      need(k+'.end',range[1],count)
      if (range.every(count)) {
        const length=range[1]-range[0]
        valid(length>=48000 && length<=48000*300,'Choose 1 to 300 seconds for '+run+'.'+k)
        const key=range.join(':')
        valid(!seenRanges.has(key),'Duplicate passage range in '+run+' worksheet')
        seenRanges.add(key)
      }
    }
    const times={}
    // A pasted assisted clock would otherwise lose its CLI reading silently.
    if (run==='manual') valid(x.seconds?.cli_elapsed==null,
      'Check manual.seconds.cli_elapsed. CLI timing belongs only on the assisted worksheet.')
    for (const k of timesFor(run)) {
      times[k]=x.seconds[k]??null
      need('seconds.'+k,times[k],seconds)
    }
    need('repairs',x.repairs,count)
    need('reversed_edits',x.reversed_edits,count)
    valid(Array.isArray(x.first_repairs) && x.first_repairs.length<=3,'Check '+run+'.first_repairs')
    const first=[]
    let previous=0
    for (let i=0;i<3;i++) {
      const fix=x.first_repairs[i], name='repair_'+(i+1)+'.'
      valid(fix==null || (typeof fix==='object' && !Array.isArray(fix)),'Check '+run+'.first_repairs')
      const started=fix && Object.keys(fields.first_repairs[i]).some(k=>fix[k]!=null)
      if (x.repairs!=null && i>=x.repairs) valid(!started,'Too many '+run+' repair entries')
      if (!started && i>=(x.repairs??0)) continue
      need(name+'elapsed',fix?.elapsed,seconds)
      if (fix?.elapsed!=null) {
        valid(fix.elapsed>=previous && (times.active_edit===null || fix.elapsed<=times.active_edit),
          'Check the order and elapsed editing time for '+run+'.'+name+'elapsed')
        previous=fix.elapsed
      }
      need(name+'passage',fix?.passage,v=>[...passages,'global'].includes(v))
      need(name+'problem',fix?.problem,v=>problems.includes(v))
      need(name+'kept',fix?.kept,flag)
      for (const k of ['before','after']) need(name+k,fix?.[k],v=>text(v)||Number.isFinite(v))
      for (const k of ['unit','why']) need(name+k,fix?.[k],text)
      first.push({order:i+1,elapsed:fix?.elapsed??null,passage:fix?.passage??null,problem:fix?.problem??null,kept:fix?.kept??null})
    }
    // Later edits can add reversals. Only explicit undos establish a minimum.
    const undone=first.filter(f=>f.kept===false).length
    if (x.reversed_edits!=null && x.reversed_edits<undone) conflicts.push(run+'.reversed_edits')
    // Import and CLI elapsed time can overlap either clock. Never add them twice.
    const summary = {
      seconds:times, active:sum(times.active_setup,times.active_edit), wait:sum(times.setup_wait,times.edit_wait),
      repairs:x.repairs??null, reversed_edits:x.reversed_edits??null,
      still_needs_work:x.still_needs_work??null, first_repairs:first
    }
    return { x,summary }
  }
  const {x:m,summary:manual}=read('manual')
  if (manualOnly) {
    const status=conflicts.length ? 'incomparable' : missing.length ? 'incomplete' :
      m.material==='reserved' && !m.prior_aa_exposure ? 'ready' : 'practice'
    return {status,missing,conflicts}
  }
  const {x:a,summary:assisted}=read('assisted')
  for (const k of ['recording','mixer','host_version','material','prior_aa_exposure']) {
    if (m[k]!=null && a[k]!=null && m[k]!==a[k]) conflicts.push(k)
  }
  for (const k of passages) {
    const other=a.frames_48000[k]
    if (m.frames_48000[k].some((v,i)=>v!=null && other[i]!=null && v!==other[i])) conflicts.push(k)
  }
  // A listener's preference is independent of speed. Do not read any order key.
  const ranges=[m.frames_48000,a.frames_48000]
  let listening=null
  if (folders.length) {
    valid(folders.length===3,'Supply verse, chorus and protected comparison folders together')
    const review=require('./listen.cjs').review(folders,false,(trials,sets)=>checkPassages(ranges,trials,sets))
    listening=review.status
  }
  const status = conflicts.length ? 'incomparable' : missing.length ? 'incomplete' : 'paired'
  let delta = null
  if (status==='paired') {
    delta = {}
    for (const k of ['active','wait','repairs','reversed_edits']) delta[k]=difference(manual[k],assisted[k])
    // Decimal clock splits can sum a couple of ulps apart. Resolve only
    // noise on the two summed clocks, capped below any microsecond change.
    for (const k of ['active','wait']) {
      const tolerance=Math.min(1e-9,3*Number.EPSILON*Math.max(manual[k],assisted[k]))
      if (Math.abs(delta[k])<=tolerance) delta[k]=0
    }
    const percent=manual.active>0 ? delta.active/manual.active*100 : null
    delta.active_percent=Number.isFinite(percent)?percent:null
    delta.seconds=Object.fromEntries(clocks.map(k=>[k,difference(manual.seconds[k],assisted.seconds[k])]))
  }
  // Keep identifiers internal.
  const keys=[...new Set([m.recording,a.recording].filter(text).map(k=>k.trim().toLowerCase()))]
  const report={status,missing,conflicts,material:m.material??null,prior_aa_exposure:m.prior_aa_exposure??null,
    manual,assisted,assisted_minus_manual:delta,listening}
  return {keys,report,ranges,edited:{manual:editedOutcome(m),assisted:editedOutcome(a)}}
}

// A raw snapshot saved in a report slot can also record an explicit stop.
const reportsStop=x=>x?.status==='import_stopped' || (x!=null && Object.hasOwn(x,'import_stopped'))
function captureId(c) {
  const valid=typeof c?.id==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(c.id) &&
    /[1-9a-f]/i.test(c.id) && Number.isSafeInteger(c.unix_s) && c.unix_s>0
  return valid?c.id.toLowerCase():null
}

// Neither endpoint is required. Only the retained study checks the bundle
// and distinguishes one reused capture within a folder from two observations.
function retainedEvidence(dir) {
  let stopped=false, run
  const captures=new Set()
  for (const file of ['retained-before.json','retained-after.json']) {
    const name=path.join(dir,file)
    try {
      const stat=fs.lstatSync(name,{throwIfNoEntry:false})
      if (!stat) continue
      valid(stat.isFile(),'Expected a regular report')
      const raw=fs.readFileSync(name,'utf8').replace(/^\uFEFF/,'')
      const x=require('./listen.cjs').parseEvidence(raw,'Duplicate field')
      valid(text(x.run) && (!run || run===x.run),'Check retained run')
      run=x.run
      valid(!Object.hasOwn(x,'status') || x.status==='import_stopped','Check retained status')
      if (reportsStop(x)) stopped=true
      const id=captureId(x.capture)
      if (id) captures.add(id)
    } catch {
      throw new WorksheetError('Check retained reports, run IDs and status in the worksheet folder')
    }
  }
  return {stopped,run,captures}
}

function check(dir,folders=[]) {
  const {report}=pair(dir,folders)
  if (retainedEvidence(dir).stopped) {
    report.conflicts.push('assisted.import_stopped')
    report.status='incomparable'
    report.assisted_minus_manual=null
  }
  return report
}

function sortedMedian(values,start=0,end=values.length) {
  const n=end-start, i=start+Math.floor(n/2)
  if (!n) return null
  if (n%2) return values[i]
  const a=values[i-1], b=values[i]
  // Two finite percentages can overflow when added.
  return Number.isFinite(a+b)?(a+b)/2:a/2+b/2
}

function distribution(values) {
  values.sort((a,b)=>a-b)
  return {median:sortedMedian(values),minimum:values[0]??null,maximum:values.at(-1)??null}
}

function cohort(dirs) {
  const pairs=dirs.map(dir=>pair(dir))
  const excluded={duplicate:0,incomplete:0,incomparable:0,generated:0,familiar:0,prior_exposure:0}
  const seen=new Map()
  // A second use of the same song, even on an incomplete or previously
  // exposed sheet, cannot be selected away by choosing a more favorable run.
  for (const {keys} of pairs) for (const k of keys) seen.set(k,(seen.get(k)??0)+1)
  const included=[]
  for (const [index,{keys,report:r,ranges,edited}] of pairs.entries()) {
    if (keys.some(k=>seen.get(k)>1)) excluded.duplicate++
    else if (r.status!=='paired') excluded[r.status]++
    else if (r.material!=='reserved') excluded[r.material]++
    else if (r.prior_aa_exposure) excluded.prior_exposure++
    else included.push({index,report:r,ranges,edited})
  }
  // Only worksheet-eligible folders can conflict. Never select a winner
  // when the same run or snapshot is offered under different codes.
  const runs=new Set(), captures=new Set()
  const completed=included.filter(({index})=>{
    const evidence=retainedEvidence(dirs[index])
    if (evidence.run) {
      valid(!runs.has(evidence.run),'Repeated retained run across recordings')
      runs.add(evidence.run)
    }
    for (const id of evidence.captures) {
      valid(!captures.has(id),'Repeated capture across recordings')
      captures.add(id)
    }
    return !evidence.stopped
  })
  return {included,excluded,completed}
}

function changeStats(values) {
  return {...distribution(values),fewer:values.filter(x=>x<0).length,
    same:values.filter(x=>x===0).length,more:values.filter(x=>x>0).length}
}

function activePercent(reports) {
  const values=reports.map(r=>r.assisted_minus_manual.active_percent).filter(Number.isFinite)
  const zero_manual=reports.filter(r=>r.manual.active===0).length
  const pairs=values.length, stats=changeStats(values) // sorts once in place
  // Dropping the largest gives the lowest possible median and vice versa.
  const leave_one_out_median={
    minimum:pairs<2?null:sortedMedian(values,0,pairs-1),
    maximum:pairs<2?null:sortedMedian(values,1,pairs)
  }
  return {pairs,zero_manual,unrepresentable:reports.length-zero_manual-pairs,...stats,leave_one_out_median}
}

function firstRepair(reports) {
  const counts=()=>Object.fromEntries(problems.map(p=>[p,{kept:0,undone:0}]))
  const manual=counts(), assisted=counts()
  const occurrence={manual_only:0,assisted_only:0,both:0,neither:0}
  const elapsed=[]
  for (const report of reports) {
    // A tied clock still has a worksheet order. No repair has no elapsed time.
    const m=report.manual.first_repairs[0], a=report.assisted.first_repairs[0]
    if (m) manual[m.problem][m.kept?'kept':'undone']++
    if (a) assisted[a.problem][a.kept?'kept':'undone']++
    if (m && a) {
      occurrence.both++
      elapsed.push(difference(m.elapsed,a.elapsed))
    } else if (m) occurrence.manual_only++
    else if (a) occurrence.assisted_only++
    else occurrence.neither++
  }
  return {occurrence,manual,assisted,elapsed_change_seconds:changeStats(elapsed)}
}

function editedOutcomes(completed) {
  function arm(run) {
    const remaining_repairs={known:0,unknown:0,invalid:0,zero:0,total:0}
    const publication={known:0,unknown:0,invalid:0,publish:0,hold:0,unsure:0}
    for (const {edited} of completed) {
      const {remaining,publication:choice}=edited[run]
      if (count(remaining)) {
        remaining_repairs.known++
        remaining_repairs.total+=remaining
        if (remaining===0) remaining_repairs.zero++
      } else remaining_repairs[remaining]++
      publication[choice]++
    }
    if (!remaining_repairs.known || !count(remaining_repairs.total)) remaining_repairs.total=null
    publication.known=publication.publish+publication.hold+publication.unsure
    return {remaining_repairs,publication}
  }
  const paired_remaining={pairs:0,fewer:0,same:0,more:0}
  for (const {edited:{manual,assisted}} of completed) {
    if (!count(manual.remaining) || !count(assisted.remaining)) continue
    paired_remaining.pairs++
    const delta=assisted.remaining-manual.remaining
    paired_remaining[delta<0?'fewer':delta>0?'more':'same']++
  }
  return {manual:arm('manual'),assisted:arm('assisted'),paired_remaining}
}

function summarize(dirs) {
  const {included,excluded,completed}=cohort(dirs)
  const reports=completed.map(p=>p.report)
  const timing={included:reports.length,import_stopped:included.length-reports.length}
  const changes={}
  for (const name of ['active','wait','repairs','reversed_edits',...clocks]) {
    const values=reports.map(({assisted_minus_manual:d})=>d[name]??d.seconds[name])
    changes[name]=changeStats(values)
  }
  const early_repairs={}
  function outcomes() {
    return {kept_only:0,undone_only:0,mixed:0}
  }
  function record(counts,fixes) {
    if (!fixes.length) return
    if (fixes.every(f=>f.kept)) counts.kept_only++
    else if (fixes.some(f=>f.kept)) counts.mixed++
    else counts.undone_only++
  }
  for (const problem of problems) {
    const counts={manual_only:0,both:0,assisted_only:0,neither:0,manual:outcomes(),assisted:outcomes()}
    for (const {manual,assisted} of reports) {
      const matches=run=>run.first_repairs.filter(f=>f.problem===problem)
      const m=matches(manual), a=matches(assisted)
      if (m.length && a.length) counts.both++
      else if (m.length) counts.manual_only++
      else if (a.length) counts.assisted_only++
      else counts.neither++
      record(counts.manual,m)
      record(counts.assisted,a)
    }
    counts.manual_kept=counts.manual.kept_only+counts.manual.mixed
    counts.assisted_kept=counts.assisted.kept_only+counts.assisted.mixed
    early_repairs[problem]=counts
  }
  const most=Math.max(...problems.map(p=>early_repairs[p].assisted_kept))
  const repeated=most<2 ? [] : problems.filter(p=>early_repairs[p].assisted_kept===most)
  return {
    submitted:dirs.length,eligible:included.length,excluded,timing,changes,
    active_percent:activePercent(reports),
    assisted_cli_seconds:distribution(reports.map(r=>r.assisted.seconds.cli_elapsed)),
    first_repair:firstRepair(reports),early_repairs,most_repeated_kept_assisted:repeated,
    edited_outcomes:editedOutcomes(completed),
    runs_over_three_repairs:{
      manual:reports.filter(r=>r.manual.repairs>3).length,
      assisted:reports.filter(r=>r.assisted.repairs>3).length
    },
    still_needs_work:{
      manual:reports.filter(r=>r.manual.still_needs_work).length,
      assisted:reports.filter(r=>r.assisted.still_needs_work).length,
      assisted_only:reports.filter(r=>r.assisted.still_needs_work&&!r.manual.still_needs_work).length
    },
    listening:null,
    limitations:[
      'Timing and repair counts use timing.included. Without retained reports, completion is self-reported.',
      'Timing changes are assisted minus manual. Manual-first practice may affect them.',
      'Positive active percentages mean AA took longer. One pair describes one song. A 10% shift is directional only.',
      'First repair times compare only recordings with repairs in both runs. The problems can differ.',
      'Repeated repairs cover only the first three per run. A kept repair is a mixer edit.',
      'Kept counts include mixed outcomes. Check each category before prioritizing a change.',
      'These worksheets cannot establish a listening preference or verify retained AA settings.'
    ]
  }
}

// Both sheets already match the linked passages. Ends are exclusive and a
// protected line can deliberately sit inside either range.
function verseChorusOverlap(included) {
  let overlapping_recordings=0, maximum_fraction_of_shorter=0
  for (const {ranges} of included) {
    const {verse:[v0,v1],chorus:[c0,c1]}=ranges[0]
    const shared=Math.min(v1,c1)-Math.max(v0,c0)
    if (shared<=0) continue
    overlapping_recordings++
    maximum_fraction_of_shorter=Math.max(maximum_fraction_of_shorter,shared/Math.min(v1-v0,c1-c0))
  }
  return {recordings:included.length,overlapping_recordings,maximum_fraction_of_shorter}
}

function reviewPairs(args) {
  valid(args.length%4===0 && args.every(text),'Supply groups of PAIR VERSE CHORUS PROTECTED')
  const dirs=args.filter((_,i)=>i%4===0)
  const {included,excluded,completed}=cohort(dirs)
  const input_roles=['neutral','manual','aa']
  const result={
    submitted:dirs.length,eligible:included.length,excluded,input_roles,
    status:included.length?'pending':'empty',overall:null,by_passage:null,
    limitations:[
      'Assumes input 1 neutral, 2 manual, 3 AA. Consistent prints cannot verify those roles or link a recording to its worksheet.',
      'Counts describe rated passages. Each recording contributes three related passages.'
    ]
  }
  if (!included.length) return result
  valid(completed.length===included.length,'Resolve stopped imports before revealing listening results')
  const folders=included.flatMap(({index})=>args.slice(index*4+1,index*4+4))
  const {review}=require('./listen.cjs')
  // Validate the entire cohort before reading any key, including duplicate
  // comparisons across recordings. Overlap is allowed, identical ranges are not.
  function validate(trials,sourceSets) {
    const seen=new Set()
    for (const [i,{ranges}] of included.entries()) {
      const group=items=>items?.slice(3*i,3*i+3)
      const source=checkPassages(ranges,group(trials),group(sourceSets))
      valid(!seen.has(source),'The same input prints appear under multiple recording codes')
      seen.add(source)
    }
  }
  // Fresh orders and retagged prints can still repeat all nine excerpts.
  // Compare whole groups only. A shared passage alone is legitimate.
  function validateClips(sets) {
    const seen=new Set()
    for (let i=0;i<sets.length;i+=3) {
      const group=sets.slice(i,i+3).sort().join(':')
      valid(!seen.has(group),'The same playback clips appear under multiple recording codes')
      seen.add(group)
    }
  }
  const opened=review(folders,true,validate,included.length>1?validateClips:undefined)
  if (opened.status!=='revealed') return result
  function pairCounts() {
    return {aa_only:0,other_only:0,both:0,neither:0}
  }
  function counts() {
    return {recordings:included.length,passages:0,preferred:{neutral:0,manual:0,aa:0,tie:0,unsure:0},
      damage:{neutral:0,manual:0,aa:0},aa_only_damage:0,
      damage_pairs:{neutral:pairCounts(),manual:pairCounts()}}
  }
  const overall=counts(), by_passage=Object.fromEntries(passages.map(k=>[k,counts()]))
  for (const [i,{preferred_input,damaged_inputs}] of opened.passages.entries()) {
    const choice=typeof preferred_input==='number'?input_roles[preferred_input-1]:preferred_input
    for (const group of [overall,by_passage[passages[i%3]]]) {
      group.passages++
      group.preferred[choice]++
      for (const n of damaged_inputs) group.damage[input_roles[n-1]]++
      const aa=damaged_inputs.includes(3)
      if (aa && damaged_inputs.length===1) group.aa_only_damage++
      // Compare the same passage in each pair, independent of the third flag.
      for (const n of [1,2]) {
        const other=damaged_inputs.includes(n)
        const outcome=aa ? (other?'both':'aa_only') : (other?'other_only':'neither')
        group.damage_pairs[input_roles[n-1]][outcome]++
      }
    }
  }
  return {...result,status:'reviewed',overall,by_passage,verse_chorus_overlap:verseChorusOverlap(included)}
}

function prepare(dir,args) {
  const names=['neutral','manual','aa','out']
  const options=Object.fromEntries(names.map(k=>[k,{type:'string',multiple:true}]))
  let values
  try { values=require('node:util').parseArgs({args,options}).values }
  catch { throw new WorksheetError('Check prepare flags') }
  valid(names.every(k=>values[k]?.length===1 && text(values[k][0])),
    'Supply --neutral WAV --manual WAV --aa WAV --out NEW_FOLDER once each')
  const {report,ranges}=pair(dir)
  valid(!retainedEvidence(dir).stopped,'Resolve stopped import before playback')
  valid(!report.conflicts.length && safeguards.every(k=>!report.missing.includes('assisted.'+k)),
    'Resolve worksheet conflicts and confirm assisted safeguards before playback')
  valid(ranges.every(r=>passages.every(k=>r[k].every(count))),'Complete both passage lists')
  const out=path.resolve(values.out[0])
  valid(!fs.existsSync(out),'Choose a new playback folder')
  const jobs=passages.map(k=>({out:path.join(out,k),start:ranges[0][k][0],end:ranges[0][k][1]}))
  try {
    require('./compare.cjs').batch(names.slice(0,3).map(k=>values[k][0]),jobs,
      ()=>fs.mkdirSync(out,{mode:0o700}))
    const result=require('./listen.cjs').review(jobs.map(j=>j.out),false,
      (trials,sets)=>checkPassages(ranges,trials,sets))
    valid(result.status==='pending','Expected blank cards')
  } catch {
    throw new WorksheetError('Check distinct stereo 48 kHz WAVs, passage coverage, levels, FFmpeg and output. Ignore partial folders and retry in a new one')
  }
  return {status:'prepared',passages}
}

function main([action,dir,...extra]) {
  if (action==='manual' && text(dir) && !extra.length) return pair(dir,[],true)
  if (action==='prepare' && text(dir)) return prepare(dir,extra)
  if (action==='review') return reviewPairs([dir,...extra])
  if (action==='summarize' && [dir,...extra].every(text)) return summarize([dir,...extra])
  valid(dir && (action==='check' || (action==='init' && !extra.length)),
    'Use init FOLDER, manual FOLDER, prepare FOLDER --neutral WAV --manual WAV --aa WAV --out NEW_FOLDER or check FOLDER [VERSE CHORUS PROTECTED] or summarize FOLDER [FOLDER ...] or review PAIR VERSE CHORUS PROTECTED [...]')
  if (action==='check') return check(dir,extra)
  fs.mkdirSync(dir,{mode:0o700})
  for (const run of ['manual','assisted']) fs.writeFileSync(path.join(dir,run+'.json'),JSON.stringify(template(run),null,2)+'\n',{flag:'wx',mode:0o600})
  return {status:'created',first:'Save manual.json before hearing AA. Then fill assisted.json.',passages:[...passages,'global'],problems}
}
module.exports = {template,check,main,reportsStop,captureId}
if (require.main===module) {
  try { console.log(JSON.stringify({ok:true,...main(process.argv.slice(2))})) }
  catch (e) {
    const error=e instanceof WorksheetError ? e.message : 'Check folder, worksheets and comparison files'
    console.log(JSON.stringify({ok:false,error}))
    process.exitCode=1
  }
}
