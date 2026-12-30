const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const trial = require('./compare.cjs')

// An asymmetric float WAV with no leading metadata and known sample values.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aa monitor '))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = name => path.join(root,name)
  function tone(name, seconds, level, rate = 48000) {
    const frames = seconds * rate
    const b = Buffer.alloc(44 + frames * 8)
    b.write('RIFF')
    b.writeUInt32LE(b.length-8,4)
    b.write('WAVEfmt ',8)
    b.writeUInt32LE(16,16)
    b.writeUInt16LE(3,20)
    b.writeUInt16LE(2,22)
    b.writeUInt32LE(rate,24)
    b.writeUInt32LE(rate*8,28)
    b.writeUInt16LE(8,32)
    b.writeUInt16LE(32,34)
    b.write('data',36)
    b.writeUInt32LE(frames*8,40)
    for (let i=0;i<frames;i++) {
      b.writeFloatLE(level*Math.sin(2*Math.PI*457*i/rate),44+8*i)
      b.writeFloatLE(level*0.7*Math.cos(2*Math.PI*263*i/rate),48+8*i)
    }
    fs.writeFileSync(file(name),b)
    return b
  }
  return { file, tone }
}

function samples(wav) {
  for (let i=12;i+8<=wav.length;) {
    const size = wav.readUInt32LE(i+4)
    if (wav.toString('ascii',i,i+4)==='data') return wav.subarray(i+8,i+8+size)
    i += 8+size+size%2
  }
  assert.fail('Missing WAV data')
}

test('blind matched takes preserve sample placement, shorter tails and both originals', t => {
  const { file, tone } = fixture(t)
  const inputs = [file('private dry.wav'),file('private mix.wav')]
  const originals = [tone('private dry.wav',2,0.1),tone('private mix.wav',3,0.4)]
  const start = 24013, end = 120013
  const args = [...inputs,file('trial'),String(start),String(end)]
  const result = trial(args)
  const log = fs.readFileSync(file('trial/monitor.json'),'utf8')
  const {source_set,...summary} = JSON.parse(log)
  assert.match(source_set,/^[0-9a-f]{64}$/)
  assert.deepEqual(summary,result)
  for (const name of ['rating.json','reveal.json','Compare.lua'])
    assert(!fs.readFileSync(file('trial/'+name),'utf8').includes(source_set))
  assert(result.trial_id && !log.includes('_input'))
  assert(!log.includes('private'))
  assert.equal(result.start_frame,start)
  assert.equal(result.end_frame_exclusive,end)
  const reveal = JSON.parse(fs.readFileSync(file('trial/reveal.json'),'utf8'))
  assert.deepEqual([reveal.A_input,reveal.B_input].sort(),[1,2])
  assert(result.residual_lu<=0.2 && Math.abs(result.A.lufs-result.B.lufs)<=0.200001)
  for (const letter of ['A','B']) {
    const index = reveal[letter+'_input']-1
    const read = samples(fs.readFileSync(file('trial/'+letter+'.wav')))
    const expected = Buffer.alloc((end-start)*8)
    samples(originals[index]).copy(expected,0,start*8,end*8)
    assert(read.equals(expected), 'Trims must not be printed into the WAVs')
    assert(result[letter].true_peak_dbtp<0)
    if (index===1) assert(result[letter].trim_db < -10)
    else assert.equal(result[letter].trim_db,0)
    assert(fs.readFileSync(inputs[index]).equals(originals[index]))
  }
  const lua = fs.readFileSync(file('trial/Compare.lua'),'utf8')
  assert(lua.includes('local frames=96000'))
  assert(lua.includes('local trims={'+result.A.trim_db+','+result.B.trim_db+'}'))
  assert(!lua.includes('private'))
  assert.throws(() => trial(args),{code:'EEXIST'})
  assert.equal(fs.readFileSync(file('trial/monitor.json'),'utf8'),log)
})

test('silent passages, wrong rates and out-of-range selections never publish a trial', t => {
  const { file, tone } = fixture(t)
  tone('ref.wav',2,0.1)
  tone('silent.wav',2,0)
  tone('wrong.wav',2,0.2,44100)
  const compare = (name,start,end) => trial([file('ref.wav'),file(name),file('invalid'),start,end])
  assert.throws(() => compare('wrong.wav','0','48000'),/48 kHz/)
  assert.throws(() => compare('ref.wav','0','48000.5'),/passage/)
  assert.throws(() => compare('ref.wav','0','96001'),/outside source/)
  assert.throws(() => compare('silent.wav','0','96000'),/silent or ungated/)
  for (const name of ['monitor.json','Compare.lua','reveal.json','rating.json']) {
    assert(!fs.existsSync(file('invalid/'+name)))
  }
})

test('a third take shares the same clock, loudness target and anonymous order', t => {
  const { file, tone } = fixture(t)
  // The last input has the lowest level and ends first. Keep its missing tail silent.
  const names = ['private manual.wav','private prepared.wav','private neutral.wav']
  const inputs = names.map((name,i) => tone(name, [4,3,2][i], [0.25,0.5,0.05][i]))
  const start=12039, end=156039
  const result = trial([...names.map(file),file('three'),String(start),String(end)])
  const read = name => fs.readFileSync(file('three/'+name),'utf8')
  const key = JSON.parse(read('reveal.json'))
  assert.deepEqual([key.A_input,key.B_input,key.C_input].sort(),[1,2,3])
  const {source_set,...summary} = JSON.parse(read('monitor.json'))
  assert.match(source_set,/^[0-9a-f]{64}$/)
  assert.deepEqual(summary,result)
  for (const name of ['rating.json','reveal.json','Compare.lua']) assert(!read(name).includes(source_set))
  assert.equal(result.start_frame,start)
  assert.equal(result.end_frame_exclusive,end)
  const loudness = []
  const trims = []
  for (const letter of 'ABC') {
    const i = key[letter+'_input']-1
    const expected = Buffer.alloc((end-start)*8)
    samples(inputs[i]).copy(expected,0,start*8,end*8)
    assert(samples(fs.readFileSync(file('three/'+letter+'.wav'))).equals(expected), 'Excerpt samples changed')
    assert(fs.readFileSync(file(names[i])).equals(inputs[i]))
    const level = result[letter]
    assert(level.true_peak_dbtp < 0)
    assert(i===2 ? level.trim_db===0 : level.trim_db < -10)
    loudness.push(level.lufs)
    trims.push(level.trim_db)
  }
  const range=Math.max(...loudness)-Math.min(...loudness)
  assert(range<=0.200001 && result.residual_lu===Number(range.toFixed(2)))
  assert(read('Compare.lua').includes('local trims={'+trims.join(',')+'}'))
  for (const name of ['Compare.lua','reveal.json','monitor.json']) assert(!read(name).includes('private'))
})

for (const count of [2,3]) test(count+'-way identity follows the complete ordered prints across folders and passages', t => {
  const {file,tone} = fixture(t)
  const names = ['one.wav','two.wav','three.wav']
  for (const [i,name] of names.entries()) tone(name,3,0.1*(i+1))
  const [a,b,...rest] = names.slice(0,count).map(file)
  const copy = file('renamed.wav')
  fs.copyFileSync(b,copy)
  function identity(dir,inputs,start=0) {
    const summary = trial([...inputs,file(dir),String(start),String(start+48000)])
    const {source_set} = JSON.parse(fs.readFileSync(file(dir+'/monitor.json'),'utf8'))
    assert(!JSON.stringify(summary).includes(source_set))
    return source_set
  }
  const original = identity('verse',[a,b,...rest])
  assert.equal(identity('chorus',[a,copy,...rest],48000),original)
  assert.notEqual(identity('swapped',[b,a,...rest]),original)
  // Changing one sample outside this passage must still identify a new print.
  const changed = fs.readFileSync(copy)
  changed.writeFloatLE(0,changed.length-4)
  fs.writeFileSync(copy,changed)
  assert.notEqual(identity('changed',[a,copy,...rest]),original)
})

test('batch fingerprints ordered sources once and creates independent anonymous passages', t => {
  const {file,tone} = fixture(t)
  const inputs = ['neutral.wav','manual.wav','prepared.wav'].map((name,i)=>{
    tone(name,3,0.1*(i+1))
    return file(name)
  })
  const jobs = [0,48444].map(start=>({out:file('private-set/'+start),start,end:start+48000}))
  const opens = []
  const open = fs.openSync
  const spy = t.mock.method(fs,'openSync',function(name,...args) {
    if (inputs.includes(name)) opens.push(name)
    return open.call(this,name,...args)
  })
  const results = trial.batch(inputs,jobs,()=>fs.mkdirSync(file('private-set')))
  spy.mock.restore()
  assert.deepEqual(opens,inputs)
  assert.equal(results.length,jobs.length)
  const identities = jobs.map(({out,start,end},i)=>{
    const read = name=>JSON.parse(fs.readFileSync(path.join(out,name),'utf8'))
    const {source_set,...summary} = read('monitor.json')
    assert.match(source_set,/^[0-9a-f]{64}$/)
    assert.deepEqual(results[i],summary)
    assert.deepEqual([summary.start_frame,summary.end_frame_exclusive],[start,end])
    assert.equal(read('rating.json').preferred,null)
    const key = read('reveal.json')
    for (const label of 'ABC') {
      const pcm = samples(fs.readFileSync(inputs[key[label+'_input']-1]))
      assert(samples(fs.readFileSync(path.join(out,label+'.wav'))).equals(pcm.subarray(8*start,8*end)))
    }
    return source_set
  })
  assert.equal(identities[0],identities[1])
  assert.notEqual(results[0].trial_id,results[1].trial_id)
  assert.doesNotMatch(JSON.stringify(results),/private-|source_set|_input|\.wav/)
})

test('batch rejects aliases, invalid media and any unplayable range before creating folders', t => {
  const {file,tone} = fixture(t)
  const [a,b,c] = ['a.wav','b.wav','c.wav'].map((name,i)=>{
    tone(name,i===2?2:3,0.1)
    return file(name)
  })
  tone('wrong.wav',3,0.1,44100)
  // Simulate a hard link on hosts that disallow creating links in temporary directories.
  const stat = fs.statSync
  t.mock.method(fs,'statSync',(name,...args)=>stat(name===file('alias.wav')?a:name,...args))
  const first = {out:file('first'),start:0,end:48000}
  const last = {out:file('last'),start:48000,end:96000}
  let writes = 0
  const run = (inputs,edit={})=>trial.batch(inputs,[first,{...last,...edit}],()=>writes++)
  assert.throws(()=>run([a,b]),/three/)
  for (const alias of [a,file('alias.wav')]) assert.throws(()=>run([a,b,alias]),/distinct/)
  assert.throws(()=>run([a,b,file('wrong.wav')]),/48 kHz/)
  assert.throws(()=>run([a,b,c],{end:96001}),/outside source/)
  for (const start of [-1,48000.5,'48000',48001]) assert.throws(()=>run([a,b,c],{start}),/passage/)
  for (const out of [a,first.out]) assert.throws(()=>run([a,b,c],{out}),/folder/)
  assert.equal(writes,0)
  assert(!fs.existsSync(first.out) && !fs.existsSync(last.out))
})

for (const mode of ['two-way','batch']) test(mode+' withholds the listening card if an input changes during extraction', t => {
  const {file,tone} = fixture(t)
  const inputs = ['one.wav','two.wav','three.wav'].map(name=>{
    tone(name,2,0.1)
    return file(name)
  })
  const out = file('trial')
  const mkdir = fs.mkdirSync
  t.mock.method(fs,'mkdirSync',function(name,...args) {
    if (name===out) fs.utimesSync(inputs[1],100,100)
    return mkdir.call(this,name,...args)
  })
  const run = mode==='batch' ? ()=>trial.batch(inputs,[{out,start:0,end:48000}]) :
    ()=>trial([...inputs.slice(0,2),out,'0','48000'])
  assert.throws(run,/Input changed/)
  for (const name of ['rating.json','monitor.json','reveal.json','Compare.lua'])
    assert(!fs.existsSync(path.join(out,name)))
})

test('an ineligible third take prevents playback instead of falling back to a pair', t => {
  const { file, tone } = fixture(t)
  tone('ref.wav',3,0.1)
  tone('silent.wav',2,0)
  tone('wrong.wav',2,0.2,44100)
  tone('short.wav',1,0.1)
  const inputs = [file('ref.wav'),file('ref.wav')]
  const args = [file('invalid'),'48000','96000']
  assert.throws(() => trial([...inputs,file('wrong.wav'),...args]),/48 kHz/)
  assert.throws(() => trial([...inputs,file('short.wav'),...args]),/outside source/)
  assert.throws(() => trial([...inputs,...inputs,...args]),/two or three/)
  assert.throws(() => trial([...inputs,file('silent.wav'),...args]),/silent or ungated/)
  for (const name of ['monitor.json','Compare.lua','reveal.json','rating.json']) {
    assert(!fs.existsSync(file('invalid/'+name)))
  }
})
