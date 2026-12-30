const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {spawnSync} = require('node:child_process')
const measure = require('./pair-metrics.cjs')
const {sections} = require('./pair-sections.cjs')

const options = {song:'trial',source:'master'}
// Distinct frequencies per recording. Orthogonal components in each 100 ms
// block make the two ratios known independently of the measurement code.
function measured(i,section,p,d,passage='part') {
  const ratio=10**(d/20)
  const amp=.2*10**(p/20)/Math.hypot(1,ratio)
  const [direct,returns,vocal,backing,mix]=Array.from({length:5},()=>new Float64Array(96000))
  for (let j=0;j<96000;j++) {
    const t=2*Math.PI*Math.floor(j/2)/48000
    direct[j]=amp*Math.sin((200+10*i)*t)
    returns[j]=ratio*amp*Math.sin((500+10*i)*t)
    vocal[j]=direct[j]+returns[j]
    backing[j]=.2*Math.sin((900+10*i)*t)
    mix[j]=vocal[j]+backing[j]
  }
  const m=measure({type:'known',direct,returns,vocal,backing,mix})
  assert.ok(Math.abs(m.prominence_db.median-p)<1e-9)
  assert.ok(Math.abs(m.depth_db.median-d)<1e-9)
  return {version:5,song:'track'+i,section,passage,start:0,end:1,type:'master',
    metrics:{prominence_db:m.prominence_db.median,depth_db:m.depth_db.median,
      depth_status:m.depth_status,active_blocks:m.active_blocks,paired_blocks:m.paired_blocks,
      depth_active_blocks:m.depth_active_blocks,depth_blocks:m.depth_blocks}}
}

// Independent calculation of the tempting subtraction of section medians.
function separate(rows,field='prominence_db') {
  function center(section) {
    const v=rows.filter(r=>r.section===section).map(r=>r.metrics[field]).sort((a,b)=>a-b)
    return (v[Math.floor((v.length-1)/2)]+v[Math.floor(v.length/2)])/2
  }
  return Math.round(1000*(center('chorus')-center('verse')))/1000
}

test('different recording sets reverse both ratios even with six songs in each section',()=>{
  const songs=Array.from({length:8},(_,i)=>[
    measured(i,'verse',-14+2*i,-26+i),measured(i,'chorus',-15+2*i,-26.5+i)])
  const rows=songs.flatMap(([v,c],i)=>i<2?[v]:i<6?[v,c]:[c])
  assert.equal(separate(rows),3)
  assert.equal(separate(rows,'depth_db'),1.5)
  const result=sections(rows,options)
  for (const [metric,change] of [[result.prominence,-1],[result.depth,-.5]]) {
    assert.equal(metric.status,'descriptive')
    assert.equal(metric.count,4)
    assert.equal(metric.excluded.verse_only,2)
    assert.equal(metric.excluded.chorus_only,2)
    assert.equal(metric.median_change_db,change)
    assert.deepEqual(metric.holdout_range_db,[change,change])
  }
  assert.deepEqual(sections(rows.reverse(),options),result)
})

test('even identical cohorts can reverse the sign when rankings change',()=>{
  const songs=[-13,-11,-1,-7,-5].map((p,i)=>[
    measured(i,'verse',-12+2*i,-20),measured(i,'chorus',p,-20)])
  assert.deepEqual(songs.map(pair=>separate(pair)),[-1,-1,7,-1,-1])
  assert.equal(separate(songs.flat()),1)
  const {prominence}=sections(songs.flat(),options)
  assert.equal(prominence.median_change_db,-1)
  assert.deepEqual(prominence.holdout_range_db,[-1,-1])
})

test('one vote per passage and recording survives extra prints and alternate capitalization',()=>{
  const songs=Array.from({length:4},(_,i)=>{
    const v=measured(i,'verse',-12+i,-20)
    const a=measured(i,'chorus',-17+i,-21,'a'), b=measured(i,'chorus',-9+i,-19,'b')
    return [v,a,b,{...b,song:b.song.toUpperCase(),passage:'B'},b]
  })
  assert.deepEqual(songs.map(pair=>separate(pair)),[3,3,3,3])
  const result=sections(songs.flat(),options)
  assert.equal(result.prominence.median_change_db,-1)
  assert.equal(result.depth.median_change_db,0)
  assert.deepEqual(result,sections(songs.flatMap(pair=>pair.slice(0,3)),options))
  for (const patch of [{passage:undefined,version:3},{end:2}]) {
    const rows=songs.flat()
    rows[3]={...rows[3],...patch}
    const {prominence}=sections(rows,options)
    assert.equal(prominence.reason,'incomplete_passage_identity')
    assert.equal(prominence.excluded.incomplete_passage_identity,1)
    assert.equal(prominence.count,3)
  }
})

function pair(song,p,type='master') {
  return ['verse','chorus'].map((section,i)=>({song,section,type,version:type==='estimate'?6:3,
    start:0,end:1,metrics:{prominence_db:i*p,depth_db:-20+i}}))
}

test('source filtering, whole candidate exclusion and missing depth are independent',()=>{
  const rows=[...pair('TRIAL',10),...pair('trial',-10),...pair('a',1),...pair('b',1),
    ...pair('c',1),...pair('d',1),...pair('a',-4,'personal'),...pair('a',-8,'estimate'),
    ...pair('old',4,'estimate').map(r=>({...r,version:3}))]
  rows[5].metrics.depth_db=null
  rows[6].metrics.depth_db=null
  rows[8].metrics.depth_db=rows[9].metrics.depth_db=null
  const result=sections(rows,options)
  assert.equal(result.excluded_records.self,4)
  assert.equal(result.prominence.count,4)
  assert.equal(result.prominence.median_change_db,1)
  assert.equal(result.depth.count,1)
  assert.equal(result.depth.holdout_range_db,null)
  assert.deepEqual(result.depth.excluded,{verse_only:1,chorus_only:1,neither:1,incomplete_passage_identity:0})
  const personal=sections(rows,{...options,source:'personal'})
  assert.equal(personal.prominence.median_change_db,-4)
  assert.equal(personal.prominence.reason,'limited_reference_evidence')
  const estimate=sections(rows,{...options,source:'estimate'})
  assert.equal(estimate.prominence.median_change_db,-8)
  assert.equal(estimate.excluded_records.unchecked_estimates,2)
  assert.equal(estimate.prominence.reason,'estimates_only')
  const checked=pair('new',-8,'estimate')
  checked[1].version=9
  const mixed=sections(checked,{...options,source:'estimate'})
  assert.equal(mixed.excluded_records.unchecked_estimates,0)
  assert.equal(mixed.depth.median_change_db,1)
  assert.equal(mixed.depth.reason,'estimates_only')
  const split=sections([pair('x',1)[0],pair('x',1,'personal')[1]],options)
  assert.equal(split.prominence.median_change_db,null)
  assert.equal(split.prominence.reason,'no_matched_recordings')
})

test('single-recording omissions use unrounded differences and keep ties neutral',()=>{
  const compare=values=>sections(values.flatMap((v,i)=>pair('s'+i,v)),options)
  const result=compare([-2,-.0001,.0002,2])
  assert.equal(result.prominence.reason,'unstable_direction')
  assert.deepEqual(result.prominence.holdout_range_db,[0,0])
  assert.equal(result.depth.status,'descriptive')
  assert.equal(compare([-2,0,1,2]).prominence.status,'descriptive')
  assert.deepEqual(compare([-5,-3,1,2,4]).prominence.holdout_range_db,[-1,1.5])
})

test('CLI reads the validated store without leaking keys or modifying records',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'secret-library-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const dir=path.join(root,'.aa-pairs')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir,'format'),'AA paired measurements v3\n')
  const rows=[measured(1,'verse',-6,-20),measured(1,'chorus',-8,-21)]
  for (const [i,row] of rows.entries()) {
    const id='hidden'+i
    fs.writeFileSync(path.join(dir,'ref-'+id+'.json'),JSON.stringify({...row,id}))
  }
  const snapshot=()=>fs.readdirSync(dir).sort().map(name=>[name,fs.readFileSync(path.join(dir,name),'utf8')])
  function run(ok,...args) {
    const proc=spawnSync(process.execPath,[path.join(__dirname,'pair-sections.cjs'),'--library',root,
      '--song','trial','--source','master',...args],{encoding:'utf8',windowsHide:true,timeout:30000})
    assert.equal(proc.status,ok?0:1)
    assert.equal(proc.stderr,'')
    assert.doesNotMatch(proc.stdout,/hidden|track1|trial|secret|part\b/i)
    const report=JSON.parse(proc.stdout)
    assert.equal(report.ok,ok)
    return report
  }
  const before=snapshot()
  assert.deepEqual(run(true),{ok:true,...sections(rows,options)})
  run(false,'--song','hidden')
  run(false,'--source','personal')
  run(false,'--unknown')
  assert.deepEqual(snapshot(),before)
  fs.writeFileSync(path.join(dir,'ref-hidden0.json'),'{"id":"hidden0"}')
  run(false)
})

test('more distinct chorus passages cannot give one recording more votes',()=>{
  const rows=Array.from({length:4},(_,i)=>measured(i,'verse',-8,-20))
  for (let i=0;i<3;i++) rows.push(measured(i,'chorus',-10,-21))
  for (let i=0;i<5;i++) rows.push(measured(3,'chorus',-6+i,-19,'hook'+i))
  // The pooled middle two choruses are -6 and -5 dB against a -8 dB verse.
  assert.equal(separate(rows),2.5)
  const {prominence}=sections(rows,options)
  assert.equal(prominence.count,4)
  assert.equal(prominence.median_change_db,-2)
  assert.deepEqual(prominence.holdout_range_db,[-2,-2])
})
