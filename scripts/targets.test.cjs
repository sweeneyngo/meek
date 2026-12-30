const test = require('node:test')
const assert = require('node:assert/strict')
const {targets,roles} = require('./targets.cjs')

// Generate ratios from known energy and block-level changes, independently of the helper.
function metrics(shift=0,gain=1) {
  const total = gain**2
  const ratio = power => Math.round(1000*10*Math.log10(power/total))/1000
  return {
    low_mid_db:ratio(total*10**((-10+shift)/10)),
    high_db:ratio(total*10**((-20+shift)/10)),
    dynamics_db:ratio(total*10**((6+shift)/10)),
    side_db:-12
  }
}
const candidate = {section:'verse',role:'mix',song:'private_take',metrics:metrics()}
function record(song,shift,extra={}) {
  return {version:2,id:'local_secret',song,type:'master',role:'mix',section:'verse',
    start:0,end:20,metrics:metrics(shift),version_uncertainty:'private path',...extra}
}

test('empty and legacy libraries cannot silently become production targets', () => {
  const {song,role,...legacy} = record('old',2)
  legacy.version=1
  for(const records of [[],[legacy]]) {
    const result = targets(records,candidate)
    assert.equal(result.status,'fallback')
    assert.equal(result.reason,'no_comparable_songs')
    assert.deepEqual(result.groups,[])
    assert.equal(result.excluded.legacy,records.length)
    assert.equal(result.prominence.status,'unavailable')
    assert.equal(result.depth.status,'unavailable')
  }
})

test('song grouping, same-song exclusion, known ranges, gain invariance and redaction', () => {
  const records = [
    record('private_song1',-5,{version:7,passage:'first'}),record('PRIVATE_song1',-3,{version:7,passage:'second'}),
    record('private_song1',-4,{version:7,passage:'third'}),
    record('private_song2',-3),record('private_song3',-2),record('private_song4',-1),
    record('Private_Take',9),record('other_song',9,{role:'wet'}),
    record('other_song',9,{section:'chorus'})
  ]
  const snapshot = structuredClone(records)
  const result = targets(records,candidate)
  assert.deepEqual(result,targets(records.toReversed(),{...candidate,metrics:metrics(0,.5)}))
  assert.deepEqual(records,snapshot)
  assert.equal(result.status,'descriptive')
  assert.equal(result.count,4)
  assert.deepEqual(result.excluded,{self:1,unmatched:2,legacy:0,invalid:0})
  const [g] = result.groups
  assert.equal(g.count,4)
  assert.equal(g.passage_weighted_songs,1)
  assert.equal(g.incomplete_passage_songs,0)
  assert.equal(g.interval,'middle_half')
  assert.deepEqual(g.median,{low_mid_db:-12.5, high_db:-22.5, dynamics_db:3.5})
  assert.deepEqual(g.range,{low_mid_db:[-13.25,-11.75], high_db:[-23.25,-21.75], dynamics_db:[2.75,4.25]})
  assert.deepEqual(g.delta,{low_mid_db:2.5,high_db:2.5,dynamics_db:2.5})
  assert.doesNotMatch(JSON.stringify(result),/private|local_secret|other_song|song1|take/i)
  assert.equal(result.prominence.status,'unavailable')
  assert.equal(result.depth.status,'unavailable')
})

test('one vote per passage within each song prevents duplicate direction reversals',()=>{
  const keyed=(song,shift,passage,extra={})=>record(song,shift,{version:7,passage,...extra})
  const rows=[1,2,3,4].flatMap(i=>[
    keyed('s'+i,2,'SecretA'),keyed('s'+i,-4,'SecretB'),
    keyed('S'+i,2,'secreta',{start:12,end:32})
  ])
  const result=targets(rows,candidate)
  const [g]=result.groups
  assert.equal(result.status,'descriptive')
  assert.equal(g.passage_weighted_songs,4)
  assert.equal(g.incomplete_passage_songs,0)
  assert.deepEqual(g.delta,{low_mid_db:1,high_db:1,dynamics_db:1})
  assert.deepEqual(result,targets(rows.filter((_,i)=>i%3!==2),candidate))
  assert.doesNotMatch(JSON.stringify(result),/secreta|secretb/i)
  // Changing a repeated reading must affect its own passage median first.
  const varied=rows.map((r,i)=>i%3===2?{...r,metrics:metrics(4)}:r)
  assert.equal(targets(varied,candidate).groups[0].delta.high_db,.5)
  for (const replacement of [record('s1',2),keyed('s1',2,'secreta',{end:19})]) {
    const partial=targets(rows.with(2,replacement),candidate)
    assert.equal(partial.status,'fallback')
    assert.equal(partial.reason,'incomplete_passage_identity')
    assert.equal(partial.groups[0].passage_weighted_songs,3)
    assert.equal(partial.groups[0].incomplete_passage_songs,1)
  }
  const unkeyed=rows.map(({passage,...r})=>({...r,version:2}))
  const legacy=targets(unkeyed,candidate)
  assert.equal(legacy.reason,'incomplete_passage_identity')
  assert.equal(legacy.groups[0].incomplete_passage_songs,4)
  assert.equal(legacy.groups[0].delta.low_mid_db,-2)
  const equal=unkeyed.map(r=>({...r,metrics:metrics(2)}))
  assert.equal(targets(equal,candidate).status,'descriptive')
})

test('keyed estimate medians cannot hide opposite readings or mix source types',()=>{
  const records=[1,2,3,4].map(i=>record('s'+i,2))
  const estimates=[-1,3,3].map(x=>record('s1',x,{version:7,passage:'private_run',type:'estimate'}))
  const result=targets([...records,...estimates],candidate)
  assert.equal(result.reason,'unstable_direction')
  assert.equal(result.count,4)
  assert.equal(result.groups[1].passage_weighted_songs,1)
  assert.deepEqual(result.unstable,['low_mid_db','high_db','dynamics_db'])
  assert.equal(targets([...records,...estimates],{...candidate,type:'master'}).status,'descriptive')
})

test('one example has no range and sparse groups show only observed bounds', () => {
  const records = [record('a',1),record('b',3),record('c',4)]
  for(let n=1;n<=3;n++) {
    const result = targets(records.slice(0,n),candidate)
    assert.equal(result.status,'fallback')
    const [g] = result.groups
    assert.equal(g.interval,n===1?'single':'observed')
    assert.deepEqual(g.range.dynamics_db,[null,null,[7,9],[7,10]][n])
  }
})

test('group disagreements fall back without merging estimates or counting the same song twice', () => {
  const records = [1,2,3,4].flatMap(i=>[
    record('s'+i,2),
    record('s'+i,-2,{type:'estimate'}),
    record('s'+i,-1,{type:'personal'})
  ])
  const result = targets(records,candidate)
  assert.equal(result.count,4)
  assert.deepEqual(result.groups.map(g=>[g.type,g.count,g.median.high_db]),
    [['master',4,-18],['personal',4,-21],['estimate',4,-22]])
  assert.equal(result.status,'fallback')
  assert.equal(result.reason,'conflicting_sources')
  assert.deepEqual(result.conflicts,['low_mid_db','high_db','dynamics_db'])
  const estimates = targets(records,{...candidate,type:'estimate'})
  assert.equal(estimates.groups.length,1)
  assert.equal(estimates.reason,'limited_reference_evidence')
})

test('estimator disagreement and a leave-one-song-out reversal both suppress direction', () => {
  const readings=[record('song',1,{type:'estimate',role:'wet'}),record('song',-2,{type:'estimate',role:'wet'})]
  const result=targets(readings,{...candidate,role:'wet'})
  assert.equal(result.count,1)
  assert.equal(result.reason,'unstable_direction')
  assert.equal(result.depth.status,'unavailable')
  assert.equal(result.prominence.status,'unavailable')
  const split = [-4,-1,2,4].map((v,i)=>record('song'+i,v))
  const unstable=targets(split,candidate)
  assert.equal(unstable.reason,'unstable_direction')
  assert(unstable.unstable.includes('dynamics_db'))
})

test('reject missing or malformed identity, role, schema and measurements', () => {
  const bad = [{song:undefined},{song:'../private'},{role:'unknown'},{section:'unknown'},
    {metrics:{...metrics(),high_db:Infinity}},{metrics:{...metrics(),dynamics_db:-5}},{type:'other'}]
  for(const change of bad) {
    assert.throws(()=>targets([],{...candidate,...change}))
  }
  const rows=bad.map(change=>record('private_ref',1,change))
  rows.push(null,record('new',1,{version:99}),record('bad',1,{version:7}),
    record('bad',1,{passage:'unexpected'}),record('bad',1,{version:7,passage:'../bad'}),
    record('bad',1,{version:7,passage:'clip',end:0}))
  assert.equal(targets(rows,candidate).excluded.invalid,rows.length)
  for(const role of roles) {
    const otherRoles = roles.filter(r=>r!==role).map(r=>record('foreign',1,{role:r}))
    assert.equal(targets(otherRoles,{...candidate,role}).count,0)
  }
})

test('other can describe an inventory but cannot establish a matched section',()=>{
  const records = [-1,-2,-3,-4].map((v,i)=>record('s'+i,v,{section:'other'}))
  const result = targets(records,{...candidate,section:'other'})
  assert.equal(result.status,'fallback')
  assert.equal(result.reason,'unverified_section')
  assert.equal(result.count,4)
  assert.equal(result.groups[0].median.high_db,-22.5)
  assert.equal(targets(records,candidate).reason,'no_comparable_songs')
  const labelled=records.map(r=>({...r,section:'verse'}))
  assert.equal(targets(labelled,candidate).status,'descriptive')
})

test('a source disagreement cannot vanish when the displayed delta rounds to zero',()=>{
  // Three-decimal inputs can yield a half-step at the median.
  const rows=[0,-.001,0,-.001].map((v,i)=>record('s'+i,v))
  rows.push(record('one',0,{type:'personal'}),record('two',.001,{type:'personal'}))
  const result=targets(rows,candidate)
  assert.equal(result.status,'fallback')
  assert.equal(result.reason,'conflicting_sources')
  assert.deepEqual(result.conflicts,['low_mid_db','high_db','dynamics_db'])
  assert.equal(targets(rows,{...candidate,type:'master'}).status,'descriptive')
  // Exactly zero on both sides must not be turned into a directional comparison.
  const equal=rows.map(r=>({...r,metrics:metrics()}))
  assert.deepEqual(targets(equal,candidate).conflicts,[])
})

test('secondary groups can reverse a direction even when four masters agree',()=>{
  const masters=[1,2,3,4].map(i=>record('m'+i,2))
  for (const type of ['personal','estimate']) {
    const compare=shifts=>targets([...masters,...shifts.map((x,i)=>record('s'+i,x,{type}))],candidate)
    for (const shifts of [[-3,5],[-3,1,5]]) {
      const result=compare(shifts)
      assert.equal(result.reason,'unstable_direction')
      assert.equal(result.groups[1].interval,'observed')
      assert.deepEqual(result.unstable,['low_mid_db','high_db','dynamics_db'])
      assert.equal(compare(shifts.slice(0,-1)).reason,'conflicting_sources')
    }
    for (const consistent of [[2],[1,5],[1,2,5]]) assert.equal(compare(consistent).status,'descriptive')
  }
  assert.equal(targets(masters.slice(1),candidate).reason,'limited_reference_evidence')
})

test('decimal ties across passage medians do not create a source conflict',()=>{
  const trial={...candidate,metrics:metrics(.002)}
  const library=[1,2,3,4].flatMap(i=>[
    record('m'+i,1),
    ...[.001,.003].map((shift,k)=>record('p'+i,shift,{type:'personal',version:7,passage:'a'+k}))
  ])
  const result=targets(library,trial)
  assert.equal(result.status,'descriptive')
  assert.deepEqual(result.conflicts,[])
  assert.equal(result.groups[1].delta.low_mid_db,0)
})

test('one recording holdout can expose opposing estimates behind a tied group median',()=>{
  const masters=[1,2,3,4].map(i=>record('m'+i,2))
  const estimates=['a','b','c','C'].map((song,i)=>record(song,i?0:-2,
    {type:'estimate',version:7,passage:'crop'}))
  const rows=[...masters,...estimates]
  assert.equal(targets(rows.slice(0,-2),candidate).reason,'conflicting_sources')
  const result=targets(rows,candidate)
  assert.deepEqual(result.conflicts,[])
  assert.equal(result.reason,'unstable_direction')
  assert.deepEqual(result.groups[1].unstable,['low_mid_db','high_db','dynamics_db'])
  assert.equal(targets(rows,{...candidate,type:'master'}).status,'descriptive')
})
