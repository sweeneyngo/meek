const test=require('node:test')
const assert=require('node:assert/strict')
const {pairTargets}=require('./pair-targets.cjs')

function row(song,p,d=0,type='master',section='verse') {
  return {version:type==='estimate'?6:3,song,type,section,metrics:{prominence_db:p,depth_db:d,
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
  assert.deepEqual(p.groups,[{type:'master',count:4,passage_weighted_songs:0,incomplete_passage_songs:1,median_db:-4,delta_db:-1,
    range_db:[-6.5,-1.5],interval:'middle_half',unstable:true,
    holdout_delta_range_db:[-3,1],holdout_reversal:true}])
  assert.equal(p.status,'fallback')
  assert.equal(p.reason,'unstable_direction')
  assert.equal(d.status,'descriptive')
  assert.equal(d.reason,null)
  assert.equal(d.groups[0].median_db,0)
  assert.deepEqual(d.groups[0].holdout_delta_range_db,[0,0])
  assert.equal(d.groups[0].holdout_reversal,false)
  assert.deepEqual(pairTargets([...rows,...Array(20).fill(rows[2])].reverse(),candidate),result)
  assert.doesNotMatch(JSON.stringify(result),/hidden|secret/i)
})

test('synthetic verse and chorus medians can reverse a change when different songs qualify',()=>{
  const songs=Array.from({length:6},(_,i)=>{
    const p=-8+2*i, d=-24+i
    return [row('s'+i,p,d),row('s'+i,p-1,d-.5,'master','chorus')]
  })
  function compare(rows,count,status) {
    const verse=pairTargets(rows,row('candidate',-10,-25,'personal','verse'))
    const chorus=pairTargets(rows,row('candidate',-11,-25.5,'personal','chorus'))
    return ['prominence','depth'].map(metric=>{
      for (const result of [verse[metric],chorus[metric]]) {
        assert.equal(result.count,count)
        assert.equal(result.status,status)
      }
      return chorus[metric].groups[0].median_db-verse[metric].groups[0].median_db
    })
  }
  assert.deepEqual(compare(songs.flat(),6,'descriptive'),[-1,-.5])
  // Remove the two highest verses and two lowest choruses. Each section
  // still has four songs, but only two recordings have both measurements.
  const partial=songs.flatMap(([v,c],i)=>i<2?[v]:i<4?[v,c]:[c])
  assert.deepEqual(compare(partial,4,'descriptive'),[3,1.5])
  const shared=songs.filter(pair=>pair.every(r=>partial.includes(r)))
  assert.deepEqual(compare(shared.flat(),2,'fallback'),[-1,-.5])
  for (const [v,c] of shared) {
    assert.equal(c.metrics.prominence_db-v.metrics.prominence_db,-1)
    assert.equal(c.metrics.depth_db-v.metrics.depth_db,-.5)
  }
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

test('sparse personal levels can reverse a direction independently for each ratio',()=>{
  const master=[1,2,3,4].map(i=>row('m'+i,-8,-18))
  const candidate=row('trial',-10,-20,'personal')
  const compare=values=>pairTargets([...master,...values.map((p,i)=>row('p'+i,p,-19,'personal'))],candidate)
  for (const values of [[-13,-5],[-13,-9,-5]]) {
    const {prominence,depth}=compare(values)
    assert.equal(prominence.reason,'unstable_direction')
    assert.equal(prominence.groups[1].unstable,true)
    assert.equal(prominence.groups[1].interval,'observed')
    assert.equal(depth.status,'descriptive')
    assert.equal(compare(values.slice(0,-1)).prominence.reason,'conflicting_sources')
  }
  for (const stable of [[-9],[-9,-5],[-9,-8,-5]]) assert.equal(compare(stable).prominence.status,'descriptive')
  assert.equal(pairTargets(master.slice(1),candidate).prominence.reason,'limited_reference_evidence')
})

test('decimal ties survive nested medians and leave-one-song-out checks',()=>{
  const candidate=row('trial',-9.998)
  const library=[1,2,3,4].flatMap(i=>[
    row('m'+i,-8.998),
    ...[-9.999,-9.997].map((p,k)=>({...row('p'+i,p,0,'personal'),version:5,passage:'a'+k,start:0,end:1}))
  ])
  const result=pairTargets(library,candidate).prominence
  assert.equal(result.status,'descriptive')
  assert.equal(result.groups[1].delta_db,0)
  const tied=[-9.999,-9.997,-9.995].map((p,i)=>row('a'+i,p,0,'personal'))
  const group=pairTargets(tied,candidate).prominence.groups[0]
  assert.equal(group.unstable,false)
  assert.equal(group.holdout_reversal,false)
  assert.deepEqual(group.holdout_delta_range_db,[-.002,0])
})

test('holdout signs use unrounded deltas and distinguish a tie from a reversal',()=>{
  const compare=values=>pairTargets(values.map((p,i)=>row(String(i),p)),row('trial',0)).prominence
  for(const [values,reversal] of [
    [[-3,-.0003,-.0001,3],false],
    [[-3,-.0003,0,3],false],
    [[-3,-.0003,.0001,3],true],
    [[-3,-.0001,.0001,3],true]
  ]) {
    const {groups:[g],status,reason}=compare(values)
    assert.equal(g.delta_db,0)
    assert.deepEqual(g.holdout_delta_range_db,[0,0])
    assert.equal(g.holdout_reversal,reversal)
    assert.equal(status,reversal?'fallback':'descriptive')
    assert.equal(reason,reversal?'unstable_direction':null)
  }
})

test('no pooling with separated sources, even for matching keys or complete sums',()=>{
  const known=row('known',-1), estimate=row('held',0,0,'estimate')
  const models=[row('other',-2,0,'estimate'),row('OTHER',1,0,'estimate')]
  const {prominence:p,depth:d}=pairTargets([known,...models],estimate)
  assert.equal(p.count,1)
  assert.equal(p.groups[0].type,'estimate')
  assert.equal(p.groups[0].unstable,true)
  assert.equal(p.groups[0].holdout_delta_range_db,null)
  assert.equal(p.groups[0].holdout_reversal,null)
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
  assert.deepEqual(p.groups[0].holdout_delta_range_db,[-2.5,-1.5])
  assert.equal(p.groups[0].holdout_reversal,false)
  assert.equal(d.count,1)
  assert.equal(d.excluded.missing_components,1)
  assert.equal(d.excluded.insufficient_overlap,1)
  assert.equal(d.groups[0].delta_db,0)
  assert.equal(d.groups[0].holdout_delta_range_db,null)
  assert.equal(d.groups[0].holdout_reversal,null)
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

test('identical quartiles and estimate splits can hide different recording sensitivity',()=>{
  const candidate=excerpt('trial',null,-10)
  function compare(offsets) {
    // Split the first recording across the candidate while preserving its vote.
    const rows=offsets.flatMap((v,i)=>(i===0?[2*v-1,1]:[v]).map(x=>excerpt(String(i),'a',-10+x)))
    const {groups:[g],reason}=pairTargets(rows,candidate).prominence
    assert.equal(reason,'unstable_direction')
    assert.equal(g.unstable,true)
    assert.equal(g.splits.same_passage,1)
    assert.equal(g.delta_db,1)
    assert.deepEqual(g.range_db,[-13,-9])
    return g
  }
  const split=compare([-7.5,-1.5,-.5,5.5])
  assert.deepEqual(split.holdout_delta_range_db,[.5,1.5])
  assert.equal(split.holdout_reversal,false)
  const both=compare([-5.88,-2.04,.04,3.88])
  assert.deepEqual(both.holdout_delta_range_db,[-.04,2.04])
  assert.equal(both.holdout_reversal,true)
})

test('unchecked estimates cannot alter song votes, splits or passage weighting',()=>{
  const trial=excerpt('hidden-held',null,0)
  const checked=excerpt('hidden-song','hidden-key',-2,-3)
  const legacy={...excerpt('hidden-song',null,6,8),version:3}
  const rows=[checked,legacy,{...legacy,song:'hidden-held'},{...legacy,section:'bridge'},
    {...excerpt('hidden-other','hidden-key',5,null),version:4}]
  const result=pairTargets(rows,trial,'estimate')
  const expected=pairTargets([checked],trial)
  expected.prominence.excluded={...expected.prominence.excluded,self:1,unmatched:1,unchecked_estimates:2}
  expected.depth.excluded={...expected.depth.excluded,self:1,unmatched:1,unchecked_estimates:1,missing_components:1}
  assert.deepEqual(result,expected)
  assert.doesNotMatch(JSON.stringify(result),/hidden-/i)
  assert.equal(pairTargets([legacy],trial).prominence.reason,'no_comparable_songs')
  assert(!Object.hasOwn(pairTargets(rows,row('held',0)).prominence.excluded,'unchecked_estimates'))
})

test('repeated known prints cannot reverse the direction when passages are identified',()=>{
  const trial=row('held',-4,-4,'personal')
  for(const type of ['master','personal']) {
    const clip=(passage,p)=>({...excerpt('private-song',passage,p,p),type,version:5})
    const cuts=[clip('private-a',-9),clip('private-b',3)]
    const repeats=[...cuts,clip('PRIVATE-A',-9),clip('private-a',-9)]
    const result=pairTargets(repeats,trial)
    assert.deepEqual(result,pairTargets(cuts,trial))
    assert.doesNotMatch(JSON.stringify(result),/private-/i)
    for(const metric of [result.prominence,result.depth]) {
      const [group]=metric.groups
      assert.equal(group.count,1)
      assert.equal(group.passage_weighted_songs,1)
      assert.equal(group.median_db,-3)
      assert.equal(group.delta_db,-1)
      assert(!Object.hasOwn(group,'splits'))
    }
    // Equal clip times alone cannot establish that these are the same passage.
    const legacy=repeats.map(({passage,...r})=>({...r,version:3}))
    const [group]=pairTargets(legacy,trial).prominence.groups
    assert.equal(group.passage_weighted_songs,0)
    assert.equal(group.median_db,-9)
    assert.equal(group.delta_db,5)
  }
})

test('partial passage identity falls back per song and only for the affected metric',()=>{
  const known=(song,key,p,d=p,end=2)=>({...excerpt(song,key,p,d,0,end),type:'personal',version:key?5:3})
  const rows=[known('one','a',-9),known('ONE','A',-9),known('one','b',3),known('two','a',-2)]
  for(const ambiguous of [known('one',null,-9,null),known('one','A',-9,null,2.01)]) {
    const trial=row('held',-4,-4)
    const result=pairTargets([...rows,ambiguous],trial)
    const [p]=result.prominence.groups, [d]=result.depth.groups
    assert.deepEqual([p.count,p.passage_weighted_songs,p.median_db],[2,1,-5.5])
    assert.deepEqual([d.count,d.passage_weighted_songs,d.median_db],[2,2,-2.5])
    assert.equal(result.depth.excluded.missing_components,1)
    assert.deepEqual(pairTargets([ambiguous,...rows].reverse(),trial),result)
  }
})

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

test('an unlabelled repeat can reverse a four-song comparison and partial keys require fallback',()=>{
  const reference=(song,passage,value)=>({...excerpt(song,passage,value),type:'master',version:passage?5:3})
  const trial=row('held',0)
  const base=['one','two'].flatMap(song=>[reference(song,'x',-10),reference(song,'y',6)])
    .concat(reference('three','x',-9),reference('four','x',8))
  const repeated=['one','two'].map(song=>reference(song,'Y',6))
  const known=pairTargets([...base,...repeated],trial).prominence
  assert.equal(known.status,'descriptive')
  assert.equal(known.groups[0].delta_db,2)
  assert.deepEqual(known,pairTargets(base,trial).prominence)
  const legacy=rows=>rows.map(({passage,...r})=>({...r,version:3}))
  const raw=pairTargets(legacy([...base,...repeated]),trial).prominence
  assert.equal(raw.groups[0].delta_db,-6)
  assert.equal(raw.reason,'incomplete_passage_identity')
  assert.equal(raw.status,'fallback')
  for (const ambiguous of [legacy(repeated),repeated.map(r=>({...r,end:2.1}))]) {
    const p=pairTargets([...base,...ambiguous],trial).prominence
    assert.equal(p.status,'fallback')
    assert.equal(p.reason,'incomplete_passage_identity')
    assert.equal(p.groups[0].passage_weighted_songs,2)
    assert.equal(p.groups[0].incomplete_passage_songs,2)
  }
})

test('dropping a whole recording can expose a conflict behind a tied personal median',()=>{
  const candidate=row('trial',0,0,'personal')
  const masters=[1,2,3,4].map(i=>row('m'+i,2,2))
  const personal=[row('low',-2,2,'personal'),row('tie',0,2,'personal'),
    ...['a','a','b'].map((passage,i)=>({...row(i?'REPEAT':'repeat',i===2?1:-1,2,'personal'),
      version:5,passage,start:0,end:1}))]
  const rows=[...masters,...personal]
  const compare=rows=>pairTargets(rows,candidate)
  const {prominence:p,depth:d}=compare(rows)
  assert.equal(p.groups[1].count,3)
  assert.equal(p.groups[1].median_db,0)
  assert.equal(compare(rows.slice(0,-3)).prominence.reason,'conflicting_sources')
  assert.equal(p.reason,'unstable_direction')
  assert.equal(p.groups[1].unstable,true)
  assert.equal(p.groups[1].holdout_reversal,false)
  assert.deepEqual(p.groups[1].holdout_delta_range_db,[0,1])
  assert.equal(p.groups[0].unstable,false)
  assert.equal(d.status,'descriptive')
  assert.equal(pairTargets(rows,candidate,'master').prominence.status,'descriptive')
  assert.deepEqual(compare(rows.reverse()).prominence,p)
})

test('a held recording leaves every source together before directions are compared',()=>{
  const masters=[row('one',0),row('two',0),row('A',2),row('B',2)]
  const personal=[row('low',-2,0,'personal'),row('a',0,0,'personal'),row('b',0,0,'personal')]
  const compare=rows=>pairTargets(rows,row('trial',0)).prominence
  // Dropping A or B pulls the master median to zero as the personal median falls.
  const rows=[...masters,...personal]
  assert.equal(compare(rows).status,'descriptive')
  for (const key of ['a','b']) {
    const held=compare(rows.filter(r=>r.song.toLowerCase()!==key))
    assert.deepEqual(held.groups.map(g=>g.median_db),[0,-1])
  }
  assert.equal(compare([...masters,...personal.slice(0,2),row('c',0,0,'personal')]).reason,'unstable_direction')
})

function reading(song,p,d=-18,type='master') {
  const r=row(song,p,d,type,'chorus')
  return {...r,version:type==='estimate'?6:5,id:'hidden-'+song,passage:'private-cut',start:27.875,end:28.875,
    metrics:{...r.metrics,active_blocks:9,paired_blocks:8,depth_active_blocks:d===null?0:9,depth_blocks:d===null?0:8}}
}

test('aliases reverse the comparison despite stable holdouts, same-key repeats do not',()=>{
  const trial=reading('secret-trial',-10,-20,'personal')
  const originals=[-14,-13,-12,-11,-6].map((p,i)=>reading('secret-'+i,p,-24+i))
  const compare=rows=>pairTargets(rows,trial)
  const baseline=compare(originals)
  assert.equal(baseline.prominence.groups[0].delta_db,2)
  assert(!baseline.prominence.groups[0].reuse_warning)
  const repeat={...originals[4],id:'hidden-repeat',song:'SECRET-4',passage:'PRIVATE-CUT'}
  assert.deepEqual(compare([...originals,repeat]),baseline)
  const copies=Array.from({length:5},(_,i)=>({...repeat,id:'hidden-'+i,song:'label-'+i,passage:'alternate'}))
  const rows=[...originals,repeat,...copies]
  const result=compare(rows)
  for (const metric of [result.prominence,result.depth]) {
    assert.equal(metric.count,10)
    assert.equal(metric.status,'descriptive')
    const [g]=metric.groups
    assert.equal(g.unstable,false)
    assert.equal(g.reuse_warning.peer_matches,6)
    assert.equal(g.reuse_warning.candidate_matches,0)
  }
  assert.equal(result.prominence.groups[0].delta_db,-4)
  for(const key of new Set(rows.map(r=>r.song.toLowerCase()))) {
    assert.equal(compare(rows.filter(r=>r.song.toLowerCase()!==key)).prominence.groups[0].delta_db,-4)
  }
  assert.deepEqual(compare(rows.reverse()),result)
  assert.doesNotMatch(JSON.stringify(result),/secret|hidden|private|alternate|label-|27\.875|28\.875/i)
})

test('only complete exact readings in the selected source and section warn',()=>{
  const trial=reading('trial',-10,-20,'personal')
  const a=reading('a',-6), b=reading('b',-6)
  const check=rows=>pairTargets(rows,trial)
  const clean=rows=>{
    const r=check(rows)
    for (const m of [r.prominence,r.depth]) assert(m.groups.every(g=>!g.reuse_warning))
  }
  clean([a,{...b,section:'verse'},{...b,type:'personal'},reading('c',-6,-18,'estimate')])
  clean([a,{...b,start:b.start-1e-6}])
  clean([a,{...b,end:b.end+1e-6}])
  for (const [k,v] of Object.entries(b.metrics)) if (typeof v==='number') {
    clean([a,{...b,metrics:{...b.metrics,[k]:v+(k.endsWith('_db')?1e-6:1)}}])
  }
  const dry=[reading('dry1',-8,null),reading('dry2',-8,null)]
  const r=check([...dry,a])
  assert.equal(r.prominence.groups[0].reuse_warning.peer_matches,2)
  assert.equal(r.depth.excluded.missing_components,2)
  assert(!r.depth.groups[0].reuse_warning)
  assert(!pairTargets([a,b,reading('p',-6,-18,'personal')],trial,'personal').prominence.groups[0].reuse_warning)
})

test('current and stored candidate matches count once and unchecked estimates stay out',()=>{
  const trial=reading('trial',-6,-18,'personal')
  const a=reading('alias',-6), saved=reading('TRIAL',-5)
  const rows=[a,saved,reading('ALIAS',-5),reading('other',-5)]
  const p=pairTargets(rows,trial).prominence
  assert.equal(p.excluded.self,1)
  assert.equal(p.groups[0].reuse_warning.candidate_matches,2)
  assert.equal(p.groups[0].reuse_warning.peer_matches,2)
  const live=pairTargets([a],trial).prominence.groups[0].reuse_warning
  assert.equal(live.candidate_matches,1)
  assert.equal(live.peer_matches,0)
  const estimate=r=>({...r,type:'estimate',version:6})
  const legacy=rows.slice(1).map(r=>({...estimate(r),version:4}))
  const e=pairTargets([a,estimate(rows[3]),...legacy],estimate(trial)).prominence
  assert.equal(e.excluded.unchecked_estimates,2)
  assert(!e.groups[0].reuse_warning)
  const checked=pairTargets(rows.map(estimate),estimate(trial)).prominence
  assert.equal(checked.reason,'estimates_only')
  assert.deepEqual(checked.groups[0].reuse_warning,p.groups[0].reuse_warning)
})

test('opposite unpaired activity distinguishes otherwise identical recording summaries',()=>{
  const trial=reading('trial',-10)
  const split=(song,d)=>{
    const r=reading(song,-5)
    return {...r,version:8,metrics:{...r.metrics,direct_only_blocks:d,returns_only_blocks:1-d}}
  }
  const a=split('a',1), b=split('b',0)
  const result=pairTargets([a,b],trial).depth
  assert.equal(result.count,2)
  assert(!result.groups[0].reuse_warning)
  assert(!result.groups[0].legacy_reuse_warning)
  assert.equal(pairTargets([a,split('c',1)],trial).depth.groups[0].reuse_warning.peer_matches,2)
})

function withSplit(r,direct=1) {
  return {...r,version:r.type==='estimate'?9:8,
    metrics:{...r.metrics,direct_only_blocks:direct,returns_only_blocks:1-direct}}
}

test('a mixed-version alias can pass the count check or mask a holdout reversal',()=>{
  const trial=withSplit(reading('secret-trial',-12,-24,'personal'))
  const rows=[-13,-9,-6,-14].map((p,i)=>reading('secret-'+i,p,p-12))
  const copy=withSplit({...rows[2],song:'secret-alias',passage:'alternate'})
  for(const [n,reason,delta] of [[3,'limited_reference_evidence',-4.5],[4,'unstable_direction',-3]]) {
    const originals=rows.slice(0,n)
    const before=pairTargets(originals,trial)
    const result=pairTargets([...originals,copy],trial)
    for(const k of ['prominence','depth']) {
      assert.equal(before[k].reason,reason)
      assert.equal(result[k].status,'descriptive')
      const [g]=result[k].groups
      assert.equal(g.count,n+1)
      assert.equal(g.delta_db,delta)
      assert(!g.reuse_warning)
      assert.equal(g.legacy_reuse_warning.peer_matches,2)
      assert.equal(g.legacy_reuse_warning.candidate_matches,0)
      assert.match(g.legacy_reuse_warning.advice,/unknown.*Independent recordings can match/)
    }
    assert.doesNotMatch(JSON.stringify(result),/secret|hidden|private|alternate|27\.875|28\.875/i)
    assert.deepEqual(pairTargets([copy,...originals,copy].reverse(),trial),result)
    assert.deepEqual(pairTargets([...originals,{...copy,song:'SECRET-2'}],trial),before)
  }
})

test('legacy advisories require the same window, source, section and every shared measurement',()=>{
  const trial=withSplit(reading('trial',-10))
  const a=reading('a',-6), b=withSplit(reading('b',-6))
  const clean=other=>{
    const r=pairTargets([a,other],trial)
    for(const m of [r.prominence,r.depth]) assert(m.groups.every(g=>!g.legacy_reuse_warning))
  }
  clean({...b,start:b.start-1e-6})
  clean({...b,end:b.end+1e-6})
  clean({...b,type:'personal'})
  clean({...b,section:'verse'})
  for(const [k,v] of Object.entries(a.metrics)) {
    const changed=typeof v==='number'?v+(k.endsWith('_db')?1e-6:1):'insufficient_overlap'
    clean({...b,metrics:{...b.metrics,[k]:changed}})
  }
  const missing=reading('a',-6,null)
  const other={...missing,version:8,song:'b',metrics:{...missing.metrics,direct_only_blocks:null,returns_only_blocks:null}}
  const g=pairTargets([missing,other],trial).prominence.groups[0]
  assert.equal(g.reuse_warning.peer_matches,2)
  assert(!g.legacy_reuse_warning)
})

test('live and saved candidate aliases are distinct from peers and exclude unchecked estimates',()=>{
  const a=reading('a',-6,-19,'estimate')
  const live=withSplit({...a,song:'trial'})
  const old={...a,version:3}
  delete old.passage
  const saved={...a,song:'TRIAL',metrics:{...a.metrics,prominence_db:-4}}
  const b=withSplit({...saved,song:'b'})
  const group=rows=>pairTargets(rows,live).depth.groups[0]
  assert(!group([old,b,{...saved,version:4}]).legacy_reuse_warning)
  const g=group([a,a,b,b,saved,saved])
  assert.equal(g.legacy_reuse_warning.candidate_matches,2)
  assert.equal(g.legacy_reuse_warning.peer_matches,0)
  assert(!g.reuse_warning)
  const exact=group([a,withSplit(a),saved,b])
  assert.equal(exact.reuse_warning.candidate_matches,1)
  assert.equal(exact.legacy_reuse_warning.candidate_matches,1)
  const peers=group([a,withSplit({...a,song:'c'}),withSplit({...a,song:'d'})])
  assert.equal(peers.reuse_warning.peer_matches,2)
  assert.equal(peers.legacy_reuse_warning.peer_matches,1)
})

test('an unkeyed known print with insufficient overlap can warn only for prominence',()=>{
  const a=reading('a',-10,null)
  delete a.passage
  a.version=3
  Object.assign(a.metrics,{depth_status:'insufficient_overlap',depth_active_blocks:9,depth_blocks:2})
  const b={...a,song:'b',version:8,metrics:{...a.metrics,direct_only_blocks:2,returns_only_blocks:5}}
  const r=pairTargets([a,b],withSplit(reading('trial',-7)))
  assert.equal(r.prominence.groups[0].legacy_reuse_warning.peer_matches,2)
  assert.equal(r.depth.excluded.insufficient_overlap,2)
  assert.equal(r.depth.groups.length,0)
})

test('different generated stems with identical readings keep both votes',()=>{
  const measure=require('./pair-metrics.cjs')
  // Orthogonal square waves at different frequencies, with equal block powers.
  function signal(song,n) {
    const wave=(bit,gain)=>Float64Array.from({length:96000},(_,i)=>(i & bit) ? gain : -gain)
    const vocal=wave(n,.125), backing=wave(2*n,.25)
    const mix=vocal.map((v,i)=>v+backing[i])
    const m=measure({type:'known',mix,vocal,backing})
    const r=reading(song,m.prominence_db.median,null)
    return {...r,metrics:{...r.metrics,active_blocks:m.active_blocks,paired_blocks:m.paired_blocks}}
  }
  const rows=[signal('one',16),signal('two',64)]
  assert.deepEqual(rows[0].metrics,rows[1].metrics)
  const p=pairTargets(rows,reading('trial',-10)).prominence
  assert.equal(p.count,2)
  assert.equal(p.reason,'limited_reference_evidence')
  assert.equal(p.groups[0].reuse_warning.peer_matches,2)
  assert.match(p.groups[0].reuse_warning.advice,/Independent recordings can match/)
})
