const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {spawnSync} = require('node:child_process')
const {rate,wav} = require('./paired-fixture.cjs')

test('estimate checks explain withheld and accepted measurements during storage and comparison',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-session-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const library=path.join(root,'private-library')
  const inputs=new Map()
  function signals(mode) {
    const options={}
    const buffers=['file','vocal','backing'].map(role=>{
      const bytes=wav(()=>0,1)
      options[role]=path.join(root,'private-'+role+mode+'.wav')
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
      // The passing case has seven clean blocks, one marginal and two shared.
      const bleed=mode==='bleed' || (mode==='partial' && i>=.8*rate)
      let lead=bleed && i>=.4*rate ? 0 : center
      if(mode==='quiet' && i>=.4*rate) lead=i<.6*rate ? center*.04 : 0
      if(mode==='partial' && i>=.7*rate && i<.8*rate) lead=center*.04
      for(const k of [j,j+4]) {
        bed.writeFloatLE(noise(),k)
        voice.writeFloatLE(lead+(bleed && i && k===j ? .04*bed.readFloatLE(j-4) : 0),k)
        mix.writeFloatLE(voice.readFloatLE(k)+bed.readFloatLE(k),k)
      }
    }
    return options
  }
  const bad=signals('bleed'), clean=signals('clean'), marginal=signals('quiet'), partial=signals('partial')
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
    if(type!=='estimate' || action==='stems' || body.status==='fallback')
      assert(!Object.hasOwn(body,'candidate_estimate_check'))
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
  const {metrics}=run('stems',partial)
  const saved=run('add-stems',partial)
  assert.equal(saved.version,9)
  assert.equal(saved.saved,true)
  const comparison=run('compare-stems',partial)
  assert.equal(comparison.prominence.reason,'no_comparable_songs')
  assert.equal(comparison.prominence.candidate_db,Math.round(metrics.prominence_db.median*1000)/1000)
  const {interpretation,...counts}=saved.candidate_estimate_check
  assert.deepEqual(counts,{paired_blocks:10,retained_blocks:7,required_blocks:5,shared_blocks:2,marginal_blocks:1})
  for(const [key,value] of Object.entries(counts)) {
    assert.equal(value,key==='paired_blocks'?metrics.paired_blocks:metrics.estimate_check[key])
  }
  assert.match(interpretation,/all originally paired.*stability check.*activity threshold.*estimate/)
  assert.deepEqual(comparison.candidate_estimate_check,saved.candidate_estimate_check)
  // A fresh measurement of the same recording must not inherit the saved check.
  const fresh=run('compare-stems',clean).candidate_estimate_check
  assert.deepEqual([fresh.retained_blocks,fresh.shared_blocks,fresh.marginal_blocks],[10,0,0])
  const stored=JSON.parse(fs.readFileSync(path.join(store,'ref-private-entry-estimate.json')))
  assert.equal(stored.metrics.prominence_db,metrics.prominence_db.median)
  assert.equal(stored.metrics.paired_blocks,10)
  assert.doesNotMatch(JSON.stringify(stored),/estimate_check|retained_blocks|review_ms/)
  for(const [file,bytes] of inputs) assert(fs.readFileSync(file).equals(bytes))
})
