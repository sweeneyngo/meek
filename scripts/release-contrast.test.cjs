const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const {rate,wav} = require('./paired-fixture.cjs')
const {contrast} = require('./release-contrast.cjs')

function row(song,section,high_db,passage) {
  return {song,section,role:'mix',type:'master',start:0,end:1,
    ...(passage?{version:7,passage}:{version:2}),
    metrics:{high_db,low_mid_db:-10,dynamics_db:section==='verse'?5:4,side_db:-8}}
}
const pair = (song,d)=>[row(song,'verse',-15),row(song,'chorus',-15+d)]
const compare = records=>contrast(records,'secretTrial')

test('subtract within each recording even when the section rankings change',()=>{
  const records=[-13,-11,-1,-7,-5].flatMap((h,i)=>[
    row('s'+i,'verse',-12+2*i),row('s'+i,'chorus',h)])
  // Section medians are -8 and -7. Four songs fall by 1 dB and one rises by 7.
  const {metrics,count}=compare(records)
  assert.equal(count,5)
  assert.deepEqual(metrics.high_db,{median_change_db:-1,interval:'middle_half',range_db:[-1,-1],
    holdout_range_db:[-1,-1],status:'descriptive',reason:null})
  assert.equal(metrics.dynamics_db.median_change_db,-1)
  assert.equal(metrics.low_mid_db.median_change_db,0)
})

test('recording, scope, stereo and passage checks prevent biased votes',()=>{
  const v=row('secretA','verse',-10)
  const a=row('secreta','chorus',-15,'first'), b=row('SecretA','chorus',-7,'last')
  const repeat={...b,passage:'LAST',start:2,end:3}
  const records=[v,a,b,repeat,repeat,...pair('SecretTrial',3),{version:1},
    {...v,song:'b'}, {...b,song:'b',type:'personal'}, {...b,song:'b',type:'estimate'},
    {...v,song:'c',role:'backing'}, {...b,song:'c'}, {...v,section:'bridge'}, {...b,section:'other'},
    {...v,song:'d',metrics:{...v.metrics,side_db:-120}}, {...b,song:'d'}]
  const result=compare(records)
  assert.equal(result.count,1)
  assert.equal(result.repeated_readings,2)
  assert.deepEqual(result.excluded_records,{unlabelled:1,self:2,other_source_or_role:3,other_section:2})
  assert.deepEqual(result.excluded_songs,{verse_only:1,chorus_only:1,insufficient_stereo:1,incomplete_passage_identity:0,ambiguous_passage:0})
  assert.deepEqual(result.metrics.high_db,{median_change_db:-1,interval:'single',range_db:null,
    holdout_range_db:null,status:'fallback',reason:'limited_reference_evidence'})
  assert.doesNotMatch(JSON.stringify(result),/secret|first|last/i)
  assert.deepEqual(compare(records.reverse()),result)
  for (const bad of [row('secretA','chorus',-5),{...repeat,end:4}]) {
    const excluded=compare([v,a,b,bad])
    assert.equal(excluded.excluded_songs.incomplete_passage_identity,1)
    assert.equal(excluded.metrics.high_db.median_change_db,null)
    const filtered=compare([v,a,b,bad,...[1,2,3,4].flatMap(i=>pair('s'+i,2))])
    assert.equal(filtered.count,4)
    assert.equal(filtered.metrics.high_db.reason,'incomplete_passage_identity')
  }
})

test('matching windows and measurements cannot supply two distinct passage votes',()=>{
  const clean=[1,2,3].flatMap(i=>pair('s'+i,i))
  const v=row('secretA','verse',-10,'part')
  const c={...v,section:'chorus',song:'secreta'}
  for (const chorus of [c,{...c,passage:'alias'}]) {
    const r=compare([...clean,v,chorus])
    assert.equal(r.count,3)
    assert.equal(r.excluded_songs.ambiguous_passage,1)
    assert.equal(r.metrics.high_db.median_change_db,2)
    assert.deepEqual(r.metrics.high_db.holdout_range_db,[1.5,2.5])
    assert.equal(r.metrics.high_db.status,'fallback')
  }
  // A second key for the louder chorus would turn -1 dB into +3 dB.
  const a=row('secretA','chorus',-15,'a'), b=row('secretA','chorus',-7,'b')
  const valid=[v,a,b,{...b,passage:'B'}]
  assert.equal(compare(valid).metrics.high_db.median_change_db,-1)
  const rows=[...valid,{...b,passage:'extra'},{...b,passage:'extra2'},...clean,...pair('s4',4)]
  const filtered=compare(rows)
  assert.equal(filtered.count,4)
  assert.equal(filtered.excluded_songs.ambiguous_passage,1)
  assert.equal(filtered.repeated_readings,0)
  assert.equal(filtered.metrics.high_db.reason,'ambiguous_passage')
  assert.deepEqual(compare(rows.reverse()),filtered)
  // Adjacent passages can measure alike. Distinct cropped files can start at zero.
  assert.equal(compare([v,{...c,start:1,end:2}]).count,1)
  for (const key of Object.keys(c.metrics)) {
    assert.equal(compare([v,{...c,metrics:{...c.metrics,[key]:c.metrics[key]+.001}}]).count,1)
  }
  const unkeyed=row('s','verse',-10)
  assert.equal(compare([unkeyed,{...unkeyed,section:'chorus'}]).count,0)
})

test('holdout bounds match explicit omissions and preserve ties before display rounding',()=>{
  const values=[-5,-3,1,2,4]
  const songs=values.map((d,i)=>pair('s'+i,d))
  const {high_db:high,dynamics_db:dynamics}=compare(songs.flat()).metrics
  assert.deepEqual(high.range_db,[-3,2])
  assert.equal(high.reason,'unstable_direction')
  const held=songs.map((_,i)=>compare(songs.filter((_,j)=>i!==j).flat()).metrics.high_db.median_change_db)
  assert.deepEqual(high.holdout_range_db,[Math.min(...held),Math.max(...held)])
  assert.equal(dynamics.status,'descriptive')
  const metric=xs=>compare(xs.flatMap((d,i)=>pair('s'+i,d))).metrics.high_db
  assert.deepEqual(metric([1,3]).range_db,[1,3])
  assert.equal(metric([-1,0,1,2]).status,'descriptive')
  assert.equal(metric([-2,-.0001,.0001,1]).reason,'unstable_direction')
})

test('half-step holdout bounds have the same display at different baseline levels',()=>{
  for (const level of [-15,-7,-4]) {
    const data=[-2,-1,1,2].flatMap((v,i)=>{
      const id='t'+i
      const chorus=row(id,'chorus',level+v/1000,'a')
      const repeat=Math.abs(v)===1?[row(id,'chorus',level,'b')]:[]
      return [row(id,'verse',level),chorus,...repeat]
    })
    const high=compare(data).metrics.high_db
    assert.equal(high.reason,'unstable_direction')
    assert.deepEqual(high.holdout_range_db,[-.001,.001])
  }
})

// Orthogonal mid and side tones give a known side-to-stereo power ratio.
function stereo(i,sideDb) {
  const ratio=10**(sideDb/10), gain=Math.sqrt(ratio/(1-ratio))
  const bytes=wav(()=>0,1)
  for (let j=0;j<rate;j++) {
    const t=2*Math.PI*j/rate, pos=bytes.length-8*(rate-j)
    const mid=.2*Math.sin((350+i*10)*t), side=.2*gain*Math.sin(7000*t)
    bytes.writeFloatLE(mid+side,pos)
    bytes.writeFloatLE(mid-side,pos+4)
  }
  return bytes
}

test('validated CLI corrects a selection reversal and keeps the private library read-only',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'secret-library-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const library=path.join(root,'secret-store'), dir=path.join(library,'.aa-references')
  const file=path.join(root,'secret.wav')
  const run=(script,...args)=>spawnSync(process.execPath,[path.join(__dirname,script),'--library',library,...args],
    {encoding:'utf8',timeout:30000,windowsHide:true})
  function check(ok,...args) {
    const p=run('release-contrast.cjs','--song','secretTrial',...args)
    assert.equal(p.status,ok?0:1)
    assert.equal(p.stderr,'')
    assert.doesNotMatch(p.stdout,/secret|hidden-title|\.wav|\.json/i)
    const r=JSON.parse(p.stdout)
    assert.equal(r.ok,ok)
    return r
  }
  assert.equal(check(true).metrics.side_db.reason,'no_matched_recordings')
  assert(!fs.existsSync(library))
  // Remove two highest verses and two lowest choruses. Each remaining pair falls 1 dB.
  const sectionValues={verse:[],chorus:[]}
  for(let i=0;i<8;i++) for(const section of ['verse','chorus']) {
    if(section==='verse'?i>=6:i<2) continue
    const side=-20+2*i-(section==='chorus'?1:0)
    fs.writeFileSync(file,stereo(i,side))
    const add=run('reference.cjs','add','--type','master','--role','mix','--song','secret'+i,
      '--passage','secretPart','--section',section,'--id','secret'+i+section,'--file',file,'--start','0','--end','1')
    assert.equal(add.status,0)
    const actual=JSON.parse(add.stdout).record.metrics.side_db
    assert.equal(actual,side)
    sectionValues[section].push(actual)
  }
  const middle=xs=>(xs[2]+xs[3])/2
  assert.equal(middle(sectionValues.chorus)-middle(sectionValues.verse),3)
  fs.unlinkSync(file)
  const snapshot=()=>fs.readdirSync(dir).sort().map(k=>[k,fs.readFileSync(path.join(dir,k),'utf8')])
  const before=snapshot()
  const result=check(true)
  assert.equal(result.count,4)
  assert.equal(result.excluded_songs.verse_only,2)
  assert.equal(result.excluded_songs.chorus_only,2)
  assert.equal(result.metrics.side_db.median_change_db,-1)
  assert.equal(result.metrics.side_db.status,'descriptive')
  check(false,'--song','secret')
  check(false,'--pairs')
  assert.deepEqual(snapshot(),before)
  // Save the very same generated window under both section labels.
  fs.writeFileSync(file,stereo(9,-10))
  for (const section of ['verse','chorus']) {
    const p=run('reference.cjs','add','--type','master','--role','mix','--song','secret9',
      '--section',section,'--id','secret9'+section,'--file',file,'--start','0','--end','1')
    assert.equal(p.status,0)
  }
  const guarded=check(true)
  assert.equal(guarded.count,4)
  assert.equal(guarded.excluded_songs.ambiguous_passage,1)
  assert.equal(guarded.metrics.side_db.median_change_db,-1)
  assert.equal(guarded.metrics.side_db.reason,'ambiguous_passage')
  fs.writeFileSync(path.join(dir,'ref-secret0verse.json'),'{"id":"secret"}')
  check(false)
})
