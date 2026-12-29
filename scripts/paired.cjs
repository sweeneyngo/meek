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
    first_repairs:Array.from({length:3},()=>blank(['elapsed','passage','problem','before','after','unit','kept','why'])),
    private_notes:null
  }
}

function check(dir,folders=[]) {
  const missing=[], conflicts=[]
  function read(run) {
    const file=path.join(dir,run+'.json')
    valid(fs.lstatSync(file).isFile(),'Check '+run+' worksheet')
    const x=JSON.parse(fs.readFileSync(file,'utf8'))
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
    for (const k of passages) {
      const range=x.frames_48000[k]
      valid(Array.isArray(range) && range.length===2,'Check '+run+'.'+k+' frame range')
      need(k+'.start',range[0],count)
      need(k+'.end',range[1],count)
      if (range.every(count)) {
        const length=range[1]-range[0]
        valid(length>=48000 && length<=48000*300,'Choose 1 to 300 seconds for '+run+'.'+k)
      }
    }
    const times={}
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
      const started=fix && Object.values(fix).some(v=>v!=null)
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
    // Import and CLI elapsed time can overlap either clock. Never add them twice.
    const summary = {
      seconds:times, active:sum(times.active_setup,times.active_edit), wait:sum(times.setup_wait,times.edit_wait),
      repairs:x.repairs??null, reversed_edits:x.reversed_edits??null,
      still_needs_work:x.still_needs_work??null, first_repairs:first
    }
    return { x,summary }
  }
  const {x:m,summary:manual}=read('manual'), {x:a,summary:assisted}=read('assisted')
  for (const k of ['recording','mixer','host_version','material','prior_aa_exposure']) {
    if (m[k]!=null && a[k]!=null && m[k]!==a[k]) conflicts.push(k)
  }
  for (const k of passages) {
    const other=a.frames_48000[k]
    if (m.frames_48000[k].some((v,i)=>v!=null && other[i]!=null && v!==other[i])) conflicts.push(k)
  }
  // A listener's preference is independent of speed. Do not read any order key.
  let listening=null
  if (folders.length) {
    valid(folders.length===3,'Supply verse, chorus and protected comparison folders together')
    const review=require('./listen.cjs').review(folders)
    for (const [i,k] of passages.entries()) {
      const p=review.passages[i]
      valid(p.takes===3 && [m,a].every(x=>x.frames_48000[k][0]===p.start_frame &&
        x.frames_48000[k][1]===p.end_frame_exclusive),'Check three-way comparison and range for '+k)
    }
    listening=review.status
  }
  const status = conflicts.length ? 'incomparable' : missing.length ? 'incomplete' : 'paired'
  let delta = null
  if (status==='paired') {
    delta = {}
    for (const k of ['active','wait','repairs','reversed_edits']) delta[k]=difference(manual[k],assisted[k])
    delta.seconds=Object.fromEntries(clocks.map(k=>[k,difference(manual.seconds[k],assisted.seconds[k])]))
  }
  return {status,missing,conflicts,material:m.material??null,prior_aa_exposure:m.prior_aa_exposure??null,
    manual,assisted,assisted_minus_manual:delta,listening}
}

function main([action,dir,...extra]) {
  valid(dir && (action==='check' || (action==='init' && !extra.length)),
    'Use init FOLDER or check FOLDER [VERSE CHORUS PROTECTED]')
  if (action==='check') return check(dir,extra)
  fs.mkdirSync(dir,{mode:0o700})
  for (const run of ['manual','assisted']) fs.writeFileSync(path.join(dir,run+'.json'),JSON.stringify(template(run),null,2)+'\n',{flag:'wx',mode:0o600})
  return {status:'created',first:'Save manual.json before hearing AA. Then fill assisted.json.',passages:[...passages,'global'],problems}
}
module.exports = {template,check,main}
if (require.main===module) {
  try { console.log(JSON.stringify({ok:true,...main(process.argv.slice(2))})) }
  catch (e) {
    const error=e instanceof WorksheetError ? e.message : 'Check folder, worksheets and comparison files'
    console.log(JSON.stringify({ok:false,error}))
    process.exitCode=1
  }
}
