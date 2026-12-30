const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const compare = require('./compare.cjs')
const { blank, review, expectSources } = require('./listen.cjs')

// All decisions below are synthetic test data in disposable folders.
const rating = 'rating.json', key = 'reveal.json'
const read = (dir,name) => JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'))
const write = (dir,name,data) => fs.writeFileSync(path.join(dir,name),JSON.stringify(data)+'\n')
function fixture(t,count) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'aa-receipts-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const inputs = [300,530,810].slice(0,count).map(hz=>{
    const file = path.join(root,'source-'+hz+'.wav')
    const tone = '0.1*sin(2*PI*'+hz+'*t)'
    execFileSync('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i',
      'aevalsrc='+tone+'|'+tone+':s=48000:d=1.1','-c:a','pcm_f32le',file],
    {windowsHide:true,timeout:15000})
    return file
  })
  return name=>{
    const dir = path.join(root,name)
    compare([...inputs,dir,'123','48123'])
    const card = read(dir,rating)
    assert(card.trial_id)
    assert.equal(card.start_frame,123)
    assert.equal(card.end_frame_exclusive,48123)
    assert.equal(card.preferred,null)
    for (const k of 'ABC'.slice(0,count)) assert.deepEqual(card[k],{first_repair:null,damage:null})
    if (count===2) assert(!Object.hasOwn(card,'C'))
    return {dir,card,inputs}
  }
}

test('no key is read until every passage is complete and reveal is requested',t=>{
  const make = fixture(t,2)
  const first = make('z'), second = make('a')
  const dirs = [first.dir,second.dir]
  assert.notEqual(first.card.trial_id,second.card.trial_id)
  assert.throws(()=>review([first.dir,first.dir],true),/Duplicate comparison/)
  const reads = []
  const original = fs.readFileSync
  const spy = t.mock.method(fs,'readFileSync',function(file,...args) {
    if (typeof file==='string' && path.basename(file)===key) reads.push(file)
    return original.call(this,file,...args)
  })
  // Removing both keys also catches implementations that cached a reader.
  for (const dir of dirs) fs.renameSync(path.join(dir,key),path.join(dir,'hidden'))
  function blind(status,reveal) {
    const result = review(dirs,reveal)
    assert.equal(result.status,status)
    assert.doesNotMatch(JSON.stringify(result),/preferred_input|damaged_inputs|[ABC]_input|private-sentinel/)
    assert.equal(reads.length,0)
  }
  first.card.preferred = 'A'
  first.card.A.damage = false
  first.card.B.damage = true
  first.card.B.first_repair = 'private-sentinel'
  write(first.dir,rating,first.card)
  second.card.A.damage = second.card.B.damage = false
  write(second.dir,rating,second.card)
  blind('pending',true) // The final preference is missing.
  second.card.preferred = 'tie'
  second.card.B.damage = null
  write(second.dir,rating,second.card)
  blind('pending',true) // A false damage flag is a decision, null is not.
  second.card.B.damage = false
  write(second.dir,rating,second.card)
  blind('ready',false)
  spy.mock.restore()
  for (const dir of dirs) fs.renameSync(path.join(dir,'hidden'),path.join(dir,key))
  const order = read(first.dir,key)
  for (const list of [dirs,[...dirs].reverse()]) {
    const result = review(list,true)
    assert.equal(result.status,'revealed')
    assert.deepEqual(result.passages.map(p=>[p.preferred_input,p.damaged_inputs]),
      list.map(dir=>dir===first.dir ? [order.A_input,[order.B_input]] : ['tie',[]]))
    assert(!JSON.stringify(result).includes('private-sentinel'))
  }
  assert.deepEqual(read(first.dir,rating),first.card)
  assert.deepEqual(read(second.dir,rating),second.card)

  // Same excerpt, same number of takes, independent trial identities.
  for (const name of [rating,key]) {
    const a = read(first.dir,name), b = read(second.dir,name)
    write(first.dir,name,b)
    write(second.dir,name,a)
    assert.throws(()=>review(dirs,name===key))
    write(first.dir,name,a)
    write(second.dir,name,b)
  }
  fs.unlinkSync(path.join(second.dir,rating))
  assert.throws(()=>review(dirs))
})

test('three takes support unknown repairs and unsure votes but reject malformed decisions and orders',t=>{
  const {dir,card} = fixture(t,3)('three')
  const order = read(dir,key)
  card.preferred = 'C'
  card.A.damage = true
  card.B.damage = true
  card.C.damage = false
  write(dir,rating,card)
  const [p] = review([dir],true).passages
  assert.equal(p.preferred_input,order.C_input)
  assert.deepEqual([...p.damaged_inputs].sort(),[order.A_input,order.B_input].sort())
  // A duplicate can disappear during parsing and leave the original fingerprint intact.
  for (const [name,field] of [[key,'A_input'],['monitor.json','start_frame']]) {
    const file = path.join(dir,name)
    const original = fs.readFileSync(file,'utf8')
    fs.writeFileSync(file,original.replace('{','{"'+field+'":null,'))
    assert.throws(()=>review([dir],true),name===key ? /saved order/ : /Duplicate comparison field/)
    fs.writeFileSync(file,original)
  }
  card.preferred = 'unsure'
  write(dir,rating,card)
  assert.equal(review([dir],true).passages[0].preferred_input,'unsure')
  for (const bad of [
    {preferred:'D'}, {preferred:1}, {start_frame:124}, {end_frame_exclusive:48124},
    {A:{...card.A,damage:'false'}}, {B:{...card.B,first_repair:'  \t'}},
    {C:{...card.C,first_repair:42}}
  ]) {
    write(dir,rating,{...card,...bad})
    assert.throws(()=>review([dir],true))
  }
  write(dir,rating,card)
  for (const C_input of [order.A_input,0,4,'3',undefined]) {
    write(dir,key,{...order,C_input})
    assert.equal(review([dir]).status,'ready')
    assert.throws(()=>review([dir],true))
  }
  write(dir,key,{...order,A_input:order.B_input,B_input:order.A_input})
  assert.throws(()=>review([dir],true))
})

for (const count of [2,3]) test(count+'-way ordered sources stay bound to playback and private even for mixed legacy reviews',t=>{
  const make = fixture(t,count)
  const a = make('new').dir, b = make('legacy').dir
  const monitor = read(a,'monitor.json')
  const identity = monitor.source_set
  for (const source_set of [undefined,'invalid','0'.repeat(64)]) {
    write(a,'monitor.json',{...monitor,source_set})
    assert.throws(()=>review([a]),/Invalid comparison sources|Comparison files changed/)
  }
  write(a,'monitor.json',monitor)
  // Recreate a valid earlier folder that predates the ordered source check.
  const {source_set,trial_id,check,...older} = read(b,'monitor.json')
  const order = read(b,key)
  write(b,rating,blank(b,older,[...'ABC'].slice(0,count),order))
  write(b,key,order)
  write(b,'monitor.json',older)
  assert.equal(review([b]).status,'pending')
  for (const dir of [a,b]) fs.renameSync(path.join(dir,key),path.join(dir,'hidden'))
  let observed
  const result = review([b,a],true,(_,sets)=>{ observed=sets })
  assert.deepEqual(observed,[null,identity])
  assert.equal(result.status,'pending')
  assert(!JSON.stringify(result).includes(identity))
  assert.doesNotMatch(JSON.stringify(result),/source_set|sourceSet/)
})

test('two-way source validation rejects missing or different prints before opening any key',t=>{
  const make=fixture(t,2)
  const {dir,card,inputs}=make('current'), legacy=make('old').dir
  const {source_set,trial_id,check,...older}=read(legacy,'monitor.json')
  const order=read(legacy,key)
  const old=blank(legacy,older,['A','B'],order)
  write(legacy,key,order)
  write(legacy,'monitor.json',older)
  const expected=expectSources(inputs)
  let reads=0
  const original=fs.readFileSync
  t.mock.method(fs,'readFileSync',function(file,...args) {
    if (path.basename(file)===key) reads++
    return original.call(this,file,...args)
  })
  assert.equal(review([dir],true,expected).status,'pending')
  for (const [folder,value] of [[dir,card],[legacy,old]]) {
    value.preferred='tie'
    value.A.damage=value.B.damage=false
    write(folder,rating,value)
  }
  assert.equal(review([dir],false,expected).status,'ready')
  assert.throws(()=>review([dir,legacy],true,expected),/source/i)
  assert.throws(()=>review([dir],true,expectSources([...inputs,inputs[0]])),/incompatible source/)
  assert.throws(()=>review([dir],true,expectSources([inputs[0],path.join(dir,'private-missing.wav')])),
    {message:'Cannot read source prints'})
  assert.throws(()=>review([dir],true,expectSources([...inputs].reverse())),/source/i)
  const monitor=read(dir,'monitor.json')
  write(dir,'monitor.json',{...monitor,source_set:'f'.repeat(64)})
  assert.throws(()=>review([dir],true,expected),/Comparison files changed/)
  write(dir,'monitor.json',monitor)
  // Change one sample past the excerpt, leaving the original card and clips intact.
  const bytes=fs.readFileSync(inputs[1])
  const changed=Buffer.from(bytes)
  changed[changed.length-4]^=1
  fs.writeFileSync(inputs[1],changed)
  assert.throws(()=>review([dir],true,expected),/source/i)
  fs.writeFileSync(inputs[1],bytes)
  assert.equal(reads,0)
  const unavailable={message:'Ratings changed or became unreadable. Finish saving and review again.'}
  assert.throws(()=>review([dir],false,()=>write(dir,rating,{...card,preferred:null})),unavailable)
  assert.equal(review([dir],true).status,'pending')
  write(dir,rating,card)
  assert.throws(()=>review([dir],true,()=>fs.unlinkSync(path.join(dir,rating))),unavailable)
  assert.equal(reads,0)
  write(dir,rating,card)
  const current=review([dir],true,expected)
  assert.equal(current.status,'revealed')
  assert(!JSON.stringify(current).includes(source_set))
  assert.equal(review([legacy],true).status,'revealed')
  assert.equal(reads,2)
})

test('duplicate rating fields cannot silently overwrite a pending judgment',t=>{
  const {dir,card} = fixture(t,2)('private-sentinel')
  const file = path.join(dir,rating)
  card.A.first_repair = 'private-sentinel "damage": null, { "B": "\\:" }'
  const text = JSON.stringify(card,null,2)
  fs.writeFileSync(file,text)
  assert.equal(review([dir],true).status,'pending')
  for (const [key,duplicate] of [
    ['"damage":','"damage": true, "damage":'],
    ['"preferred":','"preferred": "A", "prefer\\u0072ed":'],
    ['"B":','"B": {}, "B":']
  ]) {
    const input = text.replace(key,duplicate)
    fs.writeFileSync(file,input)
    assert.throws(()=>review([dir],true),{message:'Passage 1 | Duplicate rating field'})
    assert.equal(fs.readFileSync(file,'utf8'),input)
  }
})

test('a second spelling of a decision cannot hide damage or turn a missing vote into a tie',t=>{
  const make=fixture(t,3)
  const first=make('complete'), last=make('private-sentinel')
  const dirs=[first.dir,last.dir]
  for (const {dir,card} of [first,last]) {
    card.preferred='tie'
    for (const label of 'ABC') card[label].damage=false
    write(dir,rating,card)
  }
  const {dir,card}=last
  const order=read(dir,key)
  const reads=[]
  const original=fs.readFileSync
  t.mock.method(fs,'readFileSync',function(file,...args) {
    if (typeof file==='string' && path.basename(file)===key) reads.push(file)
    return original.call(this,file,...args)
  })
  for (const bad of [
    {...card,C:{...card.C,'damage ':true}},
    {...card,Preferred:null},
    {...card,c:{damage:true,first_repair:'private-sentinel'}},
    {...card,'private-sentinel':true}
  ]) {
    write(dir,rating,bad)
    assert.throws(()=>review(dirs,true),{message:'Passage 2 | Unexpected rating field'})
    assert.deepEqual(reads,[])
    assert.deepEqual(read(dir,rating),bad)
  }
  card.C.damage=true
  card.preferred=null
  write(dir,rating,card)
  const pending=review(dirs,true)
  assert.equal(pending.status,'pending')
  assert.deepEqual(pending.passages[1].missing,['preferred'])
  assert.deepEqual(reads,[])
  for (const preferred of ['tie','unsure','C']) {
    write(dir,rating,{...card,preferred})
    const p=review(dirs,true).passages[1]
    assert.equal(p.preferred_input,preferred==='C'?order.C_input:preferred)
    assert.deepEqual(p.damaged_inputs,[order.C_input])
  }
})

test('stale measurements or playback files stop review without exposing paths or notes',t=>{
  const {dir} = fixture(t,2)('private-sentinel')
  const m = read(dir,'monitor.json')
  for (const stale of [
    {...m,residual_lu:0.5}, {...m,A:{...m.A,true_peak_dbtp:0}},
    {...m,B:{...m.B,trim_db:1}}, {...m,A:{...m.A,lufs:-70}},
    {...m,A:{...m.A,trim_db:m.A.trim_db-0.5}}
  ]) {
    write(dir,'monitor.json',stale)
    assert.throws(()=>review([dir]))
  }
  write(dir,'monitor.json',m)
  for (const name of ['Compare.lua','B.wav']) {
    const file = path.join(dir,name)
    const bytes = fs.readFileSync(file)
    fs.appendFileSync(file,'!')
    assert.throws(()=>review([dir]),/files changed/)
    fs.writeFileSync(file,bytes)
  }
  assert.equal(review([dir]).status,'pending')
  fs.writeFileSync(path.join(dir,rating),'{"first_repair":private-sentinel}')
  assert.throws(()=>review([dir]),e=>!e.message.includes('private-sentinel'))
})
