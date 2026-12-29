const test = require('node:test')
const assert = require('node:assert/strict')
const { expectations, renderCopy } = require('./preview.cjs')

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
