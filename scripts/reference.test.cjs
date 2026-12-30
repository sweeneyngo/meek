const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const script = path.join(__dirname,'reference.cjs')
const metrics = ['low_mid_db','high_db','dynamics_db','side_db']
const hidden = /private-artist|hidden-title|lib-secret|ref-private|candidate-secret|hidden-phrase/i

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'private-artist '))
  t.after(() => fs.rmSync(root,{ recursive:true, force:true }))
  const library = path.join(root,'lib-secret')
  function invoke(ok, args) {
    const proc = spawnSync(process.execPath,[script,'--library',library,...args],
      { cwd:root, encoding:'utf8', windowsHide:true, timeout:30000 })
    if (proc.error) throw proc.error
    assert.equal(proc.status===0,ok,proc.stderr+proc.stdout)
    const result = JSON.parse(proc.stdout)
    assert.equal(result.ok,ok)
    if (ok) assert.equal(result.version,result.record?.passage ? 7 : args.includes('--song')||result.record?.song ? 2 : 1)
    else assert(result.error)
    if (!ok || args[0]==='compare') {
      assert.doesNotMatch(proc.stdout+proc.stderr, hidden)
      assert(!proc.stdout.includes(path.basename(root)))
    }
    return result
  }
  // The second half is brighter. Both halves include level variation and stereo side energy.
  function generate(name, gain) {
    const file = path.join(root,name)
    const wave = shift => gain+'*(0.7+0.2*sin(2*PI*t))*(0.24*sin(2*PI*350*t)+'+
      String.raw`(0.02+0.15*gte(t\,2))*sin(2*PI*7000*t)+0.08*sin(2*PI*`+shift+'*t))'
    const proc = spawnSync('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i',
      'aevalsrc='+wave(1100)+'|'+wave(1700)+':s=48000:d=4','-metadata','title=hidden-title',
      '-c:a','pcm_f32le',file],{ encoding:'utf8', windowsHide:true, timeout:10000 })
    assert.equal(proc.status,0,proc.stderr)
    return file
  }
  return { library, generate, run:(...args)=>invoke(true,args), fail:(...args)=>invoke(false,args) }
}

function passage(file, section='verse', start=0, end=2) {
  return ['--file',file,'--section',section,'--start',String(start),'--end',String(end)]
}

test('empty library is read-only and a local record can be inspected and removed', t => {
  const { library, generate, run, fail } = fixture(t)
  const input = generate('private-artist.wav',1)
  const original = fs.readFileSync(input)
  assert.deepEqual(run('list').records,[])
  const empty = run('compare',...passage(input))
  assert.equal(empty.count,0)
  assert.deepEqual(empty.groups,[])
  assert(!fs.existsSync(library))
  const id = 'ref-private_1'
  const add = ['add','--id',id,'--type','master']
  const { record } = run(...add,...passage(input))
  assert.equal(record.id,id)
  assert.equal(record.type,'master')
  assert.equal(record.section,'verse')
  assert.equal(record.start,0)
  assert.equal(record.end,2)
  assert(record.version_uncertainty)
  for (const key of metrics) assert(Number.isFinite(record.metrics[key]),key)
  fail(...add,...passage(input,'chorus',2,4))
  assert.deepEqual(run('inspect','--id',id).record,record)
  assert.deepEqual(run('list').records,[record])
  // Reject stored media, including copies hidden behind renamed files.
  let bytes=0
  for (const name of fs.readdirSync(library,{recursive:true})) {
    const file = path.join(library,name)
    const stat = fs.lstatSync(file)
    if (stat.isDirectory()) continue
    assert(stat.isFile())
    bytes += stat.size
    const text = fs.readFileSync(file,'utf8')
    assert.doesNotMatch(text,/private-artist|hidden-title|lib-secret|RIFF|fLaC/)
  }
  assert(bytes>0 && bytes<16384)
  assert.equal(run('remove','--id',id).removed,true)
  assert.deepEqual(run('list').records,[])
  fail('inspect','--id',id)
  assert(fs.readFileSync(input).equals(original))
})

test('comparison ignores gain, distinguishes passages and keeps source types separate', t => {
  const { generate,run } = fixture(t)
  const reference = generate('private-artist.wav',1)
  const candidate = generate('candidate-secret.wav',0.5)
  const types = ['master','estimate','personal']
  for (const type of types) {
    run('add','--id','ref-private-'+type,'--type',type,...passage(reference))
  }
  run('add','--id','ref-private-later','--type','master',...passage(reference,'chorus',2,4))
  const result = run('compare',...passage(candidate))
  assert.equal(result.section,'verse')
  assert.equal(result.count,3)
  assert.deepEqual(result.groups.map(g=>g.type).sort(),types.slice().sort())
  assert(result.limitations.length>0)
  for (const g of result.groups) {
    assert.equal(g.count,1)
    assert(g.version_uncertainty)
    for (const key of metrics) {
      assert(Number.isFinite(g.median[key]),key)
      assert(Number.isFinite(g.delta[key]) && Math.abs(g.delta[key])<=0.1,key)
      assert(Math.abs(result.metrics[key]-g.median[key])<=0.1,key)
    }
  }
  const later = run('compare','--type','master',...passage(candidate,'chorus',2,4))
  assert.equal(later.count,1)
  assert(later.metrics.high_db>result.metrics.high_db+5)
  const chosen = run('compare','--type','personal',...passage(candidate))
  assert.deepEqual(chosen.groups,result.groups.filter(g=>g.type==='personal'))
  assert.equal(chosen.count,1)

  // With two masters the midpoint should sit above the softer high band.
  run('add','--id','ref-private-bright','--type','master',...passage(reference,'verse',2,4))
  const { groups:[combined] } = run('compare','--type','master',...passage(candidate))
  assert.equal(combined.count,2)
  const expected = (result.metrics.high_db+later.metrics.high_db)/2
  assert(Math.abs(combined.median.high_db-expected)<0.1)
  assert(combined.delta.high_db<0)
  assert(Math.abs(combined.delta.high_db-(result.metrics.high_db-expected))<0.1)
})

// Ten 100 ms blocks. Round to float before applying a whole-file gain to
// the same samples. Opposite channel signs change width but preserve power.
function gateInput(library,depth,gainDb,strong=2,peak=.125) {
  const {wav,rate}=require('./paired-fixture.cjs')
  const file=path.join(path.dirname(library),'candidate-secret.wav')
  const quiet=peak*10**(depth/20)
  const data=wav(i=>{
    const level=i<strong*rate/10?peak:quiet
    return Math.fround(i%48<24?level:-level)
  },10**(gainDb/20))
  for(let i=0;i<rate;i++) {
    const right=data.length-8*(rate-i)+4
    if (i%24<12) data.writeFloatLE(-data.readFloatLE(right),right)
  }
  fs.writeFileSync(file,data)
  return passage(file,'verse',0,1)
}

test('float32 gain changes keep ties at the relative activity gate out of dynamics',t=>{
  const {library,run,fail}=fixture(t)
  const read=(depth,gain)=>run('compare',...gateInput(library,depth,gain)).metrics
  // At unity gain the quantized ratio lies just above the cutoff. At -11 dB
  // it lies just below. Neither should add eight quiet blocks to the spread.
  const original=read(-60,0)
  assert.equal(original.dynamics_db,0)
  for (const gain of [0,-11,-94]) {
    if (gain!==0) assert.deepEqual(read(-60,gain),original)
    assert.equal(read(-59.99,gain).dynamics_db,59.99)
    assert.equal(read(-60.01,gain).dynamics_db,0)
  }
  // Bracket the one-ppm power tolerance with 0.5 and 1.5 ppm offsets.
  assert.equal(read(-60+10*Math.log10(1+.5e-6),0).dynamics_db,0)
  assert.equal(read(-60+10*Math.log10(1+1.5e-6),0).dynamics_db,60)
  // The absolute silence floor still applies to the entire passage.
  assert.match(fail('compare',...gateInput(library,-60,-100)).error,/Silent/)
})

test('one strong block plus threshold ties cannot establish activity or alter saved records',t=>{
  const {library,run,fail}=fixture(t)
  const add=(id,...clip)=>['add','--id',id,'--type','master',...clip]
  const saved=run(...add('saved',...gateInput(library,-59.99,0,1))).record
  const stored=path.join(library,'.aa-references','ref-saved.json')
  const bytes=fs.readFileSync(stored)
  // 1000/8192 and 1/8192 are exactly representable in the input.
  for (const [gain,peak] of [[0,1000/8192],[0,.125],[-11,.125]]) {
    const args=gateInput(library,-60,gain,1,peak)
    assert.equal(fail(...add('weak',...args)).error,'Insufficient active audio')
  }
  assert.deepEqual(run('list').records,[saved])
  assert.deepEqual(fs.readFileSync(stored),bytes)
})

test('unsafe IDs, silence, invalid sections and ranges leave no usable record', t => {
  const { generate,run,fail } = fixture(t)
  const input = generate('candidate-secret.wav',1)
  const silence = generate('silence.wav',0)
  for (const id of ['../escape','..\\escape','bad/name','aux','CON','a'.repeat(65)]) {
    fail('add','--id',id,'--type','master',...passage(input))
  }
  const add = ['add','--id','ref-private-test','--type','master']
  fail(...add,...passage(silence))
  fail(...add,...passage(input,'invalid'))
  fail(...add,...passage(input,'verse',1,5))
  fail(...add,...passage(input,'verse',2,1))
  fail('add','--id','ref-private-test','--type','invalid',...passage(input))
  fail('compare',...passage(input+'.missing'))
  assert.deepEqual(run('list').records,[])
})

test('song-aware CLI compares one role at a time, counts songs and omits private keys', t => {
  const {run,fail,generate}=fixture(t)
  const input=generate('candidate-secret.wav',1)
  const add=(id,...labels)=>run('add','--id',id,'--type','master',...labels,...passage(input))
  add('old')
  const group=['--song','private-artist','--role','mix']
  for (const id of ['one','two']) {
    const {record}=add(id,...group)
    assert.equal(record.version,2)
    assert.deepEqual(record,run('inspect','--id',id).record)
  }
  add('three','--song','private-artist','--role','wet')
  add('four','--song','candidate-secret','--role','mix')
  const compare=(...labels)=>run('compare',...labels,...passage(input))
  const result=compare('--song','Candidate-Secret','--role','mix')
  assert.equal(result.count,1)
  assert.deepEqual(result.excluded,{self:1,unmatched:1,legacy:1,invalid:0})
  assert.equal(result.groups[0].count,1)
  assert.equal(result.reason,'limited_reference_evidence')
  assert.equal(result.prominence.status,'unavailable')
  assert.equal(result.depth.status,'unavailable')
  const legacy=compare()
  assert.equal(legacy.count,1)
  assert.equal(legacy.excluded_labelled,4)
  assert.equal(run('list').records.length,5)
  assert(run('remove','--id','three').removed)
  for (const labels of [['--role','mix'],['--song','absent'],['--song','../bad','--role','wet'],['--song','ok','--role','invalid']]) {
    fail('compare',...labels,...passage(input))
    fail('add','--type','master','--id','oops',...labels,...passage(input))
  }
  assert.equal(run('list').records.length,4)
})

test('single-signal passage keys stay local and require song and role',t=>{
  const {library,generate,run,fail}=fixture(t)
  const input=generate('candidate-secret.wav',1)
  const labels=['--song','private-artist','--role','mix']
  const add=['add','--type','master','--id','ref-private']
  const key=['--passage','hidden-phrase']
  const compare=['compare','--song','candidate-secret','--role','mix',...passage(input)]
  fail(...add,...key,...passage(input))
  fail(...add,...labels,...key,...key,...passage(input))
  fail(...add,...labels,'--passage','../hidden-phrase',...passage(input))
  fail(...compare,...key)
  assert(!fs.existsSync(library))
  const {record}=run(...add,...labels,...key,...passage(input))
  assert.equal(record.version,7)
  assert.equal(record.passage,'hidden-phrase')
  assert.deepEqual(run('inspect','--id',record.id).record,record)
  assert.equal(run('compare',...passage(input)).excluded_labelled,1)
  const addOther=(id,...extra)=>run('add','--type','master','--id',id,...labels,...extra,...passage(input,'verse',2,4))
  addOther('two','--passage','clip2')
  const before=run(...compare)
  const g=before.groups[0]
  assert.equal(g.passage_weighted_songs,1)
  assert.equal(g.incomplete_passage_songs,0)
  assert(g.delta.high_db<0)
  addOther('three','--passage','CLIP2')
  assert.deepEqual(run(...compare),before)
  addOther('four')
  const mixed=run(...compare).groups[0]
  assert.equal(mixed.passage_weighted_songs,0)
  assert.equal(mixed.incomplete_passage_songs,1)
  assert(mixed.delta.high_db<g.delta.high_db)
  assert(run('remove','--id','three').removed)
  const file=path.join(library,'.aa-references','ref-private.json')
  for (const change of [{version:2},{version:5},{passage:'../hidden-phrase'},{passage:undefined}]) {
    fs.writeFileSync(file,JSON.stringify({...record,...change}))
    fail(...compare)
  }
})
