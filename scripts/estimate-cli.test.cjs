const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {spawnSync} = require('node:child_process')
const {rate,wav} = require('./paired-fixture.cjs')

test('delayed cross-channel bleed withholds estimated measurements before storage or comparison',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-session-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const library=path.join(root,'private-library')
  const inputs=new Map()
  function signals(bleed,quiet=false) {
    const options={}
    const buffers=['file','vocal','backing'].map(role=>{
      const bytes=wav(()=>0,1)
      options[role]=path.join(root,'private-'+role+(quiet?'quiet':Number(bleed))+'.wav')
      inputs.set(options[role],bytes)
      return bytes
    })
    const [mix,voice,bed]=buffers, offset=bed.length-rate*8
    let seed=232
    function noise() {
      seed^=seed<<13
      seed^=seed>>>17
      seed^=seed<<5
      return .2*seed/2147483648
    }
    for(let i=0;i<rate;i++) {
      const j=offset+i*8, center=.3*noise()
      let lead=bleed && i>=.4*rate ? 0 : center
      if(quiet && i>=.4*rate) lead=i<.6*rate ? center*.04 : 0
      for(const k of [j,j+4]) {
        bed.writeFloatLE(noise(),k)
        voice.writeFloatLE(lead+(bleed && i && k===j ? .04*bed.readFloatLE(j-4) : 0),k)
        mix.writeFloatLE(voice.readFloatLE(k)+bed.readFloatLE(k),k)
      }
    }
    return options
  }
  const bad=signals(true), clean=signals(false), marginal=signals(false,true)
  for(const [file,bytes] of inputs) fs.writeFileSync(file,bytes)
  function run(action,files,type='estimate') {
    const opts={...files,type,section:'verse',start:0,end:1}
    if(action!=='stems') Object.assign(opts,{library,song:'private-'+type})
    if(action==='add-stems') opts.id='private-entry-'+type
    const args=Object.entries(opts).flatMap(([key,value])=>['--'+key,String(value)])
    const result=spawnSync(process.execPath,[path.join(__dirname,'reference.cjs'),action,...args],
      {cwd:root,encoding:'utf8',windowsHide:true,timeout:30000})
    if(result.error) throw result.error
    assert.doesNotMatch(result.stdout+result.stderr,/private-|hidden-title|\.wav/i)
    assert.equal(result.status,0)
    const body=JSON.parse(result.stdout)
    assert.equal(body.ok,true)
    return body
  }
  function withheld(action) {
    const result=run(action,bad)
    assert.equal(result.status,'fallback')
    assert.equal(result.diagnostic.code,'shared_content')
    assert.equal(result.metrics,null)
    assert.match(result.reason,/vocal estimate on its own at \d+ ms.*instruments in gaps/)
    assert.doesNotMatch(result.reason,/isolated vocal/)
    return result
  }
  for(const action of ['stems','add-stems','compare-stems']) {
    const result=run(action,marginal)
    assert.equal(result.status,'fallback')
    assert.equal(result.diagnostic.code,'gate_sensitive')
    assert.equal(result.metrics,null)
    assert.match(result.reason,/vocal estimate on its own at 400 ms.*quiet words/)
    assert.doesNotMatch(result.reason,/isolated vocal|instruments in gaps/)
  }
  withheld('stems')
  assert.equal(withheld('add-stems').saved,false)
  assert(!fs.existsSync(library))
  for(const [files,type,status] of [[bad,'personal','measured'],[clean,'estimate','estimate']]) {
    const result=run('stems',files,type)
    assert.equal(result.status,status)
    assert.equal(result.diagnostic,null)
    assert.equal(result.metrics.uncertain,type==='estimate')
  }
  assert.equal(run('add-stems',bad,'personal').saved,true)
  const store=path.join(library,'.aa-pairs')
  const snapshot=()=>fs.readdirSync(store).sort().map(name=>[name,fs.readFileSync(path.join(store,name))])
  const before=snapshot()
  const result=withheld('compare-stems')
  for(const key of ['prominence','depth']) assert(!Object.hasOwn(result,key))
  assert.deepEqual(snapshot(),before)
  for(const [file,bytes] of inputs) assert(fs.readFileSync(file).equals(bytes))
})
