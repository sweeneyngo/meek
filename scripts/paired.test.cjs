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
