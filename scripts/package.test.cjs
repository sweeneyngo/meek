const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { leaks, notices, shipped, start } = require('./package.cjs')

test('a program that names a local folder or user is caught', () => {
  const home = 'C:\\Users\\someone'
  assert.deepEqual(leaks(Buffer.from('clean program'), [home, 'someone']), [])
  assert.deepEqual(leaks(Buffer.from('x c:/users/SOMEONE/lib.rs'), [home]), [home])
  assert.deepEqual(leaks(Buffer.from(home, 'utf16le'), ['someone']), ['someone'])
  assert.deepEqual(leaks(Buffer.concat([Buffer.from([1]), Buffer.from(home, 'utf16le')]), ['someone']), ['someone'])
})

test('only code inside the program needs a notice', () => {
  const dep = (pkg, kind) => ({ pkg, dep_kinds: [{ kind }] })
  const meta = {
    packages: [['meek', null], ['used', 'r'], ['deeper', 'r'], ['tests', 'r'], ['builds', 'r']].map(([name, source]) => ({ id: name, name, source, version: '1.0.0' })),
    resolve: { nodes: [
      { id: 'meek', deps: [dep('used', null), dep('tests', 'dev'), dep('builds', 'build')] },
      { id: 'used', deps: [dep('deeper', null), dep('meek', null)] },
      ...['deeper', 'tests', 'builds'].map(id => ({ id, deps: [] })),
    ] },
  }
  assert.deepEqual(shipped(meta).map(p => p.name), ['deeper', 'used'])
})

test('shared licence text appears once and a missing one stops the build', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-package-'))
  t.after(() => fs.rmSync(root, { recursive: true }))
  const crate = (name, text) => {
    fs.mkdirSync(path.join(root, name))
    if (text) fs.writeFileSync(path.join(root, name, 'LICENSE-MIT'), text)
    return { name, version: '1.0.0', license: 'MIT', manifest_path: path.join(root, name, 'Cargo.toml') }
  }
  const text = notices([crate('one', 'same words\r\n'), crate('two', 'same words\n')])
  assert.equal(text.split('same words').length, 2)
  assert.match(text, /one 1\.0\.0 \(MIT\)\ntwo 1\.0\.0 \(MIT\)/)
  assert.throws(() => notices([crate('three')]), /three 1\.0\.0 has no licence file/)
})

test('the start page names the version and FFmpeg', () => {
  assert.match(start('9.8.7'), /Meek 9\.8\.7[\s\S]*winget install Gyan\.FFmpeg[\s\S]*\.\\meek\.exe diagnose --mix/)
})
