const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const script = path.join(__dirname,'reference.cjs')
const rate = 48000

// Orthogonal tones make the processed vocal's amplitude sqrt(.12² + .05²) = .13.
function wav(sample, gain, frames=rate) {
  const title = Buffer.from('hidden-title\0\0')
  const header = Buffer.from('RIFF....WAVEfmt ....................LIST....INFOINAM....')
  const data = Buffer.alloc(frames*8)
  for (let i=0;i<frames;i++) {
    const v = gain*sample(i)
    data.writeFloatLE(v,8*i)
    data.writeFloatLE(v,8*i+4)
  }
  const bytes = Buffer.concat([header,title,Buffer.from('data....'),data])
  for (const [offset,value] of [[4,bytes.length-8],[16,16],[24,rate],[28,8*rate],
    [40,12+title.length],[52,title.length],[header.length+title.length+4,data.length]]) {
    bytes.writeUInt32LE(value,offset)
  }
  bytes.set([3,0,2,0],20)
  bytes.set([8,0,32,0],32)
  return bytes
}

test('stems measures aligned passages privately and fails closed on unusable evidence', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'secret-session '))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const tone = (hz,amp) => i=>amp*Math.sin(2*Math.PI*hz*i/rate)
  const direct = tone(300,.12), returns = tone(700,.05), backing = tone(1100,.26)
  const vocal = i=>direct(i)+returns(i), file = i=>vocal(i)+backing(i)
  const name = role=>path.join(root,'private-'+role+'.wav')
  const pair = {direct:name('direct'),returns:name('returns')}
  const base = {file:name('file'),vocal:name('vocal'),backing:name('backing'),
    type:'personal',section:'verse',start:0,end:1}
  function write(gain) {
    for (const [role,sample] of Object.entries({direct,returns,backing,vocal,file})) {
      fs.writeFileSync(name(role),wav(sample,gain))
    }
  }
  function run(changes={},ok=true) {
    const args = Object.entries({...base,...changes}).filter(([,v])=>v!==null)
      .flatMap(([key,v])=>['--'+key,String(v)])
    const proc = spawnSync(process.execPath,[script,'stems',...args],
      {cwd:root,encoding:'utf8',windowsHide:true,timeout:30000})
    if (proc.error) throw proc.error
    assert.doesNotMatch(proc.stdout+proc.stderr,/private-|secret-session|hidden-title|\.wav/i)
    assert.equal(proc.status===0,ok,proc.stdout+proc.stderr)
    const result = JSON.parse(proc.stdout)
    assert.equal(result.ok,ok)
    if (ok && result.status!=='fallback') {
      assert.equal(result.reason,null)
      assert.equal(result.diagnostic,null)
    }
    return result
  }
  const close = (value,ratio)=>assert(Math.abs(value-20*Math.log10(ratio))<.02,String(value))
  for (const gain of [1,.25]) {
    write(gain)
    const result = run(pair)
    assert.equal(result.status,'measured')
    close(result.metrics.prominence_db.median,.5)
    close(result.metrics.depth_db.median,5/12)
  }
  for (const type of ['master','estimate']) {
    const result = run({type})
    assert.equal(result.status,type==='estimate'?'estimate':'measured')
    if (type==='estimate') assert.equal(result.metrics.uncertain,true)
    close(result.metrics.prominence_db.median,.5)
    assert.equal(result.metrics.depth_db,null)
  }
  fs.writeFileSync(name('late'),wav(i=>i<816?0:vocal(i-816),.25))
  fs.writeFileSync(name('silent'),wav(()=>0,.25))
  fs.writeFileSync(name('bed-only'),wav(backing,.25))
  function fallback(changes,code,source) {
    const result = run(changes)
    assert.equal(result.status,'fallback')
    assert.equal(result.metrics,null)
    assert.equal(typeof result.reason,'string')
    assert(result.reason.trim().length>0)
    assert.equal(result.diagnostic.code,code)
    assert.equal(result.diagnostic.pair,source)
    return result.diagnostic
  }
  fallback({vocal:name('late')},'sum_mismatch','vocal_backing')
  fallback({...pair,returns:name('silent')},'sum_mismatch','direct_returns')
  // Even a perfect sum with no vocal signal cannot establish prominence.
  const silent = fallback({file:name('bed-only'),vocal:name('silent')},
    'insufficient_overlap','vocal_backing')
  assert.equal(silent.active_blocks,10)
  assert.equal(silent.paired_blocks,0)
  assert.equal(silent.required_blocks,5)
  const quiet = run({file:name('silent'),backing:name('silent'),vocal:name('silent')})
  assert.equal(quiet.diagnostic.active_blocks,0)
  assert.match(quiet.reason,/Neither signal/)

  // A silent return can sum correctly. Withhold depth without losing prominence.
  const partial = run({type:'estimate',direct:name('vocal'),returns:name('silent')})
  assert.equal(partial.status,'estimate')
  assert.equal(partial.metrics.uncertain,true)
  close(partial.metrics.prominence_db.median,.5)
  assert.equal(partial.metrics.depth_db,null)
  assert.equal(partial.metrics.depth_status,'insufficient_overlap')
  assert.equal(partial.metrics.depth_active_blocks,10)
  assert.equal(partial.metrics.depth_blocks,0)
  fs.writeFileSync(name('short'),wav(backing,.25,rate/2))
  for (const changes of [{backing:name('short')},{file:name('missing')},{vocal:null},
    {direct:pair.direct},{returns:pair.returns},{role:'wet'},{type:'unknown'},{end:.5}]) {
    run(changes,false)
  }
  assert(fs.readdirSync(root).every(f=>f.startsWith('private-') && f.endsWith('.wav')))
})
