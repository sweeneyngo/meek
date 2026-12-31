#!/usr/bin/env node
// node scripts/package.cjs <new output folder>. Builds the Windows download: meek.exe, a start page and the licences of the code inside it.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

const repo = path.resolve(__dirname, '..')
const run = (program, args, env = {}) =>
  execFileSync(program, args, { cwd: repo, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] })

// Every crate compiled into meek for this target. Build and test tools are left out.
const shipped = meta => {
  const nodes = new Map(meta.resolve.nodes.map(n => [n.id, n]))
  const packages = new Map(meta.packages.map(p => [p.id, p]))
  const seen = new Set()
  const visit = id => {
    if (seen.has(id)) return
    seen.add(id)
    for (const d of nodes.get(id).deps) if (d.dep_kinds.some(k => k.kind === null)) visit(d.pkg)
  }
  visit(meta.packages.find(p => p.name === 'meek').id)
  return [...seen].map(id => packages.get(id)).filter(p => p.source).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

const notices = packages => {
  const texts = new Map()
  for (const p of packages) {
    const folder = path.dirname(p.manifest_path)
    const files = fs.readdirSync(folder).filter(f => /^(licen[cs]e|copying|notice|unlicense)/i.test(f) && fs.statSync(path.join(folder, f)).isFile())
    if (!files.length) throw Error(`${p.name} ${p.version} has no licence file`)
    for (const f of files) {
      const text = fs.readFileSync(path.join(folder, f), 'utf8').replace(/\r\n/g, '\n').trim()
      texts.set(text, [...(texts.get(text) ?? []), `${p.name} ${p.version} (${p.license})`])
    }
  }
  return [...texts].map(([text, names]) => `${[...new Set(names)].join('\n')}\n\n${text}\n`).join(`\n${'='.repeat(72)}\n\n`)
}

// Built programs remember the folders they came from. None of them may name this computer or its user.
const leaks = (bytes, words) => {
  const plain = [bytes.toString('latin1'), bytes.toString('utf16le'), bytes.subarray(1).toString('utf16le')].map(s => s.toLowerCase())
  return words.filter(w => w && [w, w.replaceAll('\\', '/')].some(x => plain.some(s => s.includes(x.toLowerCase()))))
}

const start = version => `Meek AA ${version} for Windows

1. Install FFmpeg. In a terminal, run:  winget install Gyan.FFmpeg
   Close the terminal and open a new one afterwards.
2. Keep this folder somewhere permanent and open a terminal in it.
3. Run:  .\\meek.exe prepare --vocal "dry vocal.wav" --inst "instrumental.flac" --out cover
4. In a blank REAPER project, open Actions > Show action list > New action > Load ReaScript,
   and choose the file that meek names under "Open it".

Both files must start at the same moment. Your recordings are never changed.
Windows may warn that the publisher is unknown, because this program is not signed.
Compare its SHA-256 with the one on the release page before you run it.

Guide: https://github.com/sweeneyngo/meek/blob/master/docs/guides/prepare.md
Licences of the code inside meek.exe are in THIRD-PARTY.txt and RUST-LIBRARY.html.
`

function main(out) {
  if (!out) throw Error('usage: node scripts/package.cjs <new output folder>')
  if (process.platform !== 'win32') throw Error('Build the Windows download on Windows')
  if (fs.existsSync(out)) throw Error(`${out} already exists`)
  const meta = JSON.parse(run('cargo', ['metadata', '--locked', '--format-version', '1', '--filter-platform', 'x86_64-pc-windows-gnu']))
  const { version } = meta.packages.find(p => p.name === 'meek')
  const home = process.env.CARGO_HOME ?? path.join(os.homedir(), '.cargo')
  const sysroot = run('rustc', ['--print', 'sysroot']).trim()
  const rust = path.join(sysroot, 'share', 'doc', 'rust', 'COPYRIGHT-library.html')
  if (!fs.existsSync(rust)) throw Error('This Rust toolchain has no COPYRIGHT-library.html')
  const licences = notices(shipped(meta))
  const target = path.join(meta.target_directory, 'package')
  const remap = [[repo, 'meek'], [home, 'cargo'], [sysroot, 'rust'], [target, 'target'], [os.homedir(), 'home']]
  const flags = [...remap.map(([from, to]) => `--remap-path-prefix=${from}=${to}`), '-Cstrip=symbols', '-Ctarget-feature=+crt-static']
  run('cargo', ['build', '--release', '--locked', '--quiet', '-p', 'meek', '--target-dir', target], { CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') })
  const exe = fs.readFileSync(path.join(target, 'release', 'meek.exe'))
  const found = leaks(exe, [...remap.map(r => r[0]), os.userInfo().username])
  if (found.length) throw Error(`meek.exe still names ${found.length} local folder or user. Nothing was packaged.`)

  const name = `meek-${version}-windows-x64`
  const folder = path.join(out, name)
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'meek.exe'), exe)
  fs.writeFileSync(path.join(folder, 'START-HERE.txt'), start(version).replaceAll('\n', '\r\n'))
  fs.writeFileSync(path.join(folder, 'THIRD-PARTY.txt'), licences)
  fs.copyFileSync(rust, path.join(folder, 'RUST-LIBRARY.html'))
  const zip = path.join(out, `${name}.zip`)
  // Windows ships bsdtar, which writes zip files.
  run(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', path.resolve(zip), '-C', path.resolve(out), name])
  const sum = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex')
  fs.writeFileSync(`${zip}.sha256`, `${sum}  ${path.basename(zip)}\n`)
  console.log(`${zip}\n${(fs.statSync(zip).size / 1e6).toFixed(1)} MB\nSHA-256 ${sum}`)
}

module.exports = { leaks, notices, shipped, start }
if (require.main === module) {
  try {
    main(process.argv[2])
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
