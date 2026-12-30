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

// Numerical readings only. The array positions stand in for recording labels.
function readings(index,change,version=8,type='master') {
  return ['verse','chorus'].map((section,i)=>({song:String(index),section,type,version,
    start:0,end:1,metrics:{prominence_db:-12+index+i*change,depth_db:-20+index+i*change/2,
      depth_status:'available',active_blocks:10,paired_blocks:10,depth_active_blocks:10,depth_blocks:9,
      ...(version>=8?{direct_only_blocks:1,returns_only_blocks:0}:{})}}))
}

test('relabelling one pair reverses both stable changes and warns without removing votes',()=>{
  const base=[-3,-2,-1,4].flatMap((change,i)=>readings(i,change,3))
  const copies=[4,5,6].flatMap(i=>readings(3,4).map(row=>({...row,song:String(i)})))
  const before=sections(base,options), after=sections([...base,...copies],options)
  for (const [name,scale] of [['prominence',1],['depth',.5]]) {
    const a=before[name], b=after[name]
    assert.equal(a.count,4)
    assert.equal(a.median_change_db,-1.5*scale)
    assert.deepEqual(a.holdout_range_db,[-2*scale,-scale])
    assert(!a.reuse_warning && !a.legacy_reuse_warning)
    assert.equal(b.count,7)
    assert.equal(b.median_change_db,4*scale)
    assert.deepEqual(b.holdout_range_db,[1.5*scale,4*scale])
    assert.equal(a.status,'descriptive')
    assert.equal(b.status,'descriptive')
    assert.equal(b.reuse_warning.peer_matches,3)
    assert.equal(b.legacy_reuse_warning.peer_matches,1)
    assert.match(b.reuse_warning.advice,/Independent recordings can match/)
  }
  assert.deepEqual(sections([...copies,...base,...copies].reverse(),options),after)
  const relabelled=[...base,...copies].map(r=>({...r,song:String(100+Number(r.song))}))
  assert.deepEqual(sections(relabelled,options),after)
})

test('only same-section readings in a metric’s voting set can flag reuse',()=>{
  const a=readings(0,2), b=readings(1,2)
  const swapped=version=>readings(0,2,version).map((r,i)=>({...r,song:'2',section:a[1-i].section}))
  const clean=rows=>{
    const report=sections([...a,...rows],options)
    for (const m of [report.prominence,report.depth]) assert(!m.reuse_warning && !m.legacy_reuse_warning)
  }
  clean([...a,...b,...swapped(8)])
  clean(swapped(3))
  clean(readings(0,2).map(r=>({...r,song:'2',type:'personal'})))
  clean(readings(0,2).map(r=>({...r,song:'2',start:1,end:2})))
  clean(readings(0,2).map(r=>({...r,song:'2',metrics:{...r.metrics,depth_db:r.metrics.depth_db+1e-6}})))
  clean(readings(0,2).map(r=>({...r,song:'2',metrics:{...r.metrics,direct_only_blocks:0,returns_only_blocks:1}})))
  const verse={...a[0],song:b[0].song}
  clean([verse])
  clean([verse,...b]) // Conflicting unlabelled verses exclude this recording.
  const chorusOnly=sections([...a,b[0],{...a[1],song:b[0].song}],options)
  assert.equal(chorusOnly.depth.reuse_warning.peer_matches,2)
  const chorus={...b[1],metrics:{...b[1].metrics,depth_db:null,depth_status:'missing_components',
    depth_active_blocks:0,depth_blocks:0,direct_only_blocks:null,returns_only_blocks:null}}
  const report=sections([...a,verse,chorus],options)
  assert.equal(report.prominence.reuse_warning.peer_matches,2)
  assert.equal(report.depth.count,1)
  assert(!report.depth.reuse_warning)
})

test('checked estimate matches separate saved candidate and peer counts',()=>{
  const source='estimate', opts={song:'0',source}
  const current=readings(1,2,9,source)
  const older=(i,version=6)=>readings(1,2,version,source).map(r=>({...r,song:String(i)}))
  const ignored=[...older(0,3),...older(3,3),...readings(1,2).map(r=>({...r,song:'4'}))]
  const clean=sections([...current,...ignored],opts)
  assert.equal(clean.excluded_records.unchecked_estimates,2)
  assert(!clean.prominence.reuse_warning && !clean.prominence.legacy_reuse_warning)
  const result=sections([...current,...ignored,...older(0),...older(2)],opts)
  for (const m of [result.prominence,result.depth]) {
    assert.equal(m.count,2)
    assert.equal(m.reason,'estimates_only')
    assert.equal(m.legacy_reuse_warning.peer_matches,2)
    assert.equal(m.legacy_reuse_warning.candidate_matches,1)
    assert.equal(m.reuse_warning.peer_matches,0)
    assert.equal(m.reuse_warning.candidate_matches,1)
    for (const warning of [m.reuse_warning,m.legacy_reuse_warning])
      assert.deepEqual(Object.keys(warning).sort(),['advice','candidate_matches','peer_matches'])
  }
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
