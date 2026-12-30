const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {spawnSync} = require('node:child_process')
const {wav,rate} = require('./paired-fixture.cjs')
const {blank,orderedSources,printDigest} = require('./listen.cjs')
const {seal,reviewPreview} = require('./preview-link.cjs')
const {sealProjects,main} = require('./preview-verdict.cjs')

// Synthetic only. The EQ control deliberately reverses the main order.
function fixture(t,role='leveling',{samePassage,metadata=false,trim=0}={}) {
  const eq=role==='low_mid'
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-verdict-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const file=name=>path.join(root,name)
  const save=(name,value)=>fs.writeFileSync(file(name),value)
  const hash=name=>printDigest(file(name))
  for (const dir of ['session','trial']) fs.mkdirSync(file(dir))
  const manifest={schema:1}
  for (const [i,role] of ['vocal','instrumental'].entries()) {
    const name=role+'.wav'
    save('session/'+name,wav(n=>Math.sin(2*Math.PI*(320+110*i)*n/rate),0.1))
    manifest[role]={file:name,sha256:hash('session/'+name)}
  }
  save('session/manifest.json',JSON.stringify(manifest))
  const projects=['session/Space.rpp','session/Trial.rpp']
  projects.forEach((name,i)=>save(name,'<REAPER_PROJECT\r\n  BYPASS '+i+' 0 0\r\n>\r\n'))
  const inputs=['mix.wav','trial/mix.wav']
  const tone=(i,n)=>{
    const take=Math.floor(n/rate)===samePassage?0:i
    return Math.cos(2*Math.PI*(360+90*take)*n/rate)
  }
  inputs.forEach((name,i)=>save(name,wav(n=>tone(i,n),0.05,2*rate)))
  const cards=[], monitors=[], ratePassages=[]
  const source_set=orderedSources(inputs.map(file))
  const dirs=eq?['trial/listen','trial/control']:['trial/listen']
  for (const [i,dir] of dirs.entries()) {
    fs.mkdirSync(file(dir))
    const range={start_frame:i*rate,end_frame_exclusive:(i+1)*rate,residual_lu:0}
    const monitor={...range,rate,source_set}, key={A_input:1+i,B_input:2-i}
    for (const label of ['A','B']) {
      const other=i===samePassage && label==='B'
      monitor[label]={trim_db:other?trim:0,lufs:-26,true_peak_dbtp:-26}
      const clip=wav(n=>tone(key[label+'_input']-1,n+i*rate),0.05)
      if (other && metadata) clip[clip.indexOf('hidden-title')]^=1
      save(dir+'/'+label+'.wav',clip)
    }
    save(dir+'/Compare.lua','-- generated')
    const card=blank(file(dir),monitor,['A','B'],key)
    save(dir+'/monitor.json',JSON.stringify(monitor))
    save(dir+'/reveal.json',JSON.stringify(key))
    cards.push(monitor)
    monitors.push(range)
    ratePassages.push(([choice,damage=[]]=[null])=>{
      card.preferred=choice
      for (const label of ['A','B']) {
        const input=key[label+'_input']
        if (choice===input) card.preferred=label
        card[label].damage=damage===null?null:damage.includes(input)
        card[label].first_repair='private-note'
      }
      save(dir+'/rating.json',JSON.stringify(card))
    })
  }
  const original={passed:true,failures:[],project:'Space',frames:2*rate,sample_rate:rate,
    processing:{variant:'Space',stages:[{role,track:'Vocal',effect:eq?'ReaEQ':'ReaComp',slot:0,status:'confirmed'}]}}
  const trial=structuredClone(original)
  trial.project='Trial'
  trial.processing.stages[0].status='bypassed'
  trial.comparison={rollback_project:'Space',trial_bypass:role,backing_identical:true,listening:'pending',monitor:monitors[0]}
  if (eq) trial.comparison.eq_check={lift_vocal_db:null,control_monitor:monitors[1]}
  const reports=[original,trial].map(x=>JSON.stringify(x))
  save('verified.json',reports[0])
  save('trial/verified.json',reports[1])
  const link=seal(reports,inputs.map(hash),cards)
  save('trial/listen.sha256',link+'\n')
  save('trial/projects.sha256',sealProjects(link,...projects.map(hash),manifest)+'\n')
  const read=fs.readFileSync, opened=[]
  t.mock.method(fs,'readFileSync',function(p,...args) {
    if (path.basename(p)==='reveal.json') opened.push(p)
    return read.call(this,p,...args)
  })
  const rateCards=(...votes)=>ratePassages.forEach((set,i)=>set(votes[i]))
  return {root,file,save,hash,projects,manifest,opened,rateCards,reveal:()=>main(['--reveal',root])}
}

const unverified={status:'unverified',recommendation:null}
test('only explicit reveal after complete ratings can recommend a project',t=>{
  const {root,rateCards,reveal,opened,file,hash}=fixture(t)
  rateCards([2,null])
  assert.deepEqual(reveal(),{status:'pending',recommendation:null})
  rateCards([2])
  assert.deepEqual(main([root]),{status:'ready',recommendation:null})
  assert.deepEqual(main(['--reveal',root,'extra']),unverified)
  assert.deepEqual(opened,[])
  const before=()=>fs.readdirSync(root,{recursive:true}).filter(n=>fs.statSync(file(n)).isFile()).sort()
    .map(n=>path.basename(n)==='reveal.json'?fs.statSync(file(n)).mtimeMs:hash(n))
  const saved=before()
  const cmd=(...args)=>spawnSync(process.execPath,[path.join(__dirname,'preview-verdict.cjs'),...args,root],
    {encoding:'utf8',windowsHide:true,timeout:10000})
  const out=cmd('--reveal')
  assert.equal(out.status,0)
  assert.deepEqual(JSON.parse(out.stdout),{status:'revealed',preference:'revision',
    damage:{original:false,revision:false},recommendation:'audition_revision'})
  assert.deepEqual(before(),saved)
  fs.unlinkSync(file('trial/projects.sha256'))
  const legacy=cmd('--reveal')
  assert.equal(legacy.status,1)
  assert.deepEqual(JSON.parse(legacy.stdout),unverified)
  assert.doesNotMatch(out.stdout+legacy.stdout+legacy.stderr,/private-|\.rpp|[0-9a-f]{64}|trial_id|order/i)
  assert.equal(reviewPreview(root).status,'ready')
})

for (const [role,samePassage,metadata] of [
  ['leveling',0,false],['de_essing',0,true],['low_mid',0,false],['low_mid',1,true]
]) test(role+' retains review but withholds preference advice for identical playback in passage '+(samePassage+1),t=>{
  const {root,rateCards,reveal,opened,hash}=fixture(t,role,{samePassage,metadata})
  assert.notEqual(hash('mix.wav'),hash('trial/mix.wav'))
  const dir=samePassage?'trial/control/':'trial/listen/'
  assert.equal(hash(dir+'A.wav')===hash(dir+'B.wav'),!metadata)
  rateCards([2,null],[2])
  assert.deepEqual(reveal(),{status:'pending',recommendation:null})
  rateCards([2],[2])
  assert.deepEqual(main([root]),{status:'ready',recommendation:null})
  assert.deepEqual(opened,[])
  assert.deepEqual(reveal(),{status:'revealed',preference:'revision',
    damage:{original:false,revision:false},recommendation:null})
  const reviewed=reviewPreview(root,true)
  assert.equal(reviewed.passages.length,role==='low_mid'?2:1)
  assert.ok(reviewed.passages.every(p=>p.preferred_input===2))
  rateCards([1],[1])
  assert.equal(reveal().recommendation,null)
  rateCards([2,[2]],[2])
  assert.equal(reveal().recommendation,'reopen_original')
})

test('equal samples with different playback trims remain a distinct comparison',t=>{
  const {rateCards,reveal}=fixture(t,'leveling',{samePassage:0,trim:-0.01})
  rateCards([2])
  assert.equal(reveal().recommendation,'audition_revision')
})

test('opposite control order, independent damage flags and conflicting decisions',t=>{
  const {rateCards,reveal,opened}=fixture(t,'low_mid')
  rateCards([1])
  assert.equal(reveal().status,'pending')
  assert.deepEqual(opened,[])
  for (const [a,b,preference,recommendation] of [
    [[1],[1],'original','reopen_original'],[[2],[2],'revision','audition_revision'],
    [[1],[2],'conflict',null],[[2,[2]],[1],'conflict',null],
    [['tie'],['tie'],'tie',null],[[1],['tie'],'partial_tie',null],
    [[2],['unsure'],'unsure',null],[['unsure'],[2,[2]],'unsure',null],
    [[2],[2,[2]],'revision','reopen_original'],[['tie',[2]],['tie'],'tie','reopen_original'],
    [[1,[1]],[1],'original',null],[[2],[2,[1]],'revision',null],
    [[2,[1]],[2,[2]],'revision',null],[[1],[1,[1,2]],'original',null]
  ]) {
    rateCards(a,b)
    const flags=[...(a[1]??[]),...(b[1]??[])]
    assert.deepEqual(reveal(),{status:'revealed',preference,recommendation,
      damage:{original:flags.includes(1),revision:flags.includes(2)}})
  }
})

for (const dir of ['listen','control']) test('saving the '+dir+' rating during review withholds stale advice',t=>{
  const {file,rateCards,reveal,opened}=fixture(t,'low_mid')
  const rating=file('trial/'+dir+'/rating.json')
  const read=fs.readFileSync, open=fs.openSync
  let saveDuring
  function flagDamage() {
    const card=JSON.parse(read(rating,'utf8'))
    card[card.preferred].damage=true
    fs.writeFileSync(rating,JSON.stringify(card))
    saveDuring=null
  }
  t.mock.method(fs,'openSync',function(p,...args) {
    if (saveDuring==='prints' && p===file('trial/mix.wav')) flagDamage()
    return open.call(this,p,...args)
  })
  t.mock.method(fs,'readFileSync',function(p,...args) {
    const data=read.call(this,p,...args)
    if (saveDuring==='keys' && p===file('trial/control/reveal.json')) flagDamage()
    return data
  })
  for (const stage of ['prints','keys']) {
    rateCards([2],[2])
    opened.length=0
    saveDuring=stage
    assert.deepEqual(reveal(),unverified)
    assert.equal(saveDuring,null)
    assert.equal(opened.length,stage==='prints'?0:2)
    assert.deepEqual(reveal(),{status:'revealed',preference:'revision',
      damage:{original:false,revision:true},recommendation:'reopen_original'})
  }
})

test('missing, changed or swapped files prevent advice while ordinary review stays available',t=>{
  const {root,projects,manifest,rateCards,opened,reveal,file,save,hash}=fixture(t)
  rateCards([1])
  const refuse=()=>{
    assert.deepEqual(reveal(),unverified)
    assert.deepEqual(opened,[])
    assert.equal(reviewPreview(root).status,'ready')
  }
  const media=['session/vocal.wav','session/instrumental.wav']
  const read=name=>fs.readFileSync(file(name))
  for (const name of [...projects,...media,'trial/projects.sha256']) {
    const data=read(name)
    fs.unlinkSync(file(name))
    refuse()
    save(name,Buffer.concat([data,Buffer.from(' ')]))
    refuse()
    save(name,data)
  }
  const meta='session/manifest.json'
  const receipt='trial/projects.sha256', expected=read(receipt)
  save(receipt,sealProjects('0'.repeat(64),...projects.map(hash),manifest)+'\n')
  refuse()
  save(receipt,expected)
  fs.unlinkSync(file(meta))
  refuse()
  save(meta,JSON.stringify({...manifest,vocal:{...manifest.vocal,file:'../private.wav'}}))
  refuse()
  save(meta,JSON.stringify(manifest,null,2))
  assert.equal(main([root]).status,'ready')
  for (const [a,b] of [projects,media]) {
    const first=read(a), second=read(b)
    save(a,second)
    save(b,first)
    refuse()
    save(a,first)
    save(b,second)
  }
  save(media[0],read(media[1]))
  manifest.vocal.sha256=hash(media[0])
  save(meta,JSON.stringify(manifest))
  refuse()
})

test('a project edited during review withholds the recommendation',t=>{
  const {file,rateCards,reveal}=fixture(t)
  rateCards([2])
  const read=fs.readFileSync
  let changed=false
  t.mock.method(fs,'readFileSync',function(p,...args) {
    if (p===file('verified.json') && !changed) {
      fs.appendFileSync(file('session/Trial.rpp'),'private-edit')
      changed=true
    }
    return read.call(this,p,...args)
  })
  assert.deepEqual(reveal(),unverified)
  assert(changed)
})
