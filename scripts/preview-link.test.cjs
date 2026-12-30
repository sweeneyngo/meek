const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {spawnSync} = require('node:child_process')
const {wav,rate} = require('./paired-fixture.cjs')
const compare = require('./compare.cjs')
const {blank,printDigest,review} = require('./listen.cjs')
const {seal,reviewPreview} = require('./preview-link.cjs')

// Synthetic reports, prints and decisions only. Exercise compare's actual
// shuffled order and its private playback fingerprint.
function fixture(t,role='leveling') {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-preview-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const trial=path.join(root,'trial'), eq=role==='low_mid'
  fs.mkdirSync(trial)
  const inputs=[root,trial].map((dir,i)=>{
    const file=path.join(dir,'mix.wav')
    fs.writeFileSync(file,wav(n=>Math.sin(2*Math.PI*(360+90*i)*n/rate),0.1,3*rate))
    return file
  })
  const prints=inputs.map(printDigest)
  const dirs=(eq?['listen','control']:['listen']).map(name=>path.join(trial,name))
  const cards=dirs.map((dir,i)=>compare([...inputs,dir,String(i*rate),String((i+1)*rate)]))
  const monitors=cards.map(({start_frame,end_frame_exclusive,residual_lu})=>({start_frame,end_frame_exclusive,residual_lu}))
  const original={project:'Space',passed:true,frames:3*rate,sample_rate:rate,failures:[],
    processing:{variant:'Space',stages:[{role,track:'Vocal',effect:eq?'ReaEQ':'ReaComp',slot:0,status:'confirmed'}]}}
  const revision=structuredClone(original)
  revision.project='Trial'
  revision.processing.stages[0].status='bypassed'
  revision.comparison={rollback_project:'Space',backing_identical:true,listening:'pending',trial_bypass:role,monitor:monitors[0]}
  if (eq) revision.comparison.eq_check={lift_vocal_db:null,control_monitor:monitors[1]}
  const token=path.join(trial,'listen.sha256')
  const reports=[root,trial].map(d=>path.join(d,'verified.json'))
  function issue() {
    const bytes=[original,revision].map(r=>JSON.stringify(r,null,2)+'\n')
    bytes.forEach((b,i)=>fs.writeFileSync(reports[i],b))
    fs.writeFileSync(token,seal(bytes,prints,cards)+'\n')
  }
  issue()
  function complete(dir) {
    const file=path.join(dir,'rating.json')
    const card=JSON.parse(fs.readFileSync(file,'utf8'))
    card.preferred='tie'
    card.A.damage=true
    card.B.damage=false
    card.A.first_repair='private-note'
    fs.writeFileSync(file,JSON.stringify(card))
  }
  const opened=[], read=fs.readFileSync
  t.mock.method(fs,'readFileSync',function(file,...args) {
    if (path.basename(file)==='reveal.json') opened.push(file)
    return read.call(this,file,...args)
  })
  const reject=()=>assert.throws(()=>reviewPreview(root,true),/^Error: Check the linked two-way preview/)
  return {root,inputs,dirs,opened,complete,token,reports,revision,issue,reject}
}

test('check the entire EQ pair before opening either key, and keep the CLI blind',t=>{
  const {root,dirs,opened,complete,token,reports,reject}=fixture(t,'low_mid')
  const cli=()=>spawnSync(process.execPath,[path.join(__dirname,'preview-link.cjs'),root],
    {encoding:'utf8',windowsHide:true,timeout:10000})
  complete(dirs[0])
  assert.equal(reviewPreview(root,true).status,'pending')
  complete(dirs[1])
  assert.equal(reviewPreview(root).status,'ready')
  const control=path.join(dirs[1],'rating.json'), saved=fs.readFileSync(control)
  fs.unlinkSync(control)
  reject()
  fs.copyFileSync(path.join(dirs[0],'rating.json'),control)
  reject()
  fs.writeFileSync(control,saved)
  const before=[token,...reports].map(file=>fs.readFileSync(file))
  const result=cli()
  assert.deepEqual(JSON.parse(result.stdout),{status:'ready',passages:2})
  assert.deepEqual(opened,[])
  const revealed=reviewPreview(root,true)
  assert.equal(revealed.status,'revealed')
  assert.equal(opened.length,2)
  assert(revealed.passages.every(p=>p.preferred_input==='tie' && p.damaged_inputs.length===1))
  assert.doesNotMatch(JSON.stringify(revealed),/private-|trial_id|source_set|[a-f0-9]{64}/)
  assert.deepEqual([token,...reports].map(file=>fs.readFileSync(file)),before)
  fs.unlinkSync(token)
  const bad=cli()
  assert.equal(bad.status,1)
  assert.doesNotMatch(bad.stdout+bad.stderr,/private-|\.wav|[a-f0-9]{64}/)
})

test('reject stale reports, wrong rollback, reordered or modified whole prints and playback edits before reveal',t=>{
  const {inputs,dirs,opened,complete,token,reports,revision,issue,reject}=fixture(t)
  complete(dirs[0])
  for (const file of [token,...reports,...inputs,path.join(dirs[0],'Compare.lua'),path.join(dirs[0],'A.wav')]) {
    const saved=fs.readFileSync(file)
    const changed=Buffer.from(saved)
    changed[changed.length-4]^=1 // Last sample lies outside the excerpt for both full prints.
    fs.writeFileSync(file,changed)
    reject()
    fs.writeFileSync(file,saved)
  }
  const [a,b]=inputs.map(file=>fs.readFileSync(file))
  fs.writeFileSync(inputs[0],b)
  fs.writeFileSync(inputs[1],a)
  reject()
  fs.writeFileSync(inputs[0],a)
  fs.writeFileSync(inputs[1],b)
  fs.appendFileSync(reports[0],' ')
  reject()
  revision.comparison.rollback_project='Meek'
  issue()
  reject()
  assert.deepEqual(opened,[])
})

test('another valid card for the same range and prints cannot replace the original',t=>{
  const {root,inputs,dirs:[dir],complete,opened,reject}=fixture(t,'de_essing')
  fs.renameSync(dir,path.join(root,'saved'))
  reject()
  compare([...inputs,dir,'0',String(rate)])
  complete(dir)
  assert.equal(review([dir]).status,'ready')
  reject()
  // Legacy comparisons remain individually readable without a link.
  const file=path.join(dir,'monitor.json')
  const {source_set,trial_id,check,...legacy}=JSON.parse(fs.readFileSync(file,'utf8'))
  const order={A_input:1,B_input:2}
  const rating=blank(dir,legacy,['A','B'],order)
  for (const [name,data] of Object.entries({monitor:legacy,reveal:order,rating}))
    fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(data))
  complete(dir)
  assert.equal(review([dir]).status,'ready')
  reject()
  assert.deepEqual(opened,[])
})
