const test=require('node:test')
const assert=require('node:assert/strict')
const {pairTargets}=require('./pair-targets.cjs')

function row(song,p,d=0,type='master',section='verse') {
  return {song,type,section,metrics:{prominence_db:p,depth_db:d,
    depth_status:d===null?'missing_components':'available'}}
}

test('one median per recording, independent holdouts and no private identifiers',()=>{
  const candidate=row('hidden-song',-5,0,'personal')
  const rows=[row('secret-A',-10),row('secret-a',-6),row('secret-b',-6),
    row('secret-c',-2),row('secret-d',0),row('Hidden-Song',9,2,'estimate','chorus'),
    row('hidden-song',8),row('secret-e',8,0,'master','bridge'),row('secret-f',9,0,'estimate')]
  const result=pairTargets(rows,candidate)
  const {prominence:p,depth:d}=result
  assert.equal(p.count,4)
  assert.equal(p.excluded.self,2)
  assert.equal(p.excluded.unmatched,2)
  assert.deepEqual(p.groups,[{type:'master',count:4,median_db:-4,delta_db:-1,
    range_db:[-6.5,-1.5],interval:'middle_half',unstable:true}])
  assert.equal(p.status,'fallback')
  assert.equal(p.reason,'unstable_direction')
  assert.equal(d.status,'descriptive')
  assert.equal(d.reason,null)
  assert.equal(d.groups[0].median_db,0)
  assert.deepEqual(pairTargets([...rows,...Array(20).fill(rows[2])].reverse(),candidate),result)
  assert.doesNotMatch(JSON.stringify(result),/hidden|secret/i)
})

test('source counts, conflicts before rounding, neutral ties and explicit filters',()=>{
  const candidate=row('candidate',0)
  const rows=[row('one',-.0001),row('ONE',.0001,0,'personal'),row('two',.0003,0,'personal')]
  const {prominence:p,depth:d}=pairTargets(rows,candidate)
  assert.equal(p.count,2)
  assert.equal(p.reason,'conflicting_sources')
  assert.equal(d.reason,'limited_reference_evidence')
  assert.equal(p.groups[0].range_db,null)
  assert.equal(p.groups[0].interval,'single')
  const filtered=pairTargets(rows,candidate,'personal').prominence
  assert.equal(filtered.reason,'limited_reference_evidence')
  assert.equal(filtered.groups.length,1)
  assert.equal(filtered.groups[0].interval,'observed')
  assert.deepEqual(filtered.groups[0].range_db,[0,0])
  const masters=[-8,-6,-2,0].map((x,i)=>row('m'+i,x))
  assert.equal(pairTargets(masters,row('trial',-6)).prominence.status,'descriptive')
  assert.equal(pairTargets(masters,candidate,'personal').prominence.reason,'no_comparable_songs')
})

test('no pooling with separated sources, even for matching keys or complete sums',()=>{
  const known=row('known',-1), estimate=row('held',0,0,'estimate')
  const models=[row('other',-2,0,'estimate'),row('OTHER',1,0,'estimate')]
  const {prominence:p,depth:d}=pairTargets([known,...models],estimate)
  assert.equal(p.count,1)
  assert.equal(p.groups[0].type,'estimate')
  assert.equal(p.groups[0].unstable,true)
  assert.equal(p.reason,'unstable_direction')
  assert.equal(d.reason,'estimates_only')
  assert.equal(d.status,'fallback')
  assert.equal(pairTargets(models,known).prominence.count,0)
  assert.equal(pairTargets([known],estimate).depth.count,0)
  assert.throws(()=>pairTargets([],estimate,'master'))
  assert.throws(()=>pairTargets([],known,'estimate'))
  assert.throws(()=>pairTargets([],known,'unknown'))
})

test('missing depth and sparse returns never become zero or suppress prominence',()=>{
  const missing=row('missing',1,null), sparse=row('sparse',2,null)
  sparse.metrics.depth_status='insufficient_overlap'
  const candidate=row('held',0,0)
  const {prominence:p,depth:d}=pairTargets([missing,sparse,row('three',3,0)],candidate)
  assert.equal(p.count,3)
  assert.deepEqual(p.groups[0].range_db,[1,3])
  assert.equal(d.count,1)
  assert.equal(d.excluded.missing_components,1)
  assert.equal(d.excluded.insufficient_overlap,1)
  assert.equal(d.groups[0].delta_db,0)
  assert.equal(pairTargets([missing,sparse],candidate).depth.reason,'no_comparable_songs')
  for (const trial of [missing,sparse]) {
    const result=pairTargets([candidate],trial)
    assert.equal(result.depth.status,'unavailable')
    assert.equal(result.depth.reason,trial.metrics.depth_status)
    assert.equal(result.depth.candidate_db,null)
    assert.deepEqual(result.depth.groups,[])
    assert.equal(result.prominence.count,1)
  }
})

test('unknown sections keep both measured ranges without suggesting comparable songs',()=>{
  const rows=[-8,-6,-4,-2].map((v,i)=>row('s'+i,v,v-12,'master','other'))
  const trial=row('held',-1,-10,'personal','other')
  const result=pairTargets(rows,trial)
  for (const item of [result.prominence,result.depth]) {
    assert.equal(item.status,'fallback')
    assert.equal(item.reason,'unverified_section')
    assert.equal(item.count,4)
    assert.equal(item.groups[0].interval,'middle_half')
  }
  assert.equal(pairTargets(rows,row('held',0)).prominence.reason,'no_comparable_songs')
  assert.equal(pairTargets(rows,row('held',-1,null,'personal','other')).depth.status,'unavailable')
  const known=pairTargets(rows.map(r=>({...r,section:'chorus'})),{...trial,section:'chorus'})
  assert.equal(known.prominence.status,'descriptive')
  assert.equal(known.depth.status,'descriptive')
})

function excerpt(song,passage,p,d=0,start=0,end=2) {
  return {...row(song,p,d,'estimate'),start,end,...(passage?{passage}:{})}
}

test('explicit passage keys give repeated estimates one vote per crop and one per recording',()=>{
  const trial=excerpt('private-trial','hidden-key',0)
  const rows=[excerpt('private-a','hidden-X',-8),excerpt('PRIVATE-A','HIDDEN-x',-4),
    excerpt('private-a','hidden-Y',2),excerpt('private-b','hidden-X',-10)]
  // Both crops start at zero. A contributes median(-6,2)=-2 and B contributes -10.
  const result=pairTargets(rows,trial)
  const group=result.prominence.groups[0]
  assert.equal(group.count,2)
  assert.equal(group.passage_weighted_songs,2)
  assert.equal(group.median_db,-6)
  assert.deepEqual(group.range_db,[-10,-2])
  assert.deepEqual(group.splits,{same_passage:0,different_passages_only:1,unresolved:0})
  assert.deepEqual(pairTargets([...rows,...rows.slice(0,2)].reverse(),trial),result)
  assert.doesNotMatch(JSON.stringify(result),/private-|hidden-/i)
})

test('same-passage splits take precedence, ties and out-of-section repeats do not split',()=>{
  const trial=excerpt('held','a',0)
  const rows=[excerpt('one','a',-2),excerpt('one','A',2,0,5,7.000001),excerpt('one','b',4),
    excerpt('two','a',0),excerpt('two','a',2),{...excerpt('two','a',-1),section:'chorus'}]
  const {prominence:p,depth:d}=pairTargets(rows,trial)
  assert.deepEqual(p.groups[0].splits,{same_passage:1,different_passages_only:0,unresolved:0})
  assert.equal(p.groups[0].unstable,true)
  assert.deepEqual(d.groups[0].splits,{same_passage:0,different_passages_only:0,unresolved:0})
  assert.equal(d.groups[0].unstable,false)
})

test('ambiguous passage identity preserves legacy weighting only for affected metrics',()=>{
  const trial=excerpt('held','a',0)
  const labelled=[excerpt('one','a',-8,-8),excerpt('one','a',-4,-4),excerpt('one','b',2,2)]
  // The rounded endpoints differ by 96001 frames even though the duration rounds to 96000.
  for(const ambiguous of [excerpt('one',null,6,null),excerpt('one','a',6,null,.49/48000,2+.51/48000)]) {
    const {prominence:p,depth:d}=pairTargets([...labelled,ambiguous],trial)
    assert.equal(p.groups[0].passage_weighted_songs,0)
    assert.equal(d.groups[0].passage_weighted_songs,1)
    assert.equal(p.groups[0].median_db,-1)
    assert.deepEqual(p.groups[0].splits,{same_passage:0,different_passages_only:0,unresolved:1})
    assert.equal(d.groups[0].median_db,-2)
    assert.deepEqual(d.groups[0].splits,{same_passage:0,different_passages_only:1,unresolved:0})
  }
})
