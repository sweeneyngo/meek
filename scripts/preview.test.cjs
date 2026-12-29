const test = require('node:test')
const assert = require('node:assert/strict')
const { checkEdits, expectations, renderCopy } = require('./preview.cjs')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const markPrint = require('./print.cjs')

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
    vocal_pre_fx:'matched', instrumental_pre_fx:'matched', vocal_return_fx:'matched', instrumental_fx:'matched',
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
    { vocal_db:2, instrumental_db:-4 }
  ]) assert.throws(() => trialLevel({...plan,...values},'0.5'),/trial/)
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
