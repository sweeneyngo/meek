const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { writeDifference, checkWetChange, checkSendSamples, measureActiveSend, measureSendCues } = require('./trial.cjs')

const section = {start:4,end:8193}
const length = 8200*8 // one full block plus a partial block
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'aa-returns-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  let i = 0
  function print(...rows) {
    const file = path.join(root,String(++i))
    const offset = 2*i
    const data = Buffer.alloc(offset+length)
    for (const [frame,left,right] of rows) {
      data.writeFloatLE(left,offset+frame*8)
      data.writeFloatLE(right,offset+frame*8+4)
    }
    fs.writeFileSync(file,data)
    return {file,offset,length}
  }
  return {print,out:path.join(root,'difference.wav')}
}

// Every row is 100 ms of direct, selected return and optional other return.
function sendPrints(t,rows,tail=0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'aa-send-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const length = (rows.length*4800-tail)*8
  return ['wet','muted','direct'].map((role,index)=>{
    const file = path.join(root,role), offset = 2*index
    const data = Buffer.alloc(offset+length)
    for (let i=0;i<length/4;i++) {
      const [d,r,m=[0,0]] = rows[Math.floor(i/9600)], ch=i%2
      const value = d[ch]+(index<2?m[ch]:0)+(index===0?r[ch]:0)
      data.writeFloatLE(value,offset+4*i)
    }
    fs.writeFileSync(file,data)
    return {file,offset,length}
  })
}

test('one selected return uses complete direct-active blocks across read boundaries',t=>{
  const rows = [0,1,2,4,8,16].map(x=>[[.125,.125],[x/64,0],[0,.0625]])
  // Retain the silent return in the median. Reject a quiet direct block and
  // ignore a loud partial tail that would otherwise change the activity gate.
  rows.push([[.0015,.0015],[.125,.125]],[[0,0],[.25,.25]],[[.875,.875],[0,0]])
  const a = measureActiveSend(...sendPrints(t,rows,1))
  assert.deepEqual([a.complete_blocks,a.active_blocks,a.block_ms],[8,6,100])
  // Middle blocks have L-only return amplitudes 2/64 and 4/64.
  assert(Math.abs(a.stereo.median_db-10*Math.log10(1/16))<1e-8)
  assert(Math.abs(a.mono.median_db-10*Math.log10(1/32))<1e-8)
  assert.equal(a.stereo.reason,null)
  assert.equal(a.mono.reason,null)
})

test('one cancelled block withholds the affected reading without changing coverage',t=>{
  const d=[.125,.125], r=[.03125,.03125]
  function replaceOne(row) {
    const rows = Array(6).fill([d,r])
    rows[4]=row
    const a = measureActiveSend(...sendPrints(t,rows))
    assert.equal(a.active_blocks,6)
    return a
  }
  for (const row of [[d,[.03125,-.03125]],[[.125,-.125],r],[d,[.125,-.375]]]) {
    const a = replaceOne(row)
    assert(Number.isFinite(a.stereo.median_db))
    assert.equal(a.mono.median_db,null)
    assert.match(a.mono.reason,/cancellation/)
  }
  for (const row of [[d,[-.125,-.125]],[d,r,[-.15625,-.15625]]]) {
    const a = replaceOne(row)
    assert.deepEqual(a.stereo,{median_db:null,reason:'cancellation'})
    assert.deepEqual(a.mono,a.stereo)
  }
})

test('silent, sparse and malformed active send inputs cannot produce misleading readings',t=>{
  const d=[.125,.125], r=[.03125,.03125], zero=[0,0]
  for (const quiet of [zero,[.0005,.0005]]) {
    const a = measureActiveSend(...sendPrints(t,Array(6).fill([quiet,r])))
    assert.equal(a.active_blocks,0)
    assert.deepEqual(a.stereo,{median_db:null,reason:'insufficient_activity'})
    assert.deepEqual(a.mono,a.stereo)
  }
  const few = measureActiveSend(...sendPrints(t,Array(4).fill([d,r])))
  assert.equal(few.stereo.median_db,null)
  for (const quiet of [3,6]) {
    const rows = Array(quiet).fill([d,zero]).concat(Array(6-quiet).fill([d,r]))
    const sparse = measureActiveSend(...sendPrints(t,rows))
    assert.equal(sparse.active_blocks,6)
    assert.deepEqual(sparse.stereo,{median_db:null,reason:'silent_return'})
    assert.deepEqual(sparse.mono,sparse.stereo)
  }
  const [w,m,v] = sendPrints(t,Array(6).fill([d,r]))
  assert.throws(()=>measureActiveSend(w,m,{...v,length:v.length-8}),/Unequal/)
  fs.truncateSync(v.file,v.offset+v.length-1)
  assert.throws(()=>measureActiveSend(w,m,v))
  const tail = Array(6).fill([d,r]).concat([[[NaN,0],r]])
  assert.throws(()=>measureActiveSend(...sendPrints(t,tail,4799)),/Invalid active send/)
})

test('send cues isolate the return and use exact half-open stereo and mono windows',t=>{
  const {print} = fixture(t)
  const room_gap = {start:1,end:4801}, echo_entry = {start:4360,end:8200}
  const muted = print([1,.125,-.125])
  const vocal = print([1,.375,-.375],[8199,.125,0])
  const before = {vocal,mix:print([0,1,1],[1,.5,-.5],[4801,.25,.25])}
  const after = {vocal,mix:print([1,.25,-.25],[4801,.25,.25])}
  const [room,echo] = measureSendCues(before,after,muted,{echo_entry,room_gap})
  const db = power=>10*Math.log10(power)
  assert.deepEqual(room,{cue:'room_gap',start_frame:1,end_frame:4801,
    stereo:{return_dbfs:db(.25**2/4800),mix_dbfs:db(.5**2/4800),mix_change_db:db(.25),
      difference_dbfs:db(.25**2/4800)},
    mono:{return_dbfs:null,mix_dbfs:null,mix_change_db:null,difference_dbfs:null}})
  const same = {mix_dbfs:db(.25**2/3840),mix_change_db:0,difference_dbfs:null}
  assert.deepEqual(echo,{cue:'echo_entry',start_frame:4360,end_frame:8200,
    stereo:{...same,return_dbfs:db(.125**2/2/3840)},mono:{...same,return_dbfs:db(.0625**2/3840)}})
  assert.deepEqual(measureSendCues(before,after,muted,{room_gap:null,echo_entry}),[echo])
  assert.deepEqual(measureSendCues(before,after,muted,{}),[])
  assert.equal(measureSendCues(before,{vocal,mix:print()},muted,{room_gap})[0].stereo.mix_change_db,null)
})

test('correlated room and echo cuts can move stereo and mono in opposite directions',t=>{
  const {print} = fixture(t)
  const gain = 10**(-3/20)
  const room = [1/16,-1/8], backing = [1/16,1/32]
  const evidence = {room_gap:{start:0,end:4800},echo_entry:{start:4360,end:8200}}
  // Each cue spans whole cycles of both tones, even across the last file block.
  // Dry and both returns share 500 Hz. Only the 1 kHz backing adds in power.
  function render(vocal,bed=[0,0]) {
    return print(...Array.from({length:8200},(_,i)=>{
      const phase = 2*Math.PI*i/96
      return [i,...vocal.map((v,ch)=>v*Math.sin(phase)+bed[ch]*Math.sin(2*phase))]
    }))
  }
  const pair = wet=>({vocal:render(wet),mix:render(wet,backing)})
  const close = (actual,expected)=>assert(Number.isFinite(actual) &&
    Math.abs(actual-expected)<1e-5,actual+' vs '+expected)
  const db = power=>10*Math.log10(power)
  // With the left-heavy dry signal and positive polarity, reducing room
  // changes the full mix by about -0.56 dB in stereo and +0.49 dB in mono.
  for (const dry of [[5/16,1/16],[1/32,1/8]]) {
    for (const polarity of [1,-1]) {
      const echo = room.map(v=>polarity*v/2)
      const wet = (r,e)=>dry.map((v,ch)=>v+r*room[ch]+e*echo[ch])
      const original = wet(1,1)
      const before = pair(original)
      for (const selected of [room,echo]) {
        const trim = g=>selected===room ? wet(g,1) : wet(1,g)
        const muted = render(trim(0))
        const trial = trim(gain)
        const after = pair(trial)
        const check = checkSendSamples(before.vocal,after.vocal,muted)
        assert(check.peak_error<1e-7 && check.mono_peak_error<1e-7)
        const cues = measureSendCues(before,after,muted,evidence)
        assert.deepEqual(cues.map(c=>c.cue),['room_gap','echo_entry'])
        for (const mode of ['stereo','mono']) {
          // Analytic sine power from peak mid and side amplitudes.
          const power = ([l,r])=>((l+r)**2+(mode==='stereo'?(l-r)**2:0))/8
          const mix = power(original)+power(backing)
          for (const cue of cues) {
            const m = cue[mode]
            close(m.return_dbfs,db(power(selected)))
            close(m.mix_dbfs,db(mix))
            close(m.mix_change_db,db((power(trial)+power(backing))/mix))
            close(m.difference_dbfs,db(power(selected)*(1-gain)**2))
          }
        }
      }
    }
  }
})

test('send verification rejects the wrong correlated return, both cuts and dry gain drift',t=>{
  const {print} = fixture(t)
  const gain = 10**(-3/20)
  const vocal = (dry,room,echo)=>print([0,dry/4+room/8+echo/16,dry/8-room/4-echo/8])
  const before = vocal(1,1,1), muted = vocal(1,0,1)
  checkSendSamples(before,vocal(1,gain,1),muted)
  for (const wrong of [vocal(1,1,gain),vocal(1,gain,gain),vocal(.99,gain,1)]) {
    assert.throws(()=>checkSendSamples(before,wrong,muted),/Unexpected send change/)
  }
})

test('invalid send cues and corrupt measurements fail closed',t=>{
  const {print} = fixture(t)
  const pair = {vocal:print(),mix:print()}
  const room_gap = {start:0,end:4800}
  for (const bad of [{start:-1,end:4799},{start:0.5,end:4800.5},{start:0,end:3840},{start:3401,end:8201}]) {
    assert.throws(()=>measureSendCues(pair,pair,pair.vocal,{room_gap:bad}))
  }
  assert.throws(()=>measureSendCues(pair,pair,print([4799,0,NaN]),{room_gap}))
  assert.throws(()=>measureSendCues(pair,pair,{...pair.vocal,length:length-8},{room_gap}))
})

test('a 3 dB send cut changes only the selected return through its final stereo frame',t=>{
  const {print} = fixture(t)
  const gain = 10**(-3/20)
  const muted = print([4,.25,-.25])
  const before = print([4,.5,-.5],[8199,0,.125])
  const trial = (error,tail)=>print([4,.25+.25*gain+error,-.25-.25*gain-error],[8199,0,tail])
  const after = trial(4e-6,.125*gain+2e-6)
  const result = checkSendSamples(before,after,muted)
  assert(Math.abs(result.change_peak-(.25*(1-gain)-4e-6))<1e-7)
  assert(Math.abs(result.peak_error-4e-6)<1e-7)
  assert(Math.abs(result.mono_peak_error-1e-6)<1e-7)
  assert.throws(()=>checkSendSamples(before,trial(.01,.125*gain),muted))
  assert.throws(()=>checkSendSamples(before,trial(0,.125),muted))
  assert.throws(()=>checkSendSamples(before,before,before),/measurable/)
  assert.throws(()=>checkSendSamples(before,after,{...muted,length:length-8}))
  assert.throws(()=>checkSendSamples(before,after,print([4,.25,-.25],[8199,NaN,0])))
})

test('signed direct change is a new stereo float WAV including the last frame',t=>{
  const {print,out} = fixture(t)
  const a = print([4,.25,-.25]), b = print([4,.125,.25],[8199,0,-.125])
  const pcm = writeDifference(a,b,out)
  assert.equal(pcm.length,length)
  const expected = Buffer.alloc(length)
  expected.writeFloatLE(-.125,4*8)
  expected.writeFloatLE(.5,4*8+4)
  expected.writeFloatLE(-.125,length-4)
  assert(fs.readFileSync(out).subarray(pcm.offset).equals(expected))
  assert.throws(()=>writeDifference(b,a,out),/EEXIST/)
  const decoded = spawnSync('ffmpeg',['-nostdin','-v','error','-i',out,'-ar','48000','-ac','2','-f','f32le','-'],
    {windowsHide:true,timeout:10000})
  assert.equal(decoded.status,0,decoded.stderr?.toString())
  assert(decoded.stdout.equals(expected))
})

test('wet difference includes both channels, gaps, and the last audible return',t=>{
  const {print} = fixture(t)
  const a = print([8192,.25,.125])
  const direct = [8192,-.125,.25], wet = [8192,.125,.375]
  const tail = [[8193,-.125,0],[8198,0,.0625],[8199,1e-6,0]]
  const b = print(wet,...tail), predicted = print(direct,...tail)
  const check = (after,expected)=>checkWetChange(a,after,expected,section)
  assert.deepEqual(check(b,predicted),{peak_error:0,tail_peak:.125,tail_frames:6})
  assert.deepEqual(check(print(wet),print(direct)),{peak_error:0,tail_peak:0,tail_frames:0})
  assert.throws(()=>check(print(wet),predicted))
  assert.throws(()=>check(b,print(direct)))
  assert.throws(()=>check(b,print([8192,.125,-.25],...tail)))
  assert.throws(()=>check(print(wet,...tail,[8199,0,.0625]),predicted))
  assert.throws(()=>check(print([3,0,-0],wet,...tail),predicted),/before/)
  assert.throws(()=>check(print([8192,.25,.125],...tail),print(...tail)),/measurable/)
})

test('invalid, silent and truncated changes fail closed',t=>{
  const {print,out} = fixture(t)
  const a = print(), b = print([4,.25,0])
  for (const bad of [a,print([4,.25,0],[8199,0,NaN]),{...b,length:length-8},
    {...b,length:length-1},{...b,offset:-1},{...b,offset:b.offset+8}]) {
    assert.throws(()=>writeDifference(a,bad,out))
    assert(!fs.existsSync(out))
    assert.throws(()=>checkWetChange(a,bad,bad,section))
    assert.throws(()=>checkWetChange(a,b,bad,section))
  }
  for (const bad of [{start:0.5},{end:8201},{start:section.end}]) {
    assert.throws(()=>checkWetChange(a,b,b,{...section,...bad}))
  }
})

test('leveling reductions use stereo energy on exact cue frames and scan the full print',t=>{
  const {measureLeveling} = require('./trial.cjs')
  const {print} = fixture(t)
  const cue = {peak:[4356,6276],recovery:[6276,8196],drop_db:8}
  const on = print([4356,.125,0],[6275,0,-.125],[6276,.0625,0],[8195,0,-.0625])
  const off = print([4355,.5,0],[4356,.25,0],[6275,0,-.125],[6276,.03125,0],[8195,0,-.03125],[8199,0,.75])
  const result = measureLeveling(on,off,cue)
  assert.equal(result.peak_difference,.75)
  assert(Math.abs(result.peak_reduction_db-10*Math.log10(2.5))<1e-10)
  assert(Math.abs(result.recovery_reduction_db-20*Math.log10(.5))<1e-10)
})

test('direct peak estimate uses pre-fader stereo RMS on the marked frames only',t=>{
  const {measureLeveling} = require('./trial.cjs')
  const {print} = fixture(t)
  const cue = {peak:[320,2240],recovery:[2400,4320],drop_db:8}
  const plan = {clock:48000,vocal_db:-6,rides:[{start:0,end:320}]}
  const response = {leveling_ratio:2,leveling_check:cue,estimated_crest_reduction_db:.49,deess_spans:[]}
  const controls = [{index:0,value:-18},{index:1,value:2},{index:15,value:0}]
  const stages = [{role:'low_mid',effect:'ReaEQ'},{role:'leveling',effect:'ReaComp',controls}]
  const report = {plan,foundation:{stages,evidence:{leveling_threshold_db:-18,response}}}
  const close = (a,b)=>assert(Math.abs(a-b)<1e-10)
  for (const [l,r] of [[.25,.25],[.25,-.25],[0,.25],[.25,.125]]) {
    // Alternate sound and silence. Larger samples just outside the cue
    // must not move the estimate, even though they set the print maximum.
    const stem = gain=>print([319,.875,0],[2240,0,.875],[2400,.03125,.03125],
      ...Array.from({length:960},(_,i)=>[321+i*2,l*gain,r*gain]))
    const on = stem(.75), off = stem(1)
    const direct = measureLeveling(on,off,cue,report)
    const estimate = direct.peak_steady_state
    const rms = 20*Math.log10(Math.hypot(l,r)/2)+6
    const predicted = (rms+18)/2, measured = -20*Math.log10(.75)
    close(estimate.pre_fader_rms_dbfs,rms)
    assert.equal(estimate.threshold_dbfs,-18)
    assert.equal(estimate.ratio,2)
    close(estimate.estimated_reduction_db,predicted)
    close(direct.peak_reduction_db,measured)
    close(estimate.measured_minus_estimated_db,measured-predicted)
    assert(!Object.hasOwn(measureLeveling(on,off,cue),'peak_steady_state'))
  }
})

test('a below-threshold estimate is zero and an ambiguous peak keeps only the measurements',t=>{
  const {measureLeveling} = require('./trial.cjs')
  const {print} = fixture(t)
  const cue = {peak:[1920,3840],recovery:[3840,5760],drop_db:8}
  const stem = value=>print(...Array.from({length:1920},(_,i)=>[1920+i,value,value]),[3840,.0625,0])
  const on = stem(.05), off = stem(.1) // −20 dBFS after a +3 dB fader, below threshold before it.
  const plan = {clock:48000,vocal_db:3,rides:[]}
  const response = {leveling_ratio:1.65,leveling_check:cue,deess_spans:[[3840,5280]]}
  const controls = [{index:0,value:-21},{index:1,value:1.65},{index:15,value:0}]
  const stages = [{role:'leveling',effect:'ReaComp',controls},
    {role:'de_essing',effect:'ReaComp',wet_points:[[0,0],[3840,0],[4080,.25],[5040,.25],[5280,0]]}]
  const evidence = {leveling_threshold_db:-21,response}
  const report = {plan,foundation:{stages,evidence}}
  const measured = measureLeveling(on,off,cue)
  const peak = measureLeveling(on,off,cue,report).peak_steady_state
  assert.equal(peak.estimated_reduction_db,0)
  assert.equal(peak.measured_minus_estimated_db,measured.peak_reduction_db)
  for (const edit of [
    p=>p.vocal_db=NaN, p=>p.clock=44100, p=>p.rides=[{start:3839,end:6000}],
    (p,e)=>e.leveling_threshold_db=null, (p,e)=>e.response.leveling_ratio=1,
    (p,e)=>e.response.deess_spans=[[1,1921]], (p,e)=>e.response.leveling_check.peak=[0,1920],
    (p,e,s)=>s[0].controls[0].value=-20, (p,e,s)=>s[0].controls[1].value=2,
    (p,e,s)=>s[0].controls[2].value=1, (p,e,s)=>s[1].wet_points=[],
    (p,e,s)=>s[1].wet_points[1][1]=.25, (p,e,s)=>s[0].controls=[],
    (p,e,s)=>s.splice(0,1), (p,e)=>delete e.response.leveling_ratio,
    (p,e,s)=>s.push({role:'low_mid',effect:'ReaEQ'})
  ]) {
    const changed = structuredClone(report)
    edit(changed.plan,changed.foundation.evidence,changed.foundation.stages)
    assert.deepEqual(measureLeveling(on,off,cue,changed),{...measured,peak_steady_state:null})
  }
})

test('leveling requires complete audible cues, finite prints and measurable change',t=>{
  const {measureLeveling} = require('./trial.cjs')
  const {print} = fixture(t)
  const cue = {peak:[0,1920],recovery:[2400,4320],drop_db:7}
  const on = print([0,.25,0],[2400,.125,0]), off = print([0,.5,0],[2400,.125,0])
  assert.equal(measureLeveling(on,off,cue).recovery_reduction_db,0)
  for (const bad of [on,print([0,.25,0]),print([2400,.125,0]),{...off,length:length-8},
    print([0,.5,0],[2400,.125,0],[8199,NaN,0])]) {
    assert.throws(()=>measureLeveling(on,bad,cue))
    assert.throws(()=>measureLeveling(bad,on,cue))
  }
  for (const patch of [{peak:[0,1919]},{peak:[-1,1919]},{peak:[.1,1920.1]},{drop_db:NaN},
    {recovery:[1919,3839]},{recovery:[6281,8201]}]) {
    assert.throws(()=>measureLeveling(on,off,{...cue,...patch}))
  }
})

test('de-essing measures both channels across blocks and allows signed event changes',t=>{
  const {measureDeess} = require('./trial.cjs')
  const {print} = fixture(t)
  const spans = [[0,2],[8191,8193],[8199,8200]]
  const on = print([0,0,.25],[8191,.125,0],[8192,0,-.125],[8199,0,.125])
  const off = print([0,0,.125],[8191,.25,0],[8192,0,-.125],[8199,0,.5])
  const events = spans.map(([start_frame,end_frame],i)=>({
    start_frame,end_frame,reduction_db:10*Math.log10([.25,2.5,16][i])
  }))
  assert.deepEqual(measureDeess(on,off,spans,true),{events,outside_peak_difference:0,peak_difference:.375})
})

test('de-essing gaps are exact on direct prints, while wet tails and silence are reported',t=>{
  const {measureDeess} = require('./trial.cjs')
  const {print} = fixture(t)
  const spans = [[3,6],[9,12]]
  const on = print([3,.25,0],[9,0,.25])
  for (const extra of [[2,0,-0],[6,1e-7,0],[8199,0,.5]]) {
    const off = print([3,.5,0],[9,0,.25],extra)
    assert.throws(()=>measureDeess(on,off,spans,true),/outside/)
  }
  const tail = print([3,.5,0],[8199,0,-.5])
  const wet = measureDeess(on,tail,spans,false)
  assert.equal(wet.peak_difference,.5)
  assert.equal(wet.outside_peak_difference,.5)
  assert.equal(wet.events[1].reduction_db,null)
  const missing = print([3,.5,0])
  assert.throws(()=>measureDeess(on,missing,spans,true),/Silent/)
  assert.throws(()=>measureDeess(missing,on,spans,true),/Silent/)
  assert.throws(()=>measureDeess(on,on,spans,true),/measurable/)
  assert.deepEqual(measureDeess(missing,missing,spans,false).events.map(e=>e.reduction_db),[0,null])
})

test('de-essing rejects ambiguous windows, invalid modes and nonfinite tails',t=>{
  const {measureDeess} = require('./trial.cjs')
  const {print} = fixture(t)
  const on = print([1,.25,0]), off = print([1,.5,0])
  for (const spans of [null,[],[null],[[0,1,2]],[[0,0]],[[0,1.5]],[[-1,2]],[[1,8201]],
    [[1,3],[3,5]],[[1,4],[3,5]],[[4,6],[1,3]]]) {
    assert.throws(()=>measureDeess(on,off,spans,false))
  }
  assert.throws(()=>measureDeess(on,off,[[1,3]],1))
  assert.throws(()=>measureDeess(on,{...off,length:length-8},[[1,3]],false))
  assert.throws(()=>measureDeess(on,print([1,.5,0],[8199,0,Infinity]),[[1,3]],false))
  assert.throws(()=>measureDeess(print([1,NaN,0]),off,[[1,3]],true))
})

test('low-mid change uses only the marked wet vocal including both channels',t=>{
  const {measureEq} = require('./trial.cjs')
  const {print} = fixture(t)
  const on=print([3,1,0],[4,0,.25],[8192,.125,0],[8193,0,.9])
  const off=print([4,0,.5],[8192,.25,0])
  assert.deepEqual(measureEq(on,off,[4,8193]),{wet_change_db:10*Math.log10(.25),peak_difference:.25})
  assert.throws(()=>measureEq(on,on,[4,8193]))
  assert.deepEqual(measureEq(on,on,[4,8193],false),{wet_change_db:0,peak_difference:0})
  assert.throws(()=>measureEq(on,off,[5,8192]))
  assert.throws(()=>measureEq(on,off,[4,8201]))
  assert.throws(()=>measureEq(on,print([6,NaN,.25]),[4,8]))
})
