const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {template,check,main} = require('./paired.cjs')

// Synthetic worksheet values only. Each passage spans exactly ten seconds.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'aa-paired-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const dir = path.join(root,'private-session')
  main(['init',dir])
  const file = run=>path.join(dir,run+'.json')
  function sheet(run) {
    const x = template(run)
    assert.deepEqual(JSON.parse(fs.readFileSync(file(run),'utf8')),x)
    for (const k of Object.keys(x.seconds)) x.seconds[k]=0
    if (run==='assisted') x.manual_saved_first=x.first_mix_preserved=x.same_inputs_and_monitoring=true
    return Object.assign(x,{recording:'private-song',mixer:'private-person',host_version:'7.76',
      material:'generated',prior_aa_exposure:false,ready_for_creative_mixing:true,still_needs_work:false,
      frames_48000:{verse:[0,480000],chorus:[480000,960000],protected:[960000,1440000]},
      repairs:0,reversed_edits:0,private_notes:'private-note'})
  }
  const manual=sheet('manual'), assisted=sheet('assisted')
  function run() {
    for (const x of [manual,assisted]) fs.writeFileSync(file(x.run),JSON.stringify(x))
    const result=check(dir)
    assert(!JSON.stringify(result).includes('private-'))
    if (result.status!=='paired') assert.equal(result.assisted_minus_manual,null)
    return result
  }
  return {dir,manual,assisted,run}
}

test('initialization preserves edits, zero counts as measured and null stays incomplete',t=>{
  const {dir,manual,run}=fixture(t)
  assert.equal(check(dir).status,'incomplete')
  const complete=run()
  assert.equal(complete.status,'paired')
  assert.equal(complete.assisted_minus_manual.active,0)
  assert.throws(()=>main(['init',dir]))
  for (const name of ['manual','assisted']) assert.equal(JSON.parse(fs.readFileSync(path.join(dir,name+'.json'))).private_notes,'private-note')
  manual.seconds.active_setup=null
  assert.equal(run().status,'incomplete')
  manual.seconds.active_setup=0
  delete manual.repairs
  assert.equal(run().status,'incomplete')
})

test('a pasted assisted clock cannot silently replace manual timing',t=>{
  const {dir,manual,assisted,run}=fixture(t)
  manual.material=assisted.material='reserved'
  Object.assign(manual.seconds,{active_setup:30,active_edit:3})
  Object.assign(assisted.seconds,{active_setup:22,active_edit:1,cli_elapsed:6})
  const original=manual.seconds
  assert.equal(run().assisted_minus_manual.active,-10)
  // The wrong 10-second clock would reverse the comparison to +13 seconds.
  for (const cli_elapsed of [6,0,false,'private-sentinel']) {
    manual.seconds={...assisted.seconds,active_setup:9,cli_elapsed}
    const mismatch={message:'Check manual.seconds.cli_elapsed. CLI timing belongs only on the assisted worksheet.'}
    assert.throws(run,mismatch)
    assert.throws(()=>main(['manual',dir]),mismatch)
    assert.throws(()=>main(['summarize',dir]),mismatch)
  }
  manual.seconds={...original,cli_elapsed:null}
  assert.equal(run().status,'paired')
  assert.equal(main(['manual',dir]).status,'ready')
  const summary=main(['summarize',dir])
  assert.equal(summary.changes.active.median,-10)
  assert.equal(summary.assisted_cli_seconds.median,6)
  delete manual.seconds.cli_elapsed
  run()
  assert.deepEqual(main(['summarize',dir]),summary)
})

test('ordered first repairs and assisted-minus-manual deltas separate active work from runtime',t=>{
  const {manual,assisted,run}=fixture(t)
  Object.assign(manual.seconds,{active_setup:10,active_edit:60,setup_wait:2,edit_wait:8})
  Object.assign(assisted.seconds,{active_setup:12,active_edit:30,setup_wait:4,edit_wait:9,
    cli_elapsed:250,import_elapsed:100,file_prep:45,export:70,interruptions:15})
  manual.repairs=4
  manual.reversed_edits=1
  assert.equal(run().status,'incomplete')
  manual.first_repairs=[5,15,30].map((elapsed,i)=>({elapsed,passage:'verse',problem:'balance',
    before:'private-before',after:'private-after',unit:'private-unit',why:'private-reason',kept:i!==1}))
  const result=run()
  assert.equal(result.status,'paired')
  assert.deepEqual(result.manual.first_repairs.map(f=>f.elapsed),[5,15,30])
  const delta=result.assisted_minus_manual
  assert.deepEqual([delta.active,delta.wait,delta.repairs,delta.reversed_edits],[-28,3,-4,-1])
  assert.equal(delta.seconds.active_edit,-30)
  assert(!Object.hasOwn(delta.seconds,'cli_elapsed'))
  manual.first_repairs[2].why=null
  assert.equal(run().status,'incomplete')
  manual.first_repairs[2].why='private-reason'
  for (const elapsed of [14,61]) {
    manual.first_repairs[2].elapsed=elapsed
    assert.throws(run)
  }
})

test('an understated reversal total cannot turn more assisted undos into fewer',t=>{
  const {dir,manual,assisted,run}=fixture(t)
  for (const x of [manual,assisted]) {
    x.material='reserved'
    x.seconds.active_edit=3
    x.repairs=3
    x.first_repairs=[false,true,x===manual].map((kept,i)=>({
      elapsed:i+1,passage:'verse',problem:'balance',before:0,after:1,unit:'dB',why:'private-fix',kept
    }))
  }
  manual.reversed_edits=1
  // Zero would imply -1 instead of +1. One would hide the change as a tie.
  for (const total of [0,1]) {
    assisted.reversed_edits=total
    const result=run()
    assert.equal(result.status,'incomparable')
    assert.deepEqual(result.conflicts,['assisted.reversed_edits'])
    const summary=main(['summarize',dir])
    assert.equal(summary.excluded.incomparable,1)
    assert.equal(summary.changes.reversed_edits.median,null)
    assert.equal(main(['review',dir,'v','c','p']).status,'empty')
  }
  assisted.reversed_edits=2
  assert.equal(run().assisted_minus_manual.reversed_edits,1)
  assert.equal(main(['summarize',dir]).changes.reversed_edits.median,1)
  manual.reversed_edits=0
  assert.deepEqual(run().conflicts,['manual.reversed_edits'])
  assert.equal(main(['manual',dir]).status,'incomparable')
})

test('logged undos set only a lower bound and leave unknowns incomplete',t=>{
  const {assisted,run}=fixture(t)
  assisted.repairs=4
  assisted.first_repairs=[false,true,true].map(kept=>({
    elapsed:0,passage:'global',problem:'tone',before:0,after:1,unit:'dB',why:'private-fix',kept
  }))
  assisted.reversed_edits=2 // The fourth repair was also undone.
  assert.equal(run().status,'paired')
  assisted.reversed_edits=null
  const missing=run()
  assert.equal(missing.status,'incomplete')
  assert.equal(missing.assisted.reversed_edits,null)
  assisted.reversed_edits=1
  assisted.first_repairs[1].kept=null
  assert.equal(run().status,'incomplete')
})

test('incompatible sessions never receive deltas, including unequal prior exposure',t=>{
  const {manual,assisted,run}=fixture(t)
  for (const [key,value] of Object.entries({recording:'private-other',mixer:'private-other',host_version:'7.77',
    prior_aa_exposure:true,same_inputs_and_monitoring:false,manual_saved_first:false,first_mix_preserved:false})) {
    const old=assisted[key]
    assisted[key]=value
    assert.equal(run().status,'incomparable',key)
    assisted[key]=old
  }
  manual.prior_aa_exposure=assisted.prior_aa_exposure=true
  assert.equal(run().status,'paired')
  assisted.frames_48000.protected=[960001,1440001]
  assert.equal(run().status,'incomparable')
})

test('three-way comparisons must fit the worksheet ranges and remain blind',t=>{
  const {dir,manual,assisted,run}=fixture(t)
  const compare = require('./compare.cjs')
  const input=path.join(dir,'synthetic.wav')
  const {execFileSync}=require('node:child_process')
  execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
    'sine=frequency=330:sample_rate=48000:duration=3','-ac','2','-c:a','pcm_f32le',input],
  {windowsHide:true,timeout:15000})
  const ranges={verse:[0,48000],chorus:[48000,96000],protected:[96000,144000]}
  manual.frames_48000=assisted.frames_48000=ranges
  run()
  const folders=Object.entries(ranges).map(([name,[a,b]])=>{
    const out=path.join(dir,name)
    compare([input,input,input,out,String(a),String(b)])
    fs.renameSync(path.join(out,'reveal.json'),path.join(out,'hidden'))
    return out
  })
  assert.equal(check(dir).listening,null)
  const report=check(dir,folders)
  assert.equal(report.status,'paired')
  assert.equal(report.listening,'pending')
  assert.throws(()=>check(dir,folders.slice(0,2)))
  assert.throws(()=>check(dir,[...folders].reverse()))
  const two=path.join(dir,'two')
  compare([input,input,two,'0','48000'])
  assert.throws(()=>check(dir,[two,...folders.slice(1)]))
})

test('manual readiness reads only the first sheet and never discloses codes',t=>{
  const {dir,manual}=fixture(t)
  fs.writeFileSync(path.join(dir,'assisted.json'),'invalid')
  const inspect=()=>main(['manual',dir])
  assert.equal(inspect().status,'incomplete')
  const status=patch=>{
    fs.writeFileSync(path.join(dir,'manual.json'),JSON.stringify(Object.assign(manual,patch)))
    const result=inspect()
    assert.doesNotMatch(JSON.stringify(result),/private|assisted/)
    return result.status
  }
  assert.equal(status({}),'practice')
  assert.equal(status({material:'familiar'}),'practice')
  assert.equal(status({material:'reserved',prior_aa_exposure:true}),'practice')
  assert.equal(status({prior_aa_exposure:false}),'ready')
  assert.equal(status({ready_for_creative_mixing:false}),'incomparable')
})

function preparation(t) {
  const pair=fixture(t)
  const {dir,manual,assisted}=pair
  for (const sheet of [manual,assisted]) {
    sheet.frames_48000={verse:[0,48000],chorus:[48000,96000],protected:[96000,144000]}
  }
  function tone(hz,frames=144000) {
    const file=path.join(dir,'private-'+hz+'.wav')
    const bytes=Buffer.alloc(44+frames*8)
    bytes.write('RIFF')
    bytes.writeUInt32LE(bytes.length-8,4)
    bytes.write('WAVEfmt ',8)
    bytes.writeUInt32LE(16,16)
    bytes.writeUInt16LE(3,20)
    bytes.writeUInt16LE(2,22)
    bytes.writeUInt32LE(48000,24)
    bytes.writeUInt32LE(48000*8,28)
    bytes.writeUInt16LE(8,32)
    bytes.writeUInt16LE(32,34)
    bytes.write('data',36)
    bytes.writeUInt32LE(frames*8,40)
    for (let i=0;i<frames;i++) {
      const value=.08*Math.sin(2*Math.PI*hz*i/48000)
      bytes.writeFloatLE(value,44+i*8)
      bytes.writeFloatLE(value,48+i*8)
    }
    fs.writeFileSync(file,bytes)
    return file
  }
  const sources=[tone(330),tone(440),tone(550)]
  const out=path.join(path.dirname(dir),'private-playback')
  const args=['prepare',dir,'--neutral',sources[0],'--manual',sources[1],'--aa',sources[2],'--out',out]
  return {...pair,sources,out,args,tone}
}

test('prepare builds three blind passages in source order before timing is complete',t=>{
  const {dir,assisted,run,sources,out,args}=preparation(t)
  assisted.seconds.active_edit=null
  assert.equal(run().status,'incomplete')
  const read=fs.readFileSync
  let reveals=0
  t.mock.method(fs,'readFileSync',function(name,...rest) {
    if (typeof name==='string' && path.basename(name)==='reveal.json') reveals++
    return read.call(this,name,...rest)
  })
  const result=main(args)
  assert.equal(result.status,'prepared')
  assert.equal(result.passages.length,3)
  assert.doesNotMatch(JSON.stringify(result),privateReview)
  assert.doesNotMatch(JSON.stringify(result),/source_set|preferred|damage|rating|\.wav/i)
  const expected=require('./listen.cjs').orderedSources(sources)
  const folders=['verse','chorus','protected'].map(name=>path.join(out,name))
  for (const folder of folders) {
    const json=name=>JSON.parse(fs.readFileSync(path.join(folder,name+'.json'),'utf8'))
    assert.equal(json('monitor').source_set,expected)
    const card=json('rating')
    assert.equal(card.preferred,null)
    for (const label of 'ABC') assert.deepEqual(card[label],{first_repair:null,damage:null})
  }
  const report=check(dir,folders)
  assert.equal(report.listening,'pending')
  assert.equal(report.assisted_minus_manual,null)
  assert.equal(reveals,0)
})

test('prepare refuses ambiguous worksheets, invalid inputs, padding and occupied outputs',t=>{
  const {dir,manual,assisted,run,out,args,tone,sources}=preparation(t)
  function reject(command=args) {
    assert.throws(()=>main(command))
    assert(!fs.existsSync(out))
  }
  reject() // blank templates
  assisted.frames_48000.protected=[95000,143000]
  run()
  reject()
  assisted.frames_48000.protected=assisted.frames_48000.verse
  fs.writeFileSync(path.join(dir,'assisted.json'),JSON.stringify(assisted))
  reject()
  assisted.frames_48000.protected=manual.frames_48000.protected
  assisted.same_inputs_and_monitoring=false
  run()
  reject()
  assisted.same_inputs_and_monitoring=true
  assisted.manual_saved_first=null
  run()
  reject()
  assisted.manual_saved_first=true
  run()
  reject([...args.slice(0,4),...args.slice(6)])
  reject([...args,'--aa',sources[2]])
  reject(args.with(7,sources[0]))
  reject(args.with(7,tone(660,143999)))
  fs.mkdirSync(out)
  fs.writeFileSync(path.join(out,'keep'),'original')
  assert.throws(()=>main(args))
  assert.deepEqual(fs.readdirSync(out),['keep'])
  assert.equal(fs.readFileSync(path.join(out,'keep'),'utf8'),'original')
})

test('errors never include worksheet values or local paths',t=>{
  const {dir,run}=fixture(t)
  run()
  const {spawnSync}=require('node:child_process')
  const checkFile=()=>spawnSync(process.execPath,[path.join(__dirname,'paired.cjs'),'check',dir],
    {encoding:'utf8',windowsHide:true,timeout:10000})
  assert.equal(checkFile().status,0)
  fs.writeFileSync(path.join(dir,'manual.json'),'{ "mixer": private-sentinel }')
  const bad=checkFile()
  assert.equal(bad.status,1)
  assert.equal(JSON.parse(bad.stdout).ok,false)
  assert.doesNotMatch(bad.stdout+bad.stderr,/private-/)
})

// Synthetic values exercise the eligibility rules. No recording or listening files.
function summaryPair(t,key,edit=()=>{}) {
  const {dir,manual,assisted,run}=fixture(t)
  for (const x of [manual,assisted]) {
    x.recording=key
    x.material='reserved'
  }
  edit(manual,assisted)
  run()
  return dir
}

test('fractional clock splits tied at input precision cannot invent an advantage',t=>{
  const dir=summaryPair(t,'split',(m,a)=>{
    Object.assign(m.seconds,{active_setup:.1,active_edit:.2,setup_wait:.3})
    Object.assign(a.seconds,{active_setup:.3,setup_wait:.1,edit_wait:.2})
  })
  const {changes}=main(['summarize',dir])
  assert.equal(check(dir).assisted_minus_manual.active_percent,0)
  assert.equal(main(['summarize',dir]).active_percent.same,1)
  for (const key of ['active','wait']) {
    assert.equal(changes[key].median,0)
    assert.equal(changes[key].same,1)
  }
  const micro=summaryPair(t,'real-delta',(m,a)=>{
    m.seconds.active_edit=60000
    a.seconds.active_edit=60000.000001
  })
  assert.equal(main(['summarize',micro]).changes.active.more,1)
})

test('active percentages give each recording equal weight even when pooling seconds reverses the sign',t=>{
  // The pooled change is +97 s, but two of three recordings were quicker.
  const dirs=[[10,8],[10,9],[1000,1100]].map(([m,a],i)=>summaryPair(t,'pct-'+i,(manual,assisted)=>{
    Object.assign(manual.seconds,{active_setup:4,active_edit:m-4})
    Object.assign(assisted.seconds,{active_setup:2,active_edit:a-2,edit_wait:500,cli_elapsed:200})
  }))
  assert.deepEqual(dirs.map(dir=>check(dir).assisted_minus_manual.active_percent),[-20,-10,10])
  const result=main(['summarize',...dirs])
  assert.deepEqual(result.active_percent,{pairs:3,zero_manual:0,unrepresentable:0,
    median:-10,minimum:-20,maximum:10,fewer:2,same:0,more:1,leave_one_out_median:{minimum:-15,maximum:0}})
  assert.equal(result.listening,null)
  assert.deepEqual(main(['summarize',...dirs.reverse()]),result)
})

test('zero manual clocks keep their seconds but cannot supply a percentage or a sensitivity bound',t=>{
  const zero=[0,10].map((n,i)=>summaryPair(t,'zero-'+i,(m,a)=>{a.seconds.active_setup=n}))
  for (const dir of zero) assert.equal(check(dir).assisted_minus_manual.active_percent,null)
  const none=main(['summarize',...zero])
  assert.equal(none.changes.active.median,5)
  assert.deepEqual(none.active_percent,{pairs:0,zero_manual:2,unrepresentable:0,
    median:null,minimum:null,maximum:null,fewer:0,same:0,more:0,leave_one_out_median:{minimum:null,maximum:null}})
  const one=summaryPair(t,'one',m=>{m.seconds.active_edit=30})
  const result=main(['summarize',one,...zero]).active_percent
  assert.equal(result.pairs,1)
  assert.equal(result.median,-100)
  assert.equal(result.zero_manual,2)
  assert.deepEqual(result.leave_one_out_median,{minimum:null,maximum:null})
})

test('leave-one-out bounds match explicit omissions for odd, even and tied samples',t=>{
  const dirs=[20,-50,0,0,40,-25].map((change,i)=>summaryPair(t,'omit-'+i,(m,a)=>{
    m.seconds.active_edit=100
    a.seconds.active_edit=100+change
  }))
  const stats=list=>main(['summarize',...list]).active_percent
  for (let n=2;n<=dirs.length;n++) {
    const list=dirs.slice(0,n)
    const medians=list.map((_,i)=>stats(list.filter((_,j)=>j!==i)).median)
    assert.deepEqual(stats(list).leave_one_out_median,{minimum:Math.min(...medians),maximum:Math.max(...medians)})
  }
})

test('extreme clocks distinguish ratio overflow from zero and keep finite midpoint estimates',t=>{
  const dirs=[Number.MIN_VALUE,1e-306,8e-307,7e-307].map((baseline,i)=>summaryPair(t,'tiny-'+i,(m,a)=>{
    m.seconds.active_edit=baseline
    a.seconds.active_edit=1
  }))
  assert.equal(check(dirs[0]).assisted_minus_manual.active_percent,null)
  const result=main(['summarize',...dirs])
  const pct=result.active_percent
  assert.deepEqual([pct.pairs,pct.zero_manual,pct.unrepresentable],[3,0,1])
  assert.equal(result.changes.active.more,4)
  const even=main(['summarize',...dirs.slice(1,3)]).active_percent
  for (const n of [even.median,pct.median,pct.leave_one_out_median.minimum,pct.leave_one_out_median.maximum])
    assert(Number.isFinite(n) && n>=1e308)
  assert.equal(even.median,pct.leave_one_out_median.minimum)
})

test('summary takes medians of paired changes and keeps overlapping clocks separate',t=>{
  const dirs=[[100,5,10,12],[10,30,2,10],[40,40,0,0]].map(([m,a,w,v],i)=>
    summaryPair(t,'private-time-'+i,(manual,assisted)=>{
      Object.assign(manual.seconds,{active_setup:5,active_edit:m-5,setup_wait:w})
      Object.assign(assisted.seconds,{active_setup:3,active_edit:a-3,edit_wait:v,
        cli_elapsed:200,import_elapsed:60,file_prep:8,interruptions:7,export:9})
    }))
  const result=main(['summarize',...dirs])
  assert.equal(result.submitted,3)
  assert.equal(result.eligible,3)
  const c=result.changes
  // The difference of the two unpaired medians would be -10.
  assert.deepEqual(c.active,{median:0,minimum:-95,maximum:20,fewer:1,same:1,more:1})
  assert.deepEqual(c.wait,{median:2,minimum:0,maximum:8,fewer:0,same:1,more:2})
  assert.deepEqual([c.active_setup.median,c.active_edit.median,c.setup_wait.median,c.edit_wait.median],
    [-2,2,-2,10])
  assert.deepEqual([c.import_elapsed.median,c.file_prep.median,c.interruptions.median,c.export.median],
    [60,8,7,9])
  assert(!Object.hasOwn(c,'cli_elapsed'))
  assert.deepEqual(main(['summarize',...dirs.reverse()]),result)
})

test('first repair uses worksheet order and compares elapsed clocks only when both runs have a repair',t=>{
  function fixes(run,elapsed) {
    if (elapsed===null) return
    run.seconds.active_edit=100
    run.seconds.setup_wait=90
    run.repairs=2
    run.reversed_edits=1
    run.first_repairs=['tone','balance'].map((problem,i)=>({
      elapsed,problem,passage:'verse',kept:i===1,before:0,after:1,unit:'dB',why:'private-note'
    }))
  }
  const dirs=[[10,0],[7,12],[20,20],[99,null],[null,1],[null,null],[1,99]].map(([m,a],i)=>
    summaryPair(t,'private-first-'+i,(manual,assisted)=>{
      fixes(manual,m)
      fixes(assisted,a)
      if (i===1) {
        Object.assign(assisted.first_repairs[0],{problem:'space',kept:true})
        assisted.reversed_edits=0
      }
      if (i===6) assisted.first_repairs[0].elapsed=null
    }))
  const result=main(['summarize',...dirs])
  assert.equal(result.excluded.incomplete,1)
  const first=result.first_repair
  assert.deepEqual(first.occurrence,{manual_only:1,assisted_only:1,both:3,neither:1})
  assert.deepEqual(first.elapsed_change_seconds,{median:0,minimum:-10,maximum:5,fewer:1,same:1,more:1})
  assert.deepEqual(first.manual.tone,{kept:0,undone:4})
  assert.deepEqual(first.assisted.tone,{kept:0,undone:3})
  assert.deepEqual(first.assisted.space,{kept:1,undone:0})
  for (const run of ['manual','assisted']) {
    assert.deepEqual(first[run].balance,{kept:0,undone:0})
    assert.equal(result.early_repairs.balance[run].kept_only,4)
  }
  assert(!JSON.stringify(first).includes('private-'))
  assert.deepEqual(main(['summarize',...dirs.slice(3)]).first_repair.elapsed_change_seconds,
    {median:null,minimum:null,maximum:null,fewer:0,same:0,more:0})
})

test('duplicates precede eligibility checks even across mixers, exposure and missing clocks',t=>{
  const dirs=[
    summaryPair(t,'private-repeat'),
    summaryPair(t,'  PRIVATE-REPEAT ',(m,a)=>{
      m.mixer=a.mixer='private-different'
      m.prior_aa_exposure=a.prior_aa_exposure=true
      a.seconds.edit_wait=null
    }),
    summaryPair(t,'private-ok')
  ]
  const result=main(['summarize',...dirs])
  assert.equal(result.submitted,3)
  assert.equal(result.eligible,1)
  assert.equal(result.excluded.duplicate,2)
  assert.equal(result.active_percent.zero_manual,1)
  assert.equal(result.excluded.incomplete+result.excluded.prior_exposure,0)
  assert.equal(result.changes.active.same,1)
  assert.deepEqual(main(['summarize',...dirs.reverse()]),result)
})

test('excluded pairs cannot turn missing evidence into a measured tie',t=>{
  const dirs=[
    summaryPair(t,'private-missing',(m,a)=>{a.seconds.active_edit=null}),
    summaryPair(t,'private-conflict',(m,a)=>{a.manual_saved_first=false}),
    ...['generated','familiar','reserved'].map(material=>summaryPair(t,'private-'+material,(m,a)=>{
      m.material=a.material=material
      m.prior_aa_exposure=a.prior_aa_exposure=true
    }))
  ]
  const result=main(['summarize',...dirs])
  assert.equal(result.submitted,5)
  assert.equal(result.eligible,0)
  assert.equal(result.edited_outcomes.manual.publication.unknown,0)
  assert.equal(result.edited_outcomes.assisted.remaining_repairs.total,null)
  assert.equal(result.active_percent.pairs+result.active_percent.zero_manual+result.active_percent.unrepresentable,0)
  assert.deepEqual(result.excluded,{duplicate:0,incomplete:1,incomparable:1,generated:1,familiar:1,prior_exposure:1})
  for(const change of Object.values(result.changes)) {
    assert.deepEqual(change,{median:null,minimum:null,maximum:null,fewer:0,same:0,more:0})
  }
  assert(!JSON.stringify(result).includes('private-'))
})

test('early problems and kept repairs count recordings once and never expose notes',t=>{
  function balance(x,kept) {
    x.seconds.active_edit=10
    x.repairs=kept.length
    x.reversed_edits=kept.filter(k=>!k).length
    x.first_repairs=kept.map((k,i)=>({elapsed:i+1,passage:'verse',problem:'balance',
      before:'private-before',after:'private-after',unit:'private-unit',why:'private-why',kept:k}))
  }
  const dirs=[
    summaryPair(t,'private-manual',m=>balance(m,[false,true,true])),
    summaryPair(t,'private-both',(m,a)=>{balance(m,[false]);balance(a,[true,true])}),
    summaryPair(t,'private-assisted',(m,a)=>balance(a,[false])),
    summaryPair(t,'private-neither'),
    summaryPair(t,'private-exposed',(m,a)=>{
      m.prior_aa_exposure=a.prior_aa_exposure=true
      balance(a,[true])
    })
  ]
  const result=main(['summarize',...dirs])
  assert.equal(result.eligible,4)
  assert.deepEqual(result.early_repairs.balance,{
    manual_only:1,both:1,assisted_only:1,neither:1,manual_kept:1,assisted_kept:1,
    manual:{kept_only:0,undone_only:1,mixed:1},assisted:{kept_only:1,undone_only:1,mixed:0}})
  assert.equal(result.early_repairs.phrase.neither,4)
  assert.deepEqual(result.early_repairs.phrase.assisted,{kept_only:0,undone_only:0,mixed:0})
  assert.deepEqual(result.changes.repairs,{median:.5,minimum:-3,maximum:1,fewer:1,same:1,more:2})
  assert.equal(result.changes.reversed_edits.median,-.5)
  assert.doesNotMatch(JSON.stringify(result),/private-|aa-paired-|7\.76/)
})

test('a later undo in a repeated category stays visible even when kept counts tie',t=>{
  function summary(undone) {
    const dirs=[1,2].map(i=>summaryPair(t,'private-'+i,(m,a)=>{
      a.seconds.active_edit=10
      a.repairs=3
      a.reversed_edits=1
      a.first_repairs=['balance','tone',undone].map((problem,j)=>({
        elapsed:j+1,passage:'verse',problem,before:0,after:1,unit:'dB',why:'private-reason',kept:j<2
      }))
    }))
    return main(['summarize',...dirs])
  }
  const balance=summary('balance'), tone=summary('tone')
  assert.deepEqual(balance.changes,tone.changes)
  for (const [result,undone] of [[balance,'balance'],[tone,'tone']]) {
    assert.deepEqual(result.most_repeated_kept_assisted,['balance','tone'])
    assert.doesNotMatch(JSON.stringify(result),/private-/)
    for (const problem of ['balance','tone']) {
      const {assisted,assisted_kept}=result.early_repairs[problem]
      assert.equal(assisted_kept,2)
      const mixed=problem===undone?2:0
      assert.deepEqual(assisted,{kept_only:2-mixed,undone_only:0,mixed})
    }
  }
})

test('all tied recurring categories survive, with a clear denominator and no listening verdict',t=>{
  const dirs=[0,1,2].map(i=>summaryPair(t,'private-example-'+i,(m,a)=>{
    a.seconds.cli_elapsed=i+1
    a.still_needs_work=i===1
    if (i===2) return
    a.seconds.active_edit=6
    a.repairs=i===0?4:3
    a.reversed_edits=1
    a.first_repairs=['tone','balance','space'].map((problem,j)=>({
      elapsed:j+1,passage:'global',problem,before:1,after:2,unit:'private-dB',why:'private-note',kept:j<2
    }))
  }))
  const summary=main(['summarize',...dirs])
  assert.equal(summary.listening,null)
  assert.deepEqual(summary.runs_over_three_repairs,{manual:0,assisted:1})
  assert.deepEqual(summary.assisted_cli_seconds,{median:2,minimum:1,maximum:3})
  assert.deepEqual(summary.most_repeated_kept_assisted,['balance','tone'])
  assert.equal(summary.early_repairs.space.assisted_kept,0)
  assert.deepEqual(summary.still_needs_work,{manual:0,assisted:1,assisted_only:1})
  assert.deepEqual(main(['summarize',dirs[0]]).most_repeated_kept_assisted,[])
})

test('finished edits have separate denominators for remaining repairs and publication',t=>{
  const rows=[
    [3,'hold',0,'publish'],[0,'publish',1,'hold'],[0,'unsure',0,'unsure'],
    [null,'hold',2,null],[null,null,null,null]
  ]
  const dirs=rows.map(([m,md,a,ad],i)=>summaryPair(t,'private-outcome-'+i,(manual,assisted)=>{
    for (const [x,n,d] of [[manual,m,md],[assisted,a,ad]]) {
      x.still_needs_work=n>0
      x.remaining_repairs=n
      x.publication_decision=d
      x.publication_reason=d?'private-reason':null
    }
  }))
  const result=main(['summarize',...dirs])
  assert.equal(result.timing.included,5)
  assert.deepEqual(result.edited_outcomes,{
    manual:{
      remaining_repairs:{known:3,unknown:2,invalid:0,zero:2,total:3},
      publication:{known:4,unknown:1,invalid:0,publish:1,hold:2,unsure:1}
    },
    assisted:{
      remaining_repairs:{known:4,unknown:1,invalid:0,zero:2,total:3},
      publication:{known:3,unknown:2,invalid:0,publish:1,hold:1,unsure:1}
    },
    paired_remaining:{pairs:3,fewer:1,same:1,more:1}
  })
  assert.equal(result.listening,null)
  assert.doesNotMatch(JSON.stringify(result),/private-|publication_reason/)
  assert.deepEqual(main(['summarize',...dirs.reverse()]),result)
})

test('old sheets stay unknown and measured zero stays distinct from absent outcomes',t=>{
  const {dir,manual,assisted,run}=fixture(t)
  manual.material=assisted.material='reserved'
  run()
  const summary=()=>main(['summarize',dir])
  const empty=summary()
  for (const x of [manual,assisted]) {
    delete x.remaining_repairs
    delete x.publication_decision
    delete x.publication_reason
  }
  assert.equal(run().status,'paired')
  assert.deepEqual(summary(),empty)
  assert.equal(empty.edited_outcomes.manual.remaining_repairs.total,null)
  assert.equal(empty.edited_outcomes.assisted.publication.unknown,1)
  manual.remaining_repairs=0
  run()
  const out=summary().edited_outcomes
  assert.equal(out.manual.remaining_repairs.total,0)
  assert.equal(out.paired_remaining.pairs,0)
  assert.equal(out.paired_remaining.same,0)
})

test('inconsistent optional answers never supply counts or change the blind review',t=>{
  const group=reviewPair(t,'private-decisions')
  const file=path.join(group[0],'assisted.json')
  const x=JSON.parse(fs.readFileSync(file))
  const review=()=>main(['review',...group])
  const original=review()
  for (const [work,n,choice,reason,badCount,badDecision] of [
    [false,1,'publish','private-why',1,1],[true,0,'hold','private-why',1,0],
    [true,1,'publish','private-why',0,1],[false,0,'hold','  ',0,1],
    [false,-1,'unsure',null,1,1],[false,0.5,null,'private-orphan',1,1],
    [false,'0','private-choice','private-why',1,1],[false,null,'publish',false,0,1],
    [false,Number.MAX_SAFE_INTEGER+1,null,null,1,0],[false,0,'publish','private-why',0,0]
  ]) {
    Object.assign(x,{still_needs_work:work,remaining_repairs:n,publication_decision:choice,publication_reason:reason})
    fs.writeFileSync(file,JSON.stringify(x))
    const single=check(group[0]), result=main(['summarize',group[0]])
    assert.equal(single.status,'paired')
    assert.equal(result.timing.included,1)
    const {remaining_repairs:r,publication:p}=result.edited_outcomes.assisted
    assert.equal(r.invalid,badCount)
    assert.equal(p.invalid,badDecision)
    assert.equal(r.known+r.unknown+r.invalid,1)
    assert.equal(p.known+p.unknown+p.invalid,1)
    assert.equal(p.publish+p.hold+p.unsure,p.known)
    assert.deepEqual(review(),original)
    assert.doesNotMatch(JSON.stringify([single,result]),/private-|publication_reason/)
  }
})

test('large remaining repair counts preserve paired comparisons without an unsafe total',t=>{
  const dirs=[1,2].map(i=>summaryPair(t,'large-'+i,(m,a)=>{
    m.still_needs_work=true
    m.remaining_repairs=Number.MAX_SAFE_INTEGER
    a.remaining_repairs=0
  }))
  const out=main(['summarize',...dirs]).edited_outcomes
  assert.equal(out.manual.remaining_repairs.known,2)
  assert.equal(out.manual.remaining_repairs.total,null)
  assert.equal(out.paired_remaining.fewer,2)
})

test('a stopped import cannot reverse the median or contribute repairs, even with complete worksheets',t=>{
  const good=summaryPair(t,'private-good',(m,a)=>{
    m.seconds.active_edit=100
    a.seconds.active_edit=101
  })
  const stopped=summaryPair(t,'private-stopped',(m,a)=>{
    m.seconds.active_edit=100
    a.seconds.active_edit=10
    a.seconds.cli_elapsed=250
    a.repairs=1
    a.first_repairs=[{elapsed:9,passage:'verse',problem:'tone',kept:true,before:0,after:1,unit:'dB',why:'private-fix'}]
    a.still_needs_work=true
    Object.assign(a,{remaining_repairs:2,publication_decision:'hold',publication_reason:'private-stop'})
  })
  const summarize=(...dirs)=>main(['summarize',...dirs])
  const baseline=summarize(good)
  assert.equal(summarize(good,stopped).changes.active.median,-44.5)
  const run='private-run'
  fs.writeFileSync(path.join(stopped,'retained-before.json'),JSON.stringify({run,vocal:'kept'}))
  fs.writeFileSync(path.join(stopped,'retained-after.json'),'\uFEFF'+JSON.stringify({run,status:'import_stopped',reason:'private-reason'}))
  const single=check(stopped)
  assert.equal(single.status,'incomparable')
  assert.deepEqual(single.conflicts,['assisted.import_stopped'])
  assert.equal(single.assisted_minus_manual,null)
  const result=summarize(good,stopped)
  assert.equal(result.eligible,2) // retained-study still needs to report the stop in coverage
  assert.deepEqual(result.timing,{included:1,import_stopped:1})
  assert.equal(result.changes.active.median,1)
  for (const key of ['changes','active_percent','first_repair','early_repairs','assisted_cli_seconds','still_needs_work','edited_outcomes'])
    assert.deepEqual(result[key],baseline[key])
  assert.deepEqual(summarize(stopped,good),result)
  assert.doesNotMatch(JSON.stringify([result,single]),/private-/)
  const empty=summarize(stopped)
  assert.deepEqual(empty.timing,{included:0,import_stopped:1})
  assert.equal(empty.changes.active.median,null)
  assert.equal(empty.changes.active.fewer,0)
})

test('either optional endpoint can flag a stop after duplicate and worksheet exclusions',t=>{
  const dir=summaryPair(t,'private-before')
  const file=path.join(dir,'retained-before.json')
  const summary=()=>main(['summarize',dir])
  const baseline=summary()
  fs.writeFileSync(file,JSON.stringify({run:'private-run',vocal:'unknown',fx:'unavailable'}))
  assert.deepEqual(summary(),baseline)
  fs.writeFileSync(file,JSON.stringify({run:'private-run',status:'import_stopped'}))
  assert.equal(summary().timing.import_stopped,1)
  assert.equal(check(dir).assisted_minus_manual,null)
  assert.equal(main(['manual',dir]).status,'ready')
  const duplicate=summaryPair(t,' PRIVATE-BEFORE ')
  fs.writeFileSync(path.join(duplicate,'retained-after.json'),'{')
  const result=main(['summarize',dir,duplicate])
  assert.equal(result.excluded.duplicate,2)
  assert.deepEqual(result.timing,{included:0,import_stopped:0})
  const other=path.join(dir,'retained-after.json')
  fs.writeFileSync(other,JSON.stringify({run:'private-other'}))
  assert.throws(summary,/Check retained reports/)
  fs.unlinkSync(other)
  for (const input of ['{private-sentinel','{"run":"a","status":"import_stopped","status":null}',
    '{"run":"private-run","status":"private-status"}']) {
    fs.writeFileSync(file,input)
    assert.throws(summary,e=>!e.message.includes('private-'))
    assert.throws(()=>check(dir),e=>!e.message.includes('private-'))
  }
})

test('optional receipt identities cannot support different eligible recording codes',t=>{
  const a=summaryPair(t,'private-A'), b=summaryPair(t,'private-B'), bare=summaryPair(t,'private-C')
  const practice=summaryPair(t,'private-practice',(m,s)=>{m.material=s.material='generated'})
  const save=(dir,slot,data)=>fs.writeFileSync(path.join(dir,'retained-'+slot+'.json'),JSON.stringify(data))
  const run='private-run', capture={id:'12345678-1234-1234-1234-123456abcdef',unix_s:1700000000}
  const other={id:'12345678-1234-1234-1234-123456abcdee',unix_s:capture.unix_s}
  // Reusing one endpoint within a folder limits retained evidence, not worksheet timing.
  save(a,'before',{run,capture})
  save(a,'after',{run,capture})
  save(practice,'after',{run,capture})
  for (const value of [other,{...capture,unix_s:null},undefined]) {
    save(b,'after',{run:'private-other',capture:value})
    const result=main(['summarize',practice,a,b,bare])
    assert.deepEqual(result.timing,{included:3,import_stopped:0})
    assert.equal(result.excluded.generated,1)
    assert.doesNotMatch(JSON.stringify(result),/private-|123456abcdef/)
  }
  for (const [receipt,message] of [
    [{run,capture:other},'Repeated retained run across recordings'],
    [{run:'private-other',capture:{...capture,id:capture.id.toUpperCase(),unix_s:1700000001}},'Repeated capture across recordings']
  ]) {
    save(b,'after',receipt)
    for (const dirs of [[a,b],[b,a]]) {
      assert.throws(()=>main(['summarize',...dirs,practice]),{message})
      assert.throws(()=>main(['review',...dirs.flatMap(dir=>[dir,'v','c','p'])]),{message})
    }
  }
})

test('summary leaves listening keys sealed and refuses malformed private input as a whole',t=>{
  const dir=summaryPair(t,'private-key',m=>{
    m.publication_decision='publish'
    m.publication_reason='private-publication'
  })
  assert.throws(()=>main(['summarize']))
  assert.throws(()=>main(['summarize',dir,' ']))
  const {spawnSync}=require('node:child_process')
  const invoke=()=>spawnSync(process.execPath,[path.join(__dirname,'paired.cjs'),'summarize',dir],
    {encoding:'utf8',windowsHide:true,timeout:10000})
  fs.writeFileSync(path.join(dir,'reveal.json'),'private-order')
  const valid=invoke()
  assert.equal(valid.status,0)
  assert.equal(JSON.parse(valid.stdout).eligible,1)
  assert.equal(JSON.parse(valid.stdout).edited_outcomes.manual.publication.publish,1)
  fs.writeFileSync(path.join(dir,'manual.json'),'{ "private-invalid": ')
  const invalid=invoke()
  assert.equal(invalid.status,1)
  assert.equal(JSON.parse(invalid.stdout).ok,false)
  assert.doesNotMatch(valid.stdout+valid.stderr+invalid.stdout+invalid.stderr,/private-|aa-paired-/)
})

// Generated receipts only. Exercise real trial fingerprints with deterministic
// take orders and tiny stand-ins for playback files, without rendering audio.
function trialFolder(dir,range,order,preferred,damage='',source=dir,clip) {
  const folder=fs.mkdtempSync(path.join(dir,'private-trial-'))
  const labels=[...'ABC'].slice(0,order.length)
  const [start,end]=Array.isArray(range)?range:[range,range+480000]
  const monitor={rate:48000,start_frame:start,end_frame_exclusive:end,residual_lu:0}
  if (source!==null && labels.length===3) monitor.source_set=require('node:crypto').createHash('sha256').update(source).digest('hex')
  const key={}
  fs.writeFileSync(path.join(folder,'Compare.lua'),'-- private-script')
  for (const [i,label] of labels.entries()) {
    const bytes=clip?clip(order[i]):'private-clip-'+monitor.source_set+'-'+start+'-'+order[i]
    fs.writeFileSync(path.join(folder,label+'.wav'),bytes)
    monitor[label]={trim_db:0,lufs:-18,true_peak_dbtp:-3}
    key[label+'_input']=order[i]
  }
  const card=require('./listen.cjs').blank(folder,monitor,labels,key)
  card.preferred=preferred
  for (const label of labels) card[label]={first_repair:'private-repair',damage:damage.includes(label)}
  for (const [name,value] of Object.entries({monitor,rating:card,reveal:key})) {
    fs.writeFileSync(path.join(folder,name+'.json'),JSON.stringify(value))
  }
  return folder
}

function reviewPair(t,key,second=false) {
  const dir=summaryPair(t,key)
  return [dir,trialFolder(dir,0,[3,1,2],second?'tie':'A',second?'':'A'),
    trialFolder(dir,480000,[2,3,1],second?'unsure':'A',second?'':'BC'),
    trialFolder(dir,960000,[1,2,3],second?'C':'A',second?'C':'B')]
}

test('stopped evidence blocks preparation and reveal before any playback files are opened',t=>{
  const dir=summaryPair(t,'private-stopped')
  const other=summaryPair(t,'private-complete')
  fs.writeFileSync(path.join(dir,'retained-after.json'),JSON.stringify({run:'private-run',status:'import_stopped'}))
  const out=path.join(dir,'not-created')
  assert.throws(()=>main(['prepare',dir,'--neutral','n','--manual','m','--aa','a','--out',out]),/stopped import/)
  assert(!fs.existsSync(out))
  assert.throws(()=>main(['review',other,'v','c','p',dir,'v','c','p']),/stopped imports/)
  fs.writeFileSync(path.join(dir,'retained-after.json'),JSON.stringify({run:'private-run',import_stopped:{reason:'test'}}))
  assert.equal(check(dir).assisted_minus_manual,null)
  assert.equal(main(['summarize',dir]).timing.import_stopped,1)
  assert.throws(()=>main(['review',other,'v','c','p',dir,'v','c','p']),/stopped imports/)
})

const privateReview=/private-|aa-paired-|trial_id|[ABC]_input|preferred_input|damaged_inputs|first_repair|nonce|[a-f0-9]{64}/i

test('review resolves each order separately and counts recordings apart from passages',t=>{
  const first=reviewPair(t,'private-one'), second=reviewPair(t,'private-two',true)
  const result=main(['review',...first,...second])
  assert.equal(result.status,'reviewed')
  assert.deepEqual(result.input_roles,['neutral','manual','aa'])
  function pair([aa_only,other_only,both,neither]) {
    return {aa_only,other_only,both,neither}
  }
  function counts(passages,[neutral,manual,aa,tie,unsure],damage,aa_only_damage,n,m) {
    return {recordings:2,passages,preferred:{neutral,manual,aa,tie,unsure},
      damage:{neutral:damage[0],manual:damage[1],aa:damage[2]},aa_only_damage,
      damage_pairs:{neutral:pair(n),manual:pair(m)}}
  }
  assert.deepEqual(result.overall,counts(6,[1,1,2,1,1],[1,1,3],2,[2,0,1,3],[3,1,0,2]))
  assert.deepEqual(result.by_passage,{
    verse:counts(2,[0,0,1,1,0],[0,0,1],1,[1,0,0,1],[1,0,0,1]),
    chorus:counts(2,[0,1,0,0,1],[1,0,1],0,[0,0,1,1],[1,0,0,1]),
    protected:counts(2,[1,0,1,0,0],[0,1,1],1,[1,0,0,1],[1,1,0,0])
  })
  assert.doesNotMatch(JSON.stringify(result),privateReview)
  assert.deepEqual(main(['review',...second,...first]),result)
})

test('a preferred AA take can be flagged against just one of the two alternatives',t=>{
  const dir=summaryPair(t,'private-damage')
  const result=main(['review',dir,trialFolder(dir,0,[3,2,1],'A','AB'),
    trialFolder(dir,480000,[2,1,3],'C','ABC'),trialFolder(dir,960000,[3,1,2],'unsure','BC')])
  assert.equal(result.overall.preferred.aa,2)
  assert.equal(result.overall.aa_only_damage,0)
  assert.deepEqual(result.overall.damage_pairs,{
    neutral:{aa_only:1,other_only:1,both:1,neither:0},
    manual:{aa_only:0,other_only:1,both:2,neither:0}
  })
  assert.equal(result.by_passage.verse.damage_pairs.neutral.aa_only,1)
  assert.equal(result.by_passage.verse.damage_pairs.manual.both,1)
  assert.doesNotMatch(JSON.stringify(result),privateReview)
})

test('one missing decision keeps all eligible songs blind without reading any order',t=>{
  const first=reviewPair(t,'private-a'), second=reviewPair(t,'private-b',true)
  const file=path.join(second[3],'rating.json')
  const complete=JSON.parse(fs.readFileSync(file,'utf8'))
  const read=fs.readFileSync
  let reveals=0
  t.mock.method(fs,'readFileSync',function(name,...args) {
    if (typeof name==='string' && path.basename(name)==='reveal.json') reveals++
    return read.call(this,name,...args)
  })
  for (const folder of [...first.slice(1),...second.slice(1)]) fs.unlinkSync(path.join(folder,'reveal.json'))
  function pending() {
    const result=main(['review',...first,...second])
    assert.equal(result.status,'pending')
    assert.equal(result.eligible,2)
    assert.equal(result.overall,null)
    assert.equal(result.by_passage,null)
    assert(!Object.hasOwn(result,'verse_chorus_overlap'))
    assert.doesNotMatch(JSON.stringify(result),privateReview)
    assert.doesNotMatch(JSON.stringify(result),/"(?:order|preferred|damage|[ABC])":/)
    assert.equal(reveals,0)
  }
  for (const card of [{...complete,preferred:null},{...complete,B:{...complete.B,damage:null}}]) {
    fs.writeFileSync(file,JSON.stringify(card))
    pending()
  }
  for (const folder of [...first.slice(1),...second.slice(1)]) {
    const rating=path.join(folder,'rating.json')
    const card=JSON.parse(fs.readFileSync(rating,'utf8'))
    card.preferred=null
    for (const label of 'ABC') card[label]={first_repair:null,damage:null}
    fs.writeFileSync(rating,JSON.stringify(card))
  }
  pending()
})

test('review describes verse and chorus intersection without counting nested controls',t=>{
  function group(key,verse,chorus) {
    const ranges={verse,chorus,protected:[48000,240000]}
    const dir=summaryPair(t,key,(m,a)=>{m.frames_48000=a.frames_48000=ranges})
    return [dir,...Object.values(ranges).map(r=>trialFolder(dir,r,[1,2,3],'tie'))]
  }
  const touching=group('private-touch',[0,480000],[480000,960000])
  const disjoint=group('private-gap',[0,480000],[720000,1200000])
  const one=group('private-one',[0,480000],[479999,719999])
  const near=group('private-near',[1,480001],[0,480000])
  const contained=group('private-contained',[0,720000],[240000,480000])
  function note(...groups) {
    const result=main(['review',...groups.flat()])
    assert.equal(result.status,'reviewed')
    assert.equal(result.overall.passages,3*groups.length)
    assert.doesNotMatch(JSON.stringify(result),privateReview)
    return result.verse_chorus_overlap
  }
  assert.deepEqual(note(touching,disjoint),{recordings:2,overlapping_recordings:0,maximum_fraction_of_shorter:0})
  assert.equal(note(one).maximum_fraction_of_shorter,1/240000)
  const mixed=note(disjoint,one,near,touching)
  assert.deepEqual(mixed,{recordings:4,overlapping_recordings:2,maximum_fraction_of_shorter:479999/480000})
  assert.deepEqual(note(near,touching,disjoint,one),mixed)
  assert.equal(note(contained).maximum_fraction_of_shorter,1)
  assert(!Object.hasOwn(main(['summarize',near[0]]),'verse_chorus_overlap'))
})

test('timing and listening allow overlapping passages but reject duplicate worksheet ranges',t=>{
  const {dir,manual,assisted,run}=fixture(t)
  manual.material=assisted.material='reserved'
  manual.frames_48000.protected=assisted.frames_48000.protected=[240000,720000]
  assert.equal(run().status,'paired')
  assert.equal(main(['summarize',dir]).eligible,1)
  const folders=[0,480000,240000].map(i=>trialFolder(dir,i,[1,2,3],'tie'))
  assert.equal(main(['review',dir,...folders]).overall.recordings,1)

  const repeat=trialFolder(dir,0,[1,2,3],'tie')
  const duplicated=[...folders.slice(0,2),repeat]
  for (const repeated of [[manual,assisted],[manual],[assisted]]) {
    for (const sheet of [manual,assisted]) {
      sheet.frames_48000.protected=repeated.includes(sheet)?sheet.frames_48000.verse:[240000,720000]
    }
    assert.throws(run,/Duplicate passage range/)
    assert.throws(()=>check(dir,duplicated),/Duplicate passage range/)
    assert.throws(()=>main(['summarize',dir]),/Duplicate passage range/)
    assert.throws(()=>main(['review',dir,...duplicated]),/Duplicate passage range/)
  }
})

test('paired listening requires consistent source sets before reading any order key',t=>{
  const first=reviewPair(t,'private-first'), second=reviewPair(t,'private-second')
  const [dir,v,c,p]=first
  const folders=source=>[0,480000,960000].map(start=>trialFolder(dir,start,[1,2,3],'tie','',source))
  const legacy=folders(null), reordered=folders('private-reordered'), other=folders(second[0])
  const read=fs.readFileSync
  let reveals=0
  t.mock.method(fs,'readFileSync',function(name,...args) {
    if (typeof name==='string' && path.basename(name)==='reveal.json') reveals++
    return read.call(this,name,...args)
  })
  for (const [group,error] of [[legacy,/Regenerate/],[[v,c,legacy[2]],/Regenerate/],
    [[v,reordered[1],p],/same order/],[[v,other[1],p],/same order/]]) {
    assert.throws(()=>check(dir,group),error)
    assert.throws(()=>main(['review',...second,dir,...group]),error)
  }
  // New comparison IDs cannot turn a second use of the same prints into a new recording.
  assert.throws(()=>main(['review',...first,second[0],...folders(dir)]),/multiple recording codes/)
  assert.equal(check(dir).listening,null)
  assert.equal(main(['summarize',dir,second[0]]).eligible,2)
  assert.equal(reveals,0)
})

test('a metadata-only change to a full print cannot double-count a freshly prepared batch',t=>{
  const {wav,rate}=require('./paired-fixture.cjs')
  function batch(code,tag,hz) {
    const {manual,assisted,dir,run,sources,args,out}=preparation(t)
    manual.material=assisted.material='reserved'
    manual.recording=assisted.recording=code
    run()
    const input=wav(n=>Math.sin(2*Math.PI*hz*n/rate),0.1,3*rate)
    input[input.indexOf('hidden-title')]=tag
    fs.writeFileSync(sources[0],input)
    const {passages}=main(args)
    const folders=passages.map(k=>path.join(out,k))
    for (const folder of folders) {
      const file=path.join(folder,'rating.json')
      const card=JSON.parse(fs.readFileSync(file,'utf8'))
      card.preferred='tie'
      for (const k of 'ABC') card[k].damage=false
      fs.writeFileSync(file,JSON.stringify(card))
    }
    return [dir,...folders]
  }
  const first=batch('private-one',65,330), copy=batch('private-copy',66,330)
  const other=batch('private-other',66,370)
  assert.throws(()=>main(['review',...first,...copy]),/same playback clips/)
  assert.throws(()=>main(['review',...copy,...first]),/same playback clips/)
  assert.equal(main(['review',...first,...other]).overall.recordings,2)
})

test('retagged and reshuffled clips match before reveal but one changed sample distinguishes a batch',t=>{
  const {wav,rate}=require('./paired-fixture.cjs')
  function group(code,orders,tag,change=false) {
    const ranges=[[0,rate],[rate,2*rate],[2*rate,3*rate]]
    const dir=summaryPair(t,code,(m,a)=>{
      m.frames_48000=a.frames_48000={verse:ranges[0],chorus:ranges[1],protected:ranges[2]}
    })
    const folders=ranges.map((range,i)=>trialFolder(dir,range,orders[i],'tie','',code,input=>{
      const hz=200+100*i+10*input
      const bytes=wav(n=>Math.sin(2*Math.PI*hz*n/rate),0.1)
      bytes[bytes.indexOf('hidden-title')]=tag
      if (change && i===2 && input===3) bytes.writeFloatLE(0.25,bytes.length-4)
      return bytes
    }))
    return [dir,...folders]
  }
  const first=group('private-original',[[1,2,3],[3,1,2],[2,3,1]],65)
  const reshuffled=[[2,3,1],[1,2,3],[3,1,2]]
  const copy=group('private-retagged',reshuffled,66)
  const other=group('private-changed',reshuffled,66,true)
  const read=fs.readFileSync
  let reveals=0
  t.mock.method(fs,'readFileSync',function(file,...args) {
    if (typeof file==='string' && path.basename(file)==='reveal.json') reveals++
    return read.call(this,file,...args)
  })
  for (const [a,b] of [[first,copy],[copy,first]]) {
    assert.throws(()=>main(['review',...a,...b]),{message:'The same playback clips appear under multiple recording codes'})
  }
  assert.equal(reveals,0)
  assert.equal(main(['summarize',first[0],copy[0]]).timing.included,2)
  const result=main(['review',...first,...other])
  assert.equal(result.overall.recordings,2)
  assert.equal(result.overall.passages,6)
  assert.doesNotMatch(JSON.stringify(result),privateReview)
  assert.deepEqual(main(['review',...other,...first]),result)
})

test('review rejects replayed trials, mismatched ranges, wrong take counts and broken keys',t=>{
  const first=reviewPair(t,'private-a'), second=reviewPair(t,'private-b')
  const [dir,v,c,p]=first
  const read=fs.readFileSync
  let reveals=0
  t.mock.method(fs,'readFileSync',function(name,...args) {
    if (typeof name==='string' && path.basename(name)==='reveal.json') reveals++
    return read.call(this,name,...args)
  })
  assert.throws(()=>main(['review',dir,v,c]))
  assert.throws(()=>main(['review',dir,c,v,p]))
  assert.throws(()=>main(['review',dir,trialFolder(dir,0,[1,2],'B'),c,p]))
  const copy=path.join(second[0],'private-copy')
  fs.cpSync(v,copy,{recursive:true})
  assert.throws(()=>main(['review',...first,second[0],copy,...second.slice(2)]),/Duplicate comparison/)
  assert.equal(reveals,0)
  fs.writeFileSync(path.join(p,'reveal.json'),'private-broken')
  const proc=require('node:child_process').spawnSync(process.execPath,[path.join(__dirname,'paired.cjs'),'review',...first],
    {encoding:'utf8',windowsHide:true,timeout:10000})
  assert.equal(proc.status,1)
  assert.equal(JSON.parse(proc.stdout).ok,false)
  assert.doesNotMatch(proc.stdout+proc.stderr,privateReview)
})

test('review uses summary exclusions before opening any excluded comparison folders',t=>{
  const dirs=[summaryPair(t,'private-repeat'),summaryPair(t,' PRIVATE-REPEAT '),
    summaryPair(t,'private-prior',(m,a)=>{m.prior_aa_exposure=a.prior_aa_exposure=true}),
    ...['generated','familiar'].map(kind=>summaryPair(t,'private-'+kind,(m,a)=>{m.material=a.material=kind})),
    summaryPair(t,'private-incomplete',(m,a)=>{a.seconds.active_setup=null}),
    summaryPair(t,'private-mismatch',(m,a)=>{a.manual_saved_first=false})]
  const excluded=dirs.flatMap(dir=>[dir,...['v','c','p'].map(k=>path.join(dir,k))])
  const empty=main(['review',...excluded])
  assert.equal(empty.status,'empty')
  assert.equal(empty.eligible,0)
  assert.equal(empty.overall,null)
  assert(!Object.hasOwn(empty,'verse_chorus_overlap'))
  const ok=reviewPair(t,'private-ok')
  const result=main(['review',...excluded,...ok])
  assert.deepEqual(result.excluded,main(['summarize',...dirs,ok[0]]).excluded)
  assert.equal(result.submitted,dirs.length+1)
  assert.equal(result.eligible,1)
  assert.equal(result.overall.recordings,1)
  assert.equal(result.overall.passages,3)
  assert.equal(result.verse_chorus_overlap.recordings,1)
  assert.doesNotMatch(JSON.stringify(result),privateReview)
})

test('duplicate time fields cannot silently replace missing measurements',t=>{
  const {dir,run}=fixture(t)
  assert.equal(run().status,'paired')
  for (const name of ['manual','assisted']) {
    const file=path.join(dir,name+'.json')
    const original=fs.readFileSync(file,'utf8')
    const duplicate=original.replace('"active_edit":0','"active_edit":null,"active_edit":0')
    assert.notEqual(original,duplicate)
    fs.writeFileSync(file,duplicate)
    assert.throws(()=>check(dir),/duplicate fields/)
    assert.throws(()=>main(['summarize',dir]),/duplicate fields/)
    fs.writeFileSync(file,original)
  }
})

test('whitespace on known worksheet fields cannot hide unknowns behind measured values',t=>{
  const {dir,manual,assisted,run}=fixture(t)
  manual.material=assisted.material='reserved'
  assisted.repairs=1
  assisted.first_repairs[0]={elapsed:0,passage:'verse',problem:'tone',before:0,after:1,
    unit:'dB',why:'private-reason',kept:true}
  assert.equal(run().status,'paired')
  for (const [record,key,value] of [
    [assisted,'reversed_edits ',null],[manual,'\trepairs',null],
    [manual.seconds,' active_edit',null],[assisted.seconds,'cli_elapsed\n',0],
    [assisted.frames_48000,' protected ',[0,48000]],
    [assisted.first_repairs[0],'kept\u00a0',null],[manual.first_repairs[2],' why',null],
    [assisted,'first_mix_preserved ',false],[manual,'seconds ',null]
  ]) {
    record[key]=value
    assert.throws(run,/whitespace/)
    assert.throws(()=>main(['summarize',dir]),/whitespace/)
    delete record[key]
  }
  manual[' private_notes']='private-sentinel'
  assert.throws(run,/whitespace/)
  const out=require('node:child_process').spawnSync(process.execPath,
    [path.join(__dirname,'paired.cjs'),'manual',dir],{encoding:'utf8',windowsHide:true,timeout:10000})
  assert.equal(out.status,1)
  assert.equal(JSON.parse(out.stdout).ok,false)
  assert.doesNotMatch(out.stdout+out.stderr,/private|aa-paired-/i)
})

test('field validation is local to the template and leaves extensions and missing values alone',t=>{
  const {manual,assisted,run}=fixture(t)
  const before=run()
  manual[' private-extension ']={'reversed_edits ':null}
  manual.seconds['cli_elapsed ']=3 // Only recognized on the assisted sheet.
  assisted.seconds[' repairs ']=0
  assisted.frames_48000['custom ']=[0,48000]
  assisted.first_repairs[1]['legacy ']='private-note'
  manual.private_notes={' kept':true}
  assert.deepEqual(run(),before)
  assisted.first_repairs[1].kept=false
  assert.throws(run,/Too many assisted repair entries/)
  assisted.first_repairs[1].kept=null
  delete assisted.reversed_edits
  const incomplete=run()
  assert.equal(incomplete.status,'incomplete')
  assert.deepEqual(incomplete.missing,['assisted.reversed_edits'])
})
