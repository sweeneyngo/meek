const test = require('node:test')
const assert = require('node:assert/strict')
const { checkEdits, expectations, renderCopy } = require('./preview.cjs')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const markPrint = require('./print.cjs')

function blockPrinter(t,block) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'aa-blocks-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  let id = 0
  return function print(values) {
    const file = path.join(root,String(++id)), offset = 12, length = values.length*block*8
    const data = Buffer.alloc(offset+length)
    for (const [i,value] of values.entries()) {
      for (let j=0;j<block;j++) {
        const pos = offset+(i*block+j)*8
        data.writeFloatLE(value,pos)
        data.writeFloatLE(-value,pos+4)
      }
    }
    fs.writeFileSync(file,data)
    return {file,offset,length}
  }
}

test('EQ cue uses the strongest sustained wet difference inside both sources and a single phrase',t=>{
  const { findEqChange } = require('./trial.cjs')
  const block = 4800, print = blockPrinter(t,block)
  const first = [0,5*block], last = [6*block,11*block]
  const plan = {phrases:[first,last],rides:[],vocal:{rate:48000,frames:last[1]},
    instrumental:{rate:44100,frames:11*4410}}
  const response = {deess_spans:[]}
  const levels = Array(11).fill(.125)
  const dry = print(levels), steady = print(levels.map(()=>.25))
  // The early spike has the highest peak, but less energy than five later blocks.
  // The much larger difference between phrases must be ignored.
  const wet = print([.125,.375,.125,.125,.125,.875,.25,.25,.25,.25,.25])
  const run = (on=wet,off=dry,bed=dry)=>findEqChange(on,off,bed,{plan,foundation:{evidence:{response}}})
  assert.deepEqual(run(),last)
  assert.deepEqual(run(steady),first)
  assert.equal(run(dry),null)
  assert.equal(run(print(levels.map(v=>v+5e-6))),null)
  for (const role of ['vocal','instrumental']) {
    const source = plan[role]
    source.frames -= source.rate/10
    assert.deepEqual(run(),first)
    source.frames += source.rate/10
  }
  plan.rides = [{start:last[0]-2000,end:last[0]+1}]
  assert.deepEqual(run(),first)
  response.deess_spans = [[first[1]-1,first[1]+1440]]
  assert.equal(run(),null)
  plan.rides = []
  const quiet = print(levels.map((v,i)=>i===8?.0009:v))
  assert.equal(run(quiet),null)
  assert.equal(run(wet,quiet),null)
  assert.equal(run(wet,dry,quiet),null)
  plan.phrases = [[last[0],8*block],[8*block,last[1]]]
  assert.equal(run(),null)
})

test('recovery ranks paired bypass drops before the fader and measures the same wet and mix frames',t=>{
  const { measureRecovery } = require('./trial.cjs')
  const block = 1920, print = blockPrinter(t,block)
  const levels = [.125,.03125,.03125,.125,.03125,.125,.03125]
  const off = print(levels)
  const on = print(levels.map((v,i)=>v/([4,6].includes(i)?4:i===1?2:1)))
  const wet = print(levels.map((v,i)=>i===4?v/2:v))
  const mix = print(levels.map((v,i)=>i===4?v*2:v))
  const plan = {phrases:[[0,7*block]],rides:[],vocal_db:-12}
  const evidence = {leveling_threshold_db:-12,response:{deess_spans:[]}}
  const run = (direct=on,bypass=off)=>measureRecovery(direct,bypass,wet,off,mix,off,{plan,foundation:{evidence}})
  // Block 4 straddles the 8192-frame read boundary and ties block 6.
  const best = run(), db = 20*Math.log10(2)
  assert.equal(best.start_frame,4*block)
  assert.equal(best.eligible_drops,3)
  assert(Math.abs(best.direct_db-2*db)<1e-6)
  assert(Math.abs(best.wet_db-db)<1e-6)
  assert(Math.abs(best.mix_db+db)<1e-6)
  const silence = print(levels.map(()=>0))
  const quiet = measureRecovery(on,off,silence,off,mix,silence,{plan,foundation:{evidence}})
  assert.equal(quiet.wet_db,null)
  assert.equal(quiet.mix_db,null)
  assert.equal(run(off,off),null)
  assert.equal(run(off,on),null)
  // A shallow crossing, a below-floor recovery and a drop below the threshold throughout.
  const invalid = [.07,.055,.125,.0001,.045,.01,.01]
  assert.equal(run(print(invalid.map(v=>v/2)),print(invalid)),null)
  plan.rides = [{start:2*block,end:3*block+1}]
  assert.equal(run().start_frame,6*block)
  evidence.response.deess_spans = [[6*block,6*block+1440]]
  assert.equal(run().start_frame,block)
  plan.phrases = [[0,block],[block,7*block]]
  assert.equal(run(),null)
})

const source = { frames: 44100, rate: 44100 }
const manifest = { schema: 1, run: 'a', vocal: { file: 'vocal.wav' }, instrumental: { file: 'instrumental.flac' } }
const report = { ok: true, run: 'a', plan: { schema: 1, clock: 48000, vocal: source,
  instrumental: source, vocal_db: -1, instrumental_db: -2, rides: [] } }
const receipt = '7.76/x64 OK'
const base = [
  '<REAPER_PROJECT 0.1 "7.76/win64" 1 0',
  '  RENDER_FILE ""', '  RENDER_PATTERN ""', '  RENDER_FMT 0 2 0',
  '  <RECORD_CFG', '    ZXZhdxgAAQ==', '  >',
  '  <RENDER_CFG', '    ZXZhdxgAAQ==', '  >',
  '  RENDER_RANGE 1 0 0 0 1000'
]
const template = count => [...base,...Array(count).fill('    MUTESOLO 0 0 0'),'>'].join('\r\n')

test('a fresh preview requires known original envelopes, effects and media on both tracks', () => {
  const clean = {
    vocal_pre_fx:'matched', instrumental_pre_fx:'matched',
    vocal_post_fx:'matched', instrumental_post_fx:'matched', vocal_return_fx:'matched', instrumental_fx:'matched',
    vocal_media:{status:'matched',changes:{}}, instrumental_media:{status:'matched',changes:{}}
  }
  checkEdits(clean)
  assert.throws(()=>checkEdits(null),/before rendering/)
  for (const key of Object.keys(clean)) {
    for (const status of ['changed','unknown',undefined]) {
      const value = key.endsWith('_media') ? {status} : status
      assert.throws(()=>checkEdits({...clean,[key]:value}),new RegExp(key))
    }
    assert.throws(()=>checkEdits({...clean,[key]:null}),new RegExp(key))
  }
})

test('fall back when effects are skipped and check exact ride edges', () => {
  const empty = expectations({ ...report, space: { entry: null, returns: [] } }, manifest)
  assert.equal(empty.entry, 'Meek')
  assert.equal(empty.frames, 288000)
  const plan = { ...report.plan, rides: [{ start: 10000, end: 18000, gain_db: -3 }] }
  const spec = expectations({ ...report, plan, foundation: { entry: 'Open Foundation.lua',
    stages: [{ effect: 'ReaComp', controls: [{ index: 0, label: 'Threshold', value: -20 }] }] } }, manifest)
  assert.equal(spec.entry, 'Foundation')
  assert(spec.header.includes('local rides={{0,0},{10000,0},{10960,-3},{17040,-3},{18000,0}}'))
  assert(spec.header.includes('{0,"Threshold",-20}'))
  assert(spec.header.includes('local phrases={}'))
  const level = (start,end,gain_db) => ({start,end,gain_db})
  const levels = { ...report.plan, phrase_levels:[level(48000,96000,-2),level(144000,240000,1),level(240000,300000,0)] }
  assert(expectations({ ...report, plan:levels },manifest).header
    .includes('local phrases={{0,-2},{112800,-2},{127200,1},{237600,1},{242400,0}}'))
  assert.throws(() => expectations(report, { ...manifest, run: 'other' }))
})

test('muting keeps every return with the vocal and preserves recording settings', () => {
  for (const tracks of [2,3,4]) {
    for (const part of ['mix','vocal','backing']) {
      const copy = renderCopy(template(tracks),part,'new folder',{ tracks, frames: 288000 },receipt)
      assert(copy.includes('<RECORD_CFG\n    ZXZhdxgAAQ=='))
      assert(copy.includes('<RENDER_CFG\n    ZXZhdyAAAQ=='))
      assert(copy.includes('RENDER_RANGE 0 0 6 0 1000'))
      const mutes = [...copy.matchAll(/MUTESOLO (\d)/g)].map(m => Number(m[1]))
      const wanted = {mix:[0,0,0,0], vocal:[0,1,0,0], backing:[1,0,1,1]}
      assert.deepEqual(mutes, wanted[part].slice(0,tracks))
    }
  }
})

test('isolate both direct feeds and keep the return tracks in the prediction',()=>{
  for (const tracks of [3,4]) {
    const spec = {entry:'Space',tracks,frames:288000}
    for (const part of ['direct','trial-direct','predicted']) {
      const render = s=>renderCopy(template(tracks),part,'copy',s,receipt)
      const mutes = [...render(spec).matchAll(/MUTESOLO (\d)/g)].map(m=>Number(m[1]))
      assert.deepEqual(mutes,(part==='predicted' ? [0,1,0,0] : [0,1,1,1]).slice(0,tracks))
      assert.throws(()=>render({...spec,entry:'Foundation'}))
      assert.throws(()=>render({...spec,tracks:2}))
    }
    assert.throws(()=>renderCopy(template(tracks),'other','copy',spec,receipt))
  }
})

test('refuse unexpected host, missing checks, modified templates and ambiguous paths', () => {
  const spec = expectations(report,manifest)
  const render = (s,r,d='new') => renderCopy(s,'mix',d,spec,r)
  for (const bad of [undefined,'','7.76/x64 error','7.75/x64 OK']) assert.throws(() => render(template(2),bad))
  for (const bad of [template(3),template(2).replace('7.76','7.78'),
    template(2).replace('RENDER_FMT 0','RENDER_FMT 1'),template(2)+'\nRENDER_FILE ""']) {
    assert.throws(() => render(bad,receipt))
  }
  assert.throws(() => render(template(2),receipt,'$project'))
})

function printFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'aa-print-'))
  t.after(() => fs.rmSync(root,{recursive:true,force:true}))
  // REAPER float format, an odd-sized padded chunk and two stereo frames.
  // The bytes aaPr in a payload must not be mistaken for a top-level marker.
  const bytes = Buffer.concat([
    Buffer.from('RIFF....WAVEfmt \x12\0\0\0'),
    Buffer.from('0300020080bb000000dc0500080020000000','hex'),
    Buffer.from('junk\x05\0\0\0aaPr!\0data\x10\0\0\0'),
    Buffer.from('0000803e000000bf000080bf00000000','hex')
  ])
  bytes.writeUInt32LE(bytes.length-8,4)
  return { file:path.join(root,'mix.wav'), bytes }
}

test('print marker is anonymous and preserves chunk offsets, padding and every sample', t => {
  const { file, bytes } = printFixture(t)
  fs.writeFileSync(file,bytes)
  markPrint(file)
  const marked = fs.readFileSync(file)
  assert.equal(marked.readUInt32LE(4),marked.length-8)
  assert.deepEqual(marked.subarray(0,4),bytes.subarray(0,4))
  assert.deepEqual(marked.subarray(8,bytes.length),bytes.subarray(8))
  assert.deepEqual(marked.subarray(bytes.length),Buffer.from('aaPr\x10\0\0\0meek-aa-print-v1'))
  assert.throws(() => markPrint(file),/already marked/)
  assert.deepEqual(fs.readFileSync(file),marked)
})

test('malformed and truncated prints are rejected before writing', t => {
  const { file, bytes } = printFixture(t)
  const short = Buffer.from(bytes.subarray(0,-1))
  short.writeUInt32LE(short.length-8,4)
  const bad = Buffer.from(bytes)
  bad.write('RIFX')
  for (const invalid of [bad, bytes.subarray(0,7), bytes.subarray(0,-1), short]) {
    fs.writeFileSync(file,invalid)
    assert.throws(() => markPrint(file),/Invalid RIFF|Truncated WAV/)
    assert.deepEqual(fs.readFileSync(file),invalid)
  }
})


test('one trial stays within the original vocal and relative fader limits', () => {
  const { trialLevel } = require('./trial.cjs')
  const plan = report.plan
  assert.equal(trialLevel(plan,'0.5'),-0.5)
  assert.equal(trialLevel(plan,'-1'),-2)
  for (const db of ['','0','-0.01','1.001','1.5','NaN','0x1','1;2','-2']) {
    assert.throws(() => trialLevel(plan,db),/trial/)
  }
  for (const values of [
    { neutral:true }, { vocal_db:6, instrumental_db:0 },
    { vocal_db:2, instrumental_db:-22 }
  ]) assert.throws(() => trialLevel({...plan,...values},'0.5'),/trial/)
  assert.equal(trialLevel({...plan,vocal_db:1.24,instrumental_db:-9.28},'0.5'),1.74)
  assert.throws(() => trialLevel({...plan, vocal_db:-60, instrumental_db:-58},'-1'),/trial/)
})

test('a revision cannot move the backing, bypass a processor or change a ride', () => {
  const { checkTrial } = require('./trial.cjs')
  const before = { vocal:{db:-1,points:[[48000,-3]]}, instrumental:{db:-2}, native:[{enabled:true}] }
  const after = { ...before, vocal:{...before.vocal, db:-0.5} }
  checkTrial(before,after,-0.5)
  for (const bad of [before, {...after,vocal:{db:null}}, {...after,instrumental:{db:-1}},
    {...after,native:[{enabled:false}]}, {...after,vocal:{db:-0.5,points:[]}}]) {
    assert.throws(() => checkTrial(before,bad,-0.5))
  }
  assert.equal(before.vocal.db,-1)
})

test('every print sample must reflect the single requested fader change', t => {
  const { checkSamples } = require('./trial.cjs')
  const print = (factor,offset=0) => {
    const {file,bytes} = printFixture(t)
    for (let i=bytes.length-16;i<bytes.length;i+=4) {
      bytes.writeFloatLE(bytes.readFloatLE(i)*factor,i)
    }
    bytes.writeFloatLE(offset,bytes.length-4)
    fs.writeFileSync(file,bytes)
    return markPrint(file)
  }
  const original = print(1)
  const gain = 10**(-0.5/20)
  assert.equal(checkSamples(original,print(1),1),0)
  assert(checkSamples(original,print(gain),gain)<1e-6)
  assert.throws(() => checkSamples(original,print(1,1e-7),1),/backing/)
  assert.throws(() => checkSamples(original,print(1),gain),/vocal/)
  assert.throws(() => checkSamples(original,print(gain,0.01),gain),/vocal/)
  assert.throws(() => checkSamples(original,print(gain,NaN),gain),/vocal/)
})

test('reject intersample overload before applying any monitoring trim', t => {
  const { truePeak } = require('./trial.cjs')
  const { run } = require('./preview.cjs')
  for (const amplitude of [0.5,1.1]) {
    // 12 kHz at a quarter-pi offset keeps all 48 kHz samples below full scale.
    const { file } = printFixture(t)
    const wave = amplitude+'*cos(PI*n/2+PI/4)'
    run('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
      'aevalsrc='+wave+'|'+wave+':s=48000:d=2','-af','afade=t=in:d=0.01,afade=t=out:st=1.99:d=0.01',
      '-c:a','pcm_f32le',file])
    if (amplitude<1) assert(truePeak(file)<-5)
    else assert.throws(() => truePeak(file),/true peak headroom/)
  }
})

test('choose one numbered cue from the current balance, Foundation or Space plan', () => {
  const {sectionTrial,preview} = require('./preview.cjs')
  const block = 4*48000
  const plan = {...report.plan, vocal:{rate:44100,frames:44100*24}, instrumental:{rate:48000,frames:48000*26}}
  const first = {start:0,end:2*block,audition_db:1.5}
  const last = {start:4*block,end:6*block,audition_db:-1.25}
  const input = {plan,sections:[first,last]}
  assert.deepEqual(sectionTrial(input,'1'),{number:1,start:0,end:384000,delta:1.5,ramp:28800})
  assert.deepEqual(sectionTrial({...input,foundation:{entry:'Open Foundation.lua'}},'2'),
    {number:2,start:768000,end:1152000,delta:-1.25,ramp:28800})
  for (const raw of ['','0','-1','1.5','1e0','01','3',' 1','1;2','9007199254740993']) {
    assert.throws(()=>sectionTrial(input,raw),/section/)
  }
  for (const bad of [{start:-block},{start:1},{end:block},{end:7*block},{end:NaN},
    {audition_db:0},{audition_db:1.51},{audition_db:'-1'}]) {
    assert.throws(()=>sectionTrial({plan,sections:[{...first,...bad}]},'1'),/section/)
  }
  const lift = (basis,audition_db)=>sectionTrial({plan,sections:[{...first,basis,audition_db}]},'1').delta
  assert.equal(lift('vocal',9),9)
  for (const bad of [['vocal',9.01],['vocal',-1.51],['backing',1.51]]) assert.throws(()=>lift(...bad),/section/)
  assert.throws(()=>sectionTrial({plan,sections:[]},'1'),/No such section/)
  const room = {effect:'ReaVerbate', send_db:-21}, echo = {effect:'ReaDelay', send_db:-28}
  const space = {entry:'Open Space.lua',source:'Vocal',mode:'post_fader',wet_only:true,returns:[room,echo]}
  const select = patch => sectionTrial({...input,space:{...space,...patch}},'1')
  for (const ok of [{},{returns:[room]},{entry:null,returns:[]}]) {
    assert.deepEqual(select(ok),sectionTrial(input,'1'))
  }
  for (const bad of [{entry:null},{returns:[]},{returns:null},{returns:[echo]},{returns:[room,room]},
    {returns:[room,echo,echo]},{returns:[{...room,send_db:NaN}]},{source:'Backing'},{wet_only:false},
    {mode:'pre_fader'}]) {
    assert.throws(()=>select(bad),/return routing/)
  }
  assert.throws(()=>preview(['--trial-section=1','--space']),/Missing --vocal/)
  for (const flag of ['--neutral','--trial-section=2','--trial-vocal-db=0.5']) {
    assert.throws(()=>preview(['--trial-section=1',flag]),/trial/)
  }
})

test('only vocal auditions can inset the edges of complete section evidence',()=>{
  const {sectionTrial} = require('./preview.cjs')
  const sec = 48000
  const plan = {...report.plan,vocal:{rate:44100,frames:12*44100},instrumental:{rate:sec,frames:12*sec}}
  const base = {basis:'vocal',start:4*sec,end:12*sec,audition_db:-1}
  const cue = {...base,evidence_start:base.start,evidence_end:base.end}
  const select = (section,p=plan)=>sectionTrial({plan:p,sections:[section]},'1')
  assert.deepEqual(select(cue),select(base))
  for (const [left,right] of [[0,.5],[1,0],[1.5,2],[2,2]]) {
    const start = base.start+left*sec, end = base.end-right*sec
    assert.deepEqual(select({...cue,start,end}),{number:1,start,end,delta:-1,ramp:28800})
  }
  for (const bad of [{...base,evidence_start:base.start},{...base,evidence_end:base.end},{...base,start:5*sec}])
    assert.throws(()=>select(bad),/section/)
  for (const bad of [{basis:'backing'},{basis:undefined},{evidence_start:null},{evidence_end:null},
    {evidence_start:NaN},{evidence_end:'576000'},{evidence_start:3.5*sec},{evidence_end:12.5*sec},
    {start:8*sec,evidence_start:8*sec},{start:3.5*sec},{end:12.5*sec},{start:6.5*sec},{end:9.5*sec},
    {start:4.25*sec},{end:11.75*sec},{start:null},{end:'576000'}])
    assert.throws(()=>select({...cue,...bad}),/section/)
  // The audible range fits, but the evidence extends past one source.
  for (const role of ['vocal','instrumental']) {
    const short = {...plan[role],frames:11*plan[role].rate}
    assert.throws(()=>select({...cue,end:10*sec},{...plan,[role]:short}),/section/)
  }
})

test('a section only activates post-FX volume on an initially static vocal', () => {
  const {checkSectionTrial} = require('./preview.cjs')
  const vocal = {static_fader:true,post_fx_volume:false,db:-4.13,points:[[48000,-3,0]]}
  const before = {vocal,instrumental:{static_fader:true,post_fx_volume:false,db:-2},native:[{enabled:true}]}
  const after = {...before,vocal:{...vocal,static_fader:false,post_fx_volume:true}}
  checkSectionTrial(before,after)
  for (const value of [null,undefined,false]) {
    assert.throws(()=>checkSectionTrial(before,{...after,vocal:{...after.vocal,post_fx_volume:value}}))
  }
  for (const role of ['vocal','instrumental']) {
    for (const value of [null,undefined,true]) {
      const changed={...before,[role]:{...before[role],post_fx_volume:value}}
      assert.throws(()=>checkSectionTrial(changed,after),/default Volume/)
    }
  }
  assert.throws(()=>checkSectionTrial(before,{...after,instrumental:{...after.instrumental,post_fx_volume:true}}))
  for (const bad of [before,{...after,vocal:{...after.vocal,db:0}},
    {...after,vocal:{...after.vocal,points:[]}},{...after,native:[]},{...after,instrumental:{db:0}}]) {
    assert.throws(()=>checkSectionTrial(before,bad))
  }
  assert.throws(()=>checkSectionTrial(after,after))
  const muted = {...before,instrumental:{static_fader:false}}
  assert.throws(()=>checkSectionTrial(muted,{...after,instrumental:muted.instrumental}))
})

test('check stereo PCM through each reopened ramp, the plateau and both boundaries', t => {
  const {checkSectionSamples} = require('./trial.cjs')
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'aa-section-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const start=8190,end=start+70000,ramp=28800
  const length=(end+2)*8
  const file = name=>({file:path.join(root,name),length,offset:0})
  const original=file('original'),trial=file('trial')
  const dry=Buffer.alloc(length),wet=Buffer.alloc(length)
  for (const delta of [1.5,-1.25]) {
    const gain = 10**(delta/20)
    // Deliberately distinct curves. Reading the first ramp backwards cannot pass.
    const rise = t=>10**(t*delta/20)
    const fall = t=>gain+(1-gain)*t
    const table = f=>Array.from({length:121},(_,i)=>f(i/120))
    const curve = {up:table(rise),down:table(fall)}
    const section={start,end,delta,ramp}
    for (let i=0;i<length/8;i++) {
      const factor=i<start || i>=end ? 1 : i<start+ramp ? rise((i-start)/ramp)
        : i>=end-ramp ? fall((i-end+ramp)/ramp) : gain
      for (const [channel,x] of [[0,.125],[4,-.5]]) {
        dry.writeFloatLE(x,i*8+channel)
        wet.writeFloatLE(x*factor,i*8+channel)
      }
    }
    fs.writeFileSync(original.file,dry)
    fs.writeFileSync(trial.file,wet)
    const verify = (c=curve)=>checkSectionSamples(original,trial,section,c)
    assert(verify()<1e-5)
    for (const bad of [{up:curve.up.slice(1)}, {down:curve.up}, {down:curve.up.slice().reverse()},
      {up:curve.up.map((v,i)=>i===5?NaN:v)}]) assert.throws(()=>verify({...curve,...bad}))
    for (const frame of [start-1,start+121,start+ramp,end-ramp+480,end]) {
      const bad=Buffer.from(wet)
      const at=frame*8+4
      bad.writeFloatLE(bad.readFloatLE(at)+(frame<start||frame>=end?1e-7:.01),at)
      fs.writeFileSync(trial.file,bad)
      assert.throws(()=>verify(),/Vocal/)
    }
    assert.throws(()=>checkSectionSamples(original,original,section,curve),/Vocal/)
    fs.writeFileSync(original.file,Buffer.alloc(length))
    assert.throws(()=>checkSectionSamples(original,original,section,curve),/No measurable/)
  }
})

test('send trials require exactly one existing post-fader return and preserve the other settings',()=>{
  const {preview,sendTrial,checkSendTrial} = require('./preview.cjs')
  const room = {effect:'ReaVerbate',send_db:-21}, echo = {effect:'ReaDelay',send_db:-28}
  const space = {entry:'Open Space.lua',source:'Vocal',mode:'post_fader',wet_only:true,returns:[room,echo]}
  const send = sendTrial({...report,space},'room')
  assert.deepEqual(send,{role:'room',index:1,effect:'ReaVerbate',db:-21,target:-24})
  assert.equal(sendTrial({...report,space},'echo').index,2)
  for (const bad of [null,{...space,returns:[room]},{...space,wet_only:false},{...space,returns:[echo,room]}])
    assert.throws(()=>sendTrial({...report,space:bad},'echo'))
  for (const flags of [[],['--space','--neutral'],['--space','--trial-send=echo'],
    ['--space','--trial-section=1'],['--space','--trial-vocal-db=-1']])
    assert.throws(()=>preview(['--trial-send=room',...flags]),/trial/)
  assert.throws(()=>preview(['--space','--trial-send=delay']),/trial/)
  const before = {capture:{id:'11111111-1111-1111-1111-111111111111',unix_s:100},
    vocal:{db:1},native:[{...room,routed:true},echo]}
  const after = {...before,capture:{id:'22222222-2222-2222-2222-222222222222',unix_s:102},
    native:[{...room,routed:true,send_db:-24},echo]}
  const fx = {stages:[{effect:room.effect,role:'room',routing:{routed:true,planned_send_db:-21,measured_send_db:-21}}]}
  const revised = checkSendTrial(before,after,fx,send)
  assert.equal(revised.stages[0].routing.measured_send_db,-24)
  assert.equal(fx.stages[0].routing.measured_send_db,-21)
  for (const bad of [before,{...after,vocal:{db:0}},{...after,native:[after.native[0],{...echo,send_db:-31}]}])
    assert.throws(()=>checkSendTrial(before,bad,fx,send))
  for (const [part,mask] of [['without-room','0110'],['without-echo','0101']]) {
    const copy = renderCopy(template(4),part,'copy',{entry:'Space',tracks:4,frames:288000},receipt)
    assert.equal([...copy.matchAll(/MUTESOLO (\d)/g)].map(m=>m[1]).join(''),mask)
  }
  assert.throws(()=>renderCopy(template(3),'without-echo','copy',{entry:'Space',tracks:3,frames:288000},receipt))
})

test('hundredth-dB send trials keep measured values distinct from the decimal target',()=>{
  const {sendTrial,checkSendTrial,sendNotes} = require('./preview.cjs')
  const room = {effect:'ReaVerbate',send_db:-21,routed:true}
  const echo = {effect:'ReaDelay',send_db:-29.01,routed:true}
  const space = {entry:'Open Space.lua',source:'Vocal',mode:'post_fader',wet_only:true,returns:[room,echo]}
  const send = sendTrial({...report,space},'echo')
  assert.equal(send.target,-32.01)
  const shot = send_db=>({native:[room,{...echo,send_db}]})
  const check = (from,to)=>{
    const routing = {routed:true,planned_send_db:echo.send_db,measured_send_db:from}
    const fx = {stages:[{effect:echo.effect,role:'echo',routing}]}
    return checkSendTrial(shot(from),shot(to),fx,send).stages[0].routing
  }
  assert.equal(check(-29.01,-32.01).planned_send_db,-32.01)
  assert.equal(check(-29.0100000001,-32.0099999999).measured_send_db,-32.0099999999)
  for (const delta of [-0.01,-0.001,0.001,0.01]) {
    assert.throws(()=>check(-29.01+delta,-32.01))
    assert.throws(()=>check(-29.01,-32.01+delta))
  }
  const notes = sendNotes({trial_send:'echo',original_send_db:send.db,trial_send_db:send.target,send_check:{cues:[]}})
  assert(notes.includes('send from -29.01 to -32.01 dB'))
})

test('insert bypass requires responsive Space and a single trial',()=>{
  const {preview} = require('./preview.cjs')
  // Stop at required inputs, before resolving a profile or starting the host.
  for (const role of ['leveling','de_essing','low_mid']) {
    const trial = ['--space','--responsive','--trial-bypass='+role]
    assert.throws(()=>preview(trial),/Missing --vocal/)
    for (const missing of ['--space','--responsive'])
      assert.throws(()=>preview(trial.filter(arg=>arg!==missing)),/trial/)
    for (const other of ['--neutral','--trial-bypass=leveling','--trial-send=room','--trial-section=1','--trial-vocal-db=-1'])
      assert.throws(()=>preview([...trial,other]),/trial/)
  }
  assert.throws(()=>preview(['--space','--responsive','--trial-bypass=room']),/trial/)
})

function bypassFixture(stages,index,envelope=null) {
  const inserts = stages.map((stage,slot)=>({...stage,slot,track:'Vocal'}))
  const chain = [...inserts,{role:'room',effect:'ReaVerbate',track:'Vocal Room',slot:0}]
  const processing = {stages:chain.map(stage=>({...stage,status:'confirmed'}))}
  const before = {variant:'Space',vocal:{db:1,fx:inserts.map(({slot})=>({id:'fx-'+slot,enabled:true}))},
    native:chain.map(({slot,track,effect})=>({slot,track,effect,enabled:true,offline:false,matched:true,routed:true}))}
  before.native[index].wet_envelope = envelope
  before.capture = {id:'11111111-1111-1111-1111-111111111111',unix_s:100}
  const after = structuredClone(before)
  after.capture = {id:'22222222-2222-2222-2222-222222222222',unix_s:102}
  after.native[index].enabled = after.vocal.fx[index].enabled = false
  const expected = structuredClone(processing)
  expected.stages[index].status = 'bypassed'
  return {before,after,processing,expected}
}

test('leveling bypass requires one identified insert and its measured release cue',()=>{
  const {levelingTrial,checkLevelingTrial} = require('./preview.cjs')
  const eq = {role:'low_mid',effect:'ReaEQ'}, comp = {role:'leveling',effect:'ReaComp'}
  const deess = {role:'de_essing',effect:'ReaComp'}
  const stages = [eq,comp,deess]
  const cue = {peak:[4800,6720],recovery:[7200,9120],drop_db:6}
  const response = {leveling_check:cue,estimated_crest_reduction_db:1.25}
  const select = (inserts,values=response)=>levelingTrial({...report,foundation:{
    entry:'Open Foundation.lua',stages:inserts,evidence:{response:values}}})
  const trial = select(stages)
  assert.deepEqual(trial,{index:1,cue,estimate:1.25})
  assert.equal(select([comp,deess]).index,0)
  for (const bad of [[eq,deess],[comp,comp],[{...comp,effect:'ReaEQ'}]]) assert.throws(()=>select(bad))
  for (const bad of [null,{}, {...response,leveling_check:null},{...response,estimated_crest_reduction_db:NaN}])
    assert.throws(()=>select(stages,bad))

  const {before,after,processing,expected} = bypassFixture(stages,1)
  const check = (a=before,b=after,p=processing)=>checkLevelingTrial(a,b,p,trial)
  const original = structuredClone({before,after,processing})
  assert.deepEqual(check(),expected)
  assert.deepEqual({before,after,processing},original)
  for (const edit of [
    (a,b)=>{b.native[1].enabled=true}, (a,b)=>{b.vocal.fx[1].enabled=true},
    (a,b)=>{b.native[2].enabled=b.vocal.fx[2].enabled=false}, (a,b)=>{b.vocal.db=0},
    a=>{a.native[1].enabled=false}, a=>{a.vocal.fx[1].enabled=false},
    (a,b)=>{a.native[1].slot=b.native[1].slot=2},
    (a,b,p)=>{p.stages[1].status='adjusted'}, (a,b,p)=>{p.stages[1].role='de_essing'}
  ]) {
    const args = structuredClone([before,after,processing])
    edit(...args)
    assert.throws(()=>check(...args))
  }
})

test('de-essing bypass requires three distinct untreated spans and exact 5 ms Wet ramps',()=>{
  const {deessTrial,checkDeessTrial} = require('./preview.cjs')
  const spans = [[4800,7200],[14400,15840],[24000,36480]]
  const points = ranges=>[[0,0],...ranges.flatMap(([a,b])=>[[a,0],[a+240,.25],[b-240,.25],[b,0]])]
  const comp = {role:'leveling',effect:'ReaComp'}
  const deess = {role:'de_essing',effect:'ReaComp',wet_points:points(spans)}
  const stages = [comp,deess]
  const select = (inserts,ranges=spans,rides=[])=>deessTrial({...report,plan:{...report.plan,rides},foundation:{
    entry:'Open Foundation.lua',stages:inserts,evidence:{response:{deess_spans:ranges}}}})
  const trial = select(stages)
  assert.deepEqual(trial,{index:1,spans,points:points(spans)})
  // With a cut set, the de-esser is heard in full. A long S and one inside a ride count too.
  const long = [[4800,7200],[14400,15840],[24000,40000]]
  const full = [[0,0],...long.flatMap(([a,b])=>[[a,0],[a+240,1],[b-240,1],[b,0]])]
  const sharp = (wet,cut)=>deessTrial({...report,plan:{...report.plan,rides:[{start:33600,end:40800,gain_db:-3}]},foundation:{
    entry:'Open Foundation.lua',stages:[{...deess,wet_points:wet}],evidence:{response:{deess_spans:long,deess_cut_db:cut}}}})
  assert.deepEqual(sharp(full,6),{index:0,spans:long,points:full})
  assert.throws(()=>sharp(points(long),6))
  assert.throws(()=>sharp(full))
  assert.equal(select([deess]).index,0)
  for (const bad of [[comp],[deess,comp],[deess,deess],[{...deess,effect:'ReaEQ'}],[{...deess,wet_points:null}]])
    assert.throws(()=>select(bad))
  assert.throws(()=>select(stages,spans,[{start:33600,end:40800,gain_db:-3}]))
  for (const ranges of [spans.slice(0,2),[...spans.slice(0,2),[47520,49440]],[spans[0],[6720,9600],spans[2]],
    ...[[0,2400],[4800,5760],[480,13440]].map(first=>[first,...spans.slice(1)])])
    assert.throws(()=>select([{...deess,wet_points:points(ranges)}],ranges))
  for (const bad of [[5041,.25],[5040,.24999]]) {
    const edited = structuredClone(deess)
    edited.wet_points[2] = bad
    assert.throws(()=>select([edited]))
  }

  const envelope = {active:true,points:deess.wet_points.map(([t,v])=>[t,v,0])}
  envelope.points[2] = [5040.0005,.2499995,0]
  const fixture = bypassFixture(stages,1,envelope)
  const check = ({before,after,processing})=>checkDeessTrial(before,after,processing,trial)
  const original = structuredClone(fixture)
  assert.deepEqual(check(fixture),fixture.expected)
  assert.deepEqual(fixture,original)
  // Both snapshots can agree on an envelope that differs from the plan.
  for (const wet of [null,{...envelope,active:false},{...envelope,points:envelope.points.slice(1)},
    ...[[5040.002,.25,0],[5040,.249998,0],[5040,.25,1]].map(point=>{
      const bad = structuredClone(envelope)
      bad.points[2] = point
      return bad
    })]) {
    assert.throws(()=>check(bypassFixture(stages,1,wet)))
  }
  for (const edit of [
    f=>{f.after.native[1].enabled=true}, f=>{f.after.vocal.fx[1].enabled=true},
    f=>{f.after.native[0].enabled=f.after.vocal.fx[0].enabled=false},
    f=>{f.after.native[1].wet_envelope.points.pop()}, f=>{f.processing.stages[1].role='leveling'},
    f=>{f.processing.stages[1].status='adjusted'}
  ]) {
    const bad = structuredClone(fixture)
    edit(bad)
    assert.throws(()=>check(bad))
  }
})

test('direct de-essing compares the same loudest 5 ms in each original cue, including dry edges',t=>{
  const { measureDeess } = require('./trial.cjs')
  const print = blockPrinter(t,1)
  const spans = [[8640,19200],[20640,22560],[26880,28800-336]]
  const cues = [[8160,19680],[20160,23040],[26400,29280]].map(([start,end])=>({kind:'possible_sibilance',start,end}))
  const off = Array(30000).fill(.125)
  // Off-grid attack, louder gap outside either cue, sustained peak and a dry tail after a 7 ms trim.
  for (const start of [8191,21093,29040]) off.fill(.5,start,start+240)
  off.fill(.875,19680,20160)
  const bypass = print(off)
  const on = print(off.map((v,i)=>spans.some(([a,z])=>a<=i && i<z) ? v/2 : v))
  const run = observations=>measureDeess(on,bypass,spans,true,{...report,observations}).events
  const events = run([cues[2],cues[0],cues[1]])
  const cut = 10*Math.log10(4)
  assert.deepEqual(events.map(e=>e.peak_5ms),[
    {start_frame:8191,position:'before',reduction_db:0},
    {start_frame:21093,position:'full',reduction_db:cut},
    {start_frame:29040,position:'after',reduction_db:0}
  ])
  assert(events.every(e=>e.reduction_db===cut))
  for (const missing of [undefined,[],[cues[0],cues[0]],[{...cues[0],end:19679}],[{...cues[0],end:21120}],
    [cues[0],{...cues[1],start:19200}]]) assert.equal(run(missing)[0].peak_5ms,null)
  assert.equal(run(cues.slice(1))[1].peak_5ms.position,'full')
  assert(!('peak_5ms' in measureDeess(on,bypass,spans,false,{...report,observations:cues}).events[0]))
})

test('a 5 ms peak crossing a Wet ramp includes the unchanged samples and keeps the bypass time',t=>{
  const { measureDeess } = require('./trial.cjs')
  const print = blockPrinter(t,1), spans = [[4800,7200]]
  const observations = [{kind:'possible_sibilance',start:4320,end:7680}]
  for (const [start,position] of [[4680,'rise'],[7080,'fall']]) {
    const other = position==='rise' ? 7320 : 4320
    const off = Array(8000).fill(.125).fill(.5,start,start+240).fill(.49,other,other+240)
    const on = off.map((v,i)=>4800<=i && i<7200 ? v/2 : v)
    const [event] = measureDeess(print(on),print(off),spans,true,{...report,observations}).events
    assert.deepEqual(event.peak_5ms,{start_frame:start,position,reduction_db:10*Math.log10(1.6)})
  }
  const off = Array(8000).fill(.125).fill(.5,5200,5440)
  const muted = print(off.slice().fill(0,5200,5440))
  const [event] = measureDeess(muted,print(off),spans,true,{...report,observations}).events
  assert.equal(event.peak_5ms,null)
  assert(event.reduction_db>0)
})

test('send notes separate the selected effect from the marked window and the full mix',()=>{
  const {sendNotes} = require('./preview.cjs')
  const base = {trial_send:'echo',original_send_db:-28,trial_send_db:-31}
  const summary = cues=>sendNotes({...base,send_check:{cues}})
  assert.match(summary([]),/No marked pause/)
  const stereo = {return_dbfs:-42,mix_dbfs:-25.13,mix_change_db:-0.00001,difference_dbfs:-52.68}
  const mono = {return_dbfs:null,mix_dbfs:null,mix_change_db:null,difference_dbfs:null}
  const text = summary([{cue:'room_gap',start_frame:24000,end_frame:28800,stereo,mono},
    {cue:'echo_entry',start_frame:240000,end_frame:243840,stereo:{...stereo,mix_change_db:0.15},mono}])
  for (const phrase of ['echo send from -28 to -31 dB','Pause at 0.50-0.60 s','Start listening at 0.00 s',
    'Phrase entry at 5.00-5.08 s','original echo return -42.00 dBFS','original mix -25.13 dBFS',
    'under 0.005 dB lower','+0.15 dB','difference signal -52.68 dBFS','silent','unavailable','pending']) {
    assert(text.includes(phrase),phrase)
  }
  assert.doesNotMatch(text,/NaN|Infinity|undefined|null/)
})

test('send notes distinguish direct-active coverage, median level and unavailable folds',()=>{
  const {sendNotes} = require('./preview.cjs')
  const active_vocal = {block_ms:100,complete_blocks:21,active_blocks:17,
    stereo:{median_db:-26.375,reason:null},mono:{median_db:null,reason:'fold_cancellation'}}
  const text = sendNotes({trial_send:'room',original_send_db:-23,trial_send_db:-26,
    send_check:{active_vocal,cues:[]}})
  for (const part of ['17 of 21 complete 100 ms blocks','original room return relative to direct vocal',
    'stereo -26.38 dB','mono unavailable (fold cancellation)','fading sung word','No marked pause','clearer with less Room'])
    assert(text.includes(part),part)
  assert.doesNotMatch(text,/NaN|Infinity|undefined|null|outside the marked pause|Pause at /)
})

test('Room notes invite a second listen without assigning a time to an unmarked fade',()=>{
  const {sendNotes} = require('./preview.cjs')
  // A fading ending at 3.60 s precedes the only measured pause, after a dry stop.
  const level = {return_dbfs:-42,mix_dbfs:-31,mix_change_db:-0.02,difference_dbfs:-52.69}
  const gap = {cue:'room_gap',start_frame:384960,end_frame:389760,stereo:level,mono:level}
  const notes = (trial_send,db)=>sendNotes({trial_send,original_send_db:db,trial_send_db:db-3,send_check:{cues:[gap]}})
  const text = notes('room',-21)
  assert.match(text,/fading sung word outside the marked pause/)
  assert.match(text,/clearer with less Room/)
  assert.match(text,/Pause at 8\.02-8\.12 s/)
  assert.match(text,/Start listening at 5\.02 s/)
  assert.match(text,/original room return -42\.00 dBFS .*mix level change -0\.02 dB/)
  assert.doesNotMatch(text,/3\.60|reverb|No marked pause/i)
  assert.doesNotMatch(notes('echo',-30),/fading sung word|less Room/)
})

test('leveling comparisons keep both readings even at the edges of a print',()=>{
  const {levelingWindow} = require('./preview.cjs')
  const at = (i,n=960000)=>levelingWindow({peak:[i-3840,i-1920],recovery:[i,i+1920]},n)
  assert.deepEqual(at(3840),[0,576000])
  assert.deepEqual(at(480000),[192000,768000])
  assert.deepEqual(at(958080),[384000,960000])
  assert.deepEqual(at(48000,96000),[0,96000])
  assert.throws(()=>at(959000))
})

test('a dry control candidate never replaces or shifts the strongest measured EQ change',t=>{
  const {eqTrial,measureEqCues,eqNotes} = require('./preview.cjs')
  const stage = {role:'low_mid',effect:'ReaEQ',eq_band:{index:1,type:8,enabled:true},
    controls:[350,-1,1].map((value,i)=>({index:3+i,value}))}
  const plan = {...report.plan,phrases:[[0,48000]]}
  const select = (evidence={},p=plan)=>eqTrial({plan:p,foundation:{stages:[stage],evidence:{eq_gain_db:-1,...evidence}}})
  const next = [24000,48000]
  for (const candidate of [null,[1,24001],[0,23520],[-480,24000],[24000,48480]]) {
    assert.throws(()=>select({eq_control_candidate:candidate}),/dry EQ control/)
  }
  const dry = {eq_control_candidate:next}
  assert.throws(()=>select({...dry,eq_audition:{overlap:[0,24000],control:null}}),/dry EQ control/)
  assert.throws(()=>select(dry,{...plan,phrases:[[0,36000],[36000,48000]]}),/dry EQ control/)
  assert.throws(()=>select(dry,{...plan,instrumental:{frames:95999,rate:96000}}),/dry EQ control/)
  const print = blockPrinter(t,4800), off = print(Array(10).fill(.125))
  const on = print([...Array(5).fill(.25),...Array(5).fill(.125)])
  const run = (evidence,vocal=on)=>measureEqCues({vocal,backing:off},off,select(evidence),{plan,foundation:{evidence}})
  const original = run({})
  assert.deepEqual(original.measured_window,[0,24000])
  assert.equal(original.overlap,null)
  assert.equal(original.control,null)
  for (const c of [[0,24000],[0,48000],[23520,48000]])
    assert.deepEqual(run({eq_control_candidate:c}),original)
  assert.throws(()=>run(dry,off),/No active EQ comparison/)
  const paired = run(dry)
  assert.deepEqual(paired,{...original,control:next,control_change:{wet_change_db:0,peak_difference:0}})
  const marked = run({eq_audition:{overlap:[0,24000],control:next}})
  const {measured_window,...rest} = paired
  assert.deepEqual(marked,{...rest,overlap:measured_window})
  const text = eqNotes(paired,0)
  assert.match(text,/No sustained overlap cue.*does not establish masking/)
  assert.match(text,/dry backing.*\nExcerpt 0\.50 to 1\.00 s \| Project 0\.50 to 1\.00 s/)
  assert.doesNotMatch(text,/less crowded|less overlap|control\//)
})

test('measured EQ controls require one shared excerpt or two disjoint excerpts',()=>{
  const {fallbackEqWindows} = require('./trial.cjs')
  const {eqNotes} = require('./preview.cjs')
  const span = (a,z)=>[a*48000,z*48000]
  const winner = span(1,1.5), frames = 25*48000
  const route = c=>fallbackEqWindows(winner,c,frames)
  assert.deepEqual(route(span(11.5,12)),[span(0,12)])
  assert.equal(route(span(11.75,12.25)),null)
  assert.equal(route(span(12,12.5)),null)
  assert.deepEqual(route(span(17.75,18.25)),[span(0,12),span(12,24)])
  const control = span(19,19.5)
  const [first,second] = route(control)
  assert.deepEqual(second,span(13,25))
  const text = eqNotes({overlap:null,measured_window:winner,control,lift_vocal_db:null,
    control_monitor:{start_frame:second[0],end_frame_exclusive:second[1]}},first[0])
  assert.match(text,/independent\.\nExcerpt 6\.00 to 6\.50 s \| Project 19\.00 to 19\.50 s/)
  assert.match(text,/dry backing.*separately in control\/rating\.json/)
  assert.doesNotMatch(text,/less crowded|less overlap|take [ABC]\b/i)
})

test('EQ notes give both clocks for a measured change without claiming masking',()=>{
  const {eqNotes} = require('./preview.cjs')
  const check = {overlap:null,measured_window:[3364800,3388800],control:null,lift_vocal_db:null}
  const text = eqNotes(check,3088800)
  assert.match(text,/Excerpt 5\.75 to 6\.25 s \| Project 70\.10 to 70\.60 s/)
  assert.match(text,/No sustained overlap cue.*does not establish masking/)
  assert.match(text,/After rating every passage.*verified\.json/)
  assert.match(text,/before revealing the order/)
  assert.doesNotMatch(text,/control\/|less crowded|NaN|undefined|fader|bypass|\bdB\b/i)
})

test('EQ notes use the main excerpt clock for a control that fits inside it',()=>{
  const {eqNotes} = require('./preview.cjs')
  const check = {overlap:[16*48000,17*48000],control:[21*48000,22*48000],lift_vocal_db:0}
  const text = eqNotes(check,10*48000)
  assert(text.includes('Excerpt 6.00 to 7.00 s | Project 16.00 to 17.00 s'))
  assert(text.includes('Excerpt 11.00 to 12.00 s | Project 21.00 to 22.00 s'))
  assert.match(text,/Can you hear each word without losing vowel body\?/)
  assert.doesNotMatch(text,/control\/|No sustained overlap|raises|lift|fader|bypass|\bdB\b/i)
  assert.equal(text,eqNotes({...check,lift_vocal_db:null},10*48000))
})

test('a separate EQ control has its own excerpt origin and keeps its independent order',()=>{
  const {eqNotes} = require('./preview.cjs')
  const check = {overlap:[16*48000,17*48000],control:[50*48000,51*48000],lift_vocal_db:-1,
    control_monitor:{start_frame:40*48000,end_frame_exclusive:52*48000,residual_lu:0}}
  const before = structuredClone(check)
  const text = eqNotes(check,10.5*48000)
  assert(text.includes('Excerpt 5.50 to 6.50 s | Project 16.00 to 17.00 s'))
  assert(text.includes('control/Compare.lua. Its take order is independent.\n'+
    'Excerpt 10.00 to 11.00 s | Project 50.00 to 51.00 s'))
  assert(text.includes('Record that choice separately in control/rating.json'))
  assert.doesNotMatch(text,/take [ABC]\b|Space\.rpp|Trial\.rpp|Lift\.rpp/i)
  assert.deepEqual(check,before)
})

test('low-mid comparison keeps a confirmed bell, its bypass and only a safe fader alternative',()=>{
  const {eqTrial,checkEqTrial} = require('./preview.cjs')
  const band = {index:1,type:8,enabled:true}
  const eq = {role:'low_mid',effect:'ReaEQ',eq_band:band,
    controls:[350,-1,1].map((value,i)=>({index:3+i,value}))}
  const stages = [eq,{role:'leveling',effect:'ReaComp'}]
  const cue = {overlap:[0,24000],control:[24000,48000]}
  const select = (chain=stages,eq_audition=cue,db=-1,bed=report.plan.instrumental_db)=>eqTrial({...report,
    plan:{...report.plan,vocal_db:db,instrumental_db:bed},foundation:{stages:chain,evidence:{eq_gain_db:-1,eq_audition}}})
  const trial = select()
  const fallback = eqTrial({...report,foundation:{stages,evidence:{eq_gain_db:-1}}})
  assert.equal(fallback.overlap,null)
  assert.equal(fallback.control,null)
  assert.throws(()=>select(stages,null))
  assert.throws(()=>select(stages,{}))
  assert.equal(trial.lift,-.5)
  assert.equal(select(stages,{...cue,control:null},5.6).lift,null)
  assert.equal(select(stages,cue,4,-19.5).lift,4.5)
  assert.equal(select(stages,cue,4,-20).lift,null)
  assert.throws(()=>select(stages,{...cue,overlap:[0,23999]}))
  assert.throws(()=>select(stages,{...cue,control:[12000,48000]}))
  assert.throws(()=>select(stages,{...cue,control:[24000,48001]}))
  assert.throws(()=>select([...stages,eq]))
  assert.throws(()=>select([{...eq,eq_band:{...band,type:2}}]))
  assert.throws(()=>select([{...eq,controls:[{index:3,value:350}]}]))
  const initial = bypassFixture(stages,0)
  for (const snapshot of [initial.before,initial.after]) snapshot.native[0].eq_band = band
  const stage = initial.processing.stages[0]
  stage.eq_band = {planned:band,measured:band}
  stage.controls = eq.controls.map(({index,value})=>({index,planned:value,measured:value}))
  const check = ({before,after,processing})=>checkEqTrial(before,after,processing,trial)
  const result = check(initial)
  assert.equal(result.stages[0].status,'bypassed')
  assert.equal(result.stages[1].status,'confirmed')
  for (const change of [
    f=>{f.processing.stages[0].controls[2].measured=1.1},
    f=>{f.processing.stages[0].eq_band.measured={...band,enabled:false}},
    f=>{f.after.vocal.db+=.5},
    f=>{f.after.native[1].enabled=false}
  ]) {
    const bad=structuredClone(initial)
    change(bad)
    assert.throws(()=>check(bad))
  }
})

test('new capture IDs do not mask unexpected trial changes',()=>{
  const {checkTrial}=require('./trial.cjs')
  const {checkSectionTrial}=require('./preview.cjs')
  const first={id:'11111111-aaaa-aaaa-aaaa-111111111111',unix_s:123}
  const next={id:'22222222-aaaa-aaaa-aaaa-222222222222',unix_s:123}
  const vocal={db:0,static_fader:true,post_fx_volume:false,placement:{offset_s:0}}
  const original={capture:first,vocal,instrumental:{db:0,static_fader:true,post_fx_volume:false}}
  const trial={...original,capture:next,vocal:{...vocal,db:0.5}}
  const change=x=>checkTrial(original,x,0.5)
  change(trial)
  change({...trial,capture:{...next,unix_s:128}})
  checkSectionTrial(original,{...original,capture:next,vocal:{...vocal,static_fader:false,post_fx_volume:true}})
  for(const capture of [null,undefined,first,{...first,id:first.id.toUpperCase()},
    {...next,unix_s:0},{...next,unix_s:0.1},{...next,id:'bad'},{...next,extra:true}]) {
    assert.throws(()=>change({...trial,capture}))
  }
  const {capture,...legacy}=trial
  assert.throws(()=>change(legacy))
  assert.throws(()=>change({...trial,vocal:{...trial.vocal,placement:{offset_s:1}}}))
  assert.throws(()=>change({...trial,unexpected:true}))
  assert.deepEqual(original.capture,first)
  assert.deepEqual(trial.capture,next)
})
