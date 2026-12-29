// Optional Windows companion to meek prepare. Run only against a trusted local build.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { parseArgs } = require('node:util')
const markPrint = require('./print.cjs')

const parts = ['mix', 'vocal', 'backing']
const write = (file, text) => fs.writeFileSync(file, text, { flag: 'wx' })
const read = file => fs.readFileSync(file, 'utf8')

function run(tool, args) {
  const result = spawnSync(tool, args, { windowsHide: true, encoding: 'utf8',
    timeout: 135000, maxBuffer: 16 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(result.stderr || result.stdout || 'Command failed')
  return result.stdout
}

function lua(x) {
  if (Array.isArray(x)) return '{' + x.map(lua).join(',') + '}'
  if (Number.isFinite(x)) return String(x)
  assert(typeof x === 'string' && /^[a-zA-Z0-9 .():_-]+$/.test(x), 'Unsupported control or media name')
  return JSON.stringify(x)
}

function expectations(report, manifest) {
  assert(report.ok && report.run === manifest.run && manifest.schema === 1)
  const plan = report.plan
  assert(plan.schema === 1 && plan.clock === 48000)
  const entry = report.space?.entry ? 'Space' : report.foundation?.entry ? 'Foundation' : 'Meek'
  const returns = report.space?.returns || []
  const stages = report.foundation?.stages || []
  const fx = stage => [stage.effect, stage.controls.map(c => [c.index, c.label, c.value])]
  const chains = [stages.map(fx), [], ...returns.map(s => [fx(s)])]
  const rides = plan.rides.flatMap(r => [[r.start, 0], [r.start+960, r.gain_db],
    [r.end-960, r.gain_db], [r.end, 0]])
  if (rides.length) rides.unshift([0, 0])
  const lengths = [plan.vocal, plan.instrumental].map(s => s.frames / s.rate)
  const expected = { run_id: report.run, entry, chains, lengths, rides, sends: returns.map(s => s.send_db),
    gain: [plan.vocal_db, plan.instrumental_db], media: [manifest.vocal.file, manifest.instrumental.file] }
  const header = Object.entries(expected).map(([k,v]) => 'local '+k+'='+lua(v)+'\n').join('')
  const frames = Math.ceil(Math.max(...lengths)*48000) + 5*48000
  return { entry, header, frames, tracks: chains.length }
}

function renderCopy(template, part, dest, spec, receipt) {
  assert.equal(receipt, '7.76/x64 OK', 'Host readback failed. See session/host.txt')
  assert(parts.includes(part) && !/["$\r\n]/.test(dest))
  let project = template.replace(/\r\n/g, '\n')
  assert(project.startsWith('<REAPER_PROJECT 0.1 "7.76/win64"'))
  for (const [from, to] of [
    ['RENDER_FILE ""', 'RENDER_FILE "' + dest + '"'],
    ['RENDER_PATTERN ""', 'RENDER_PATTERN "' + part + '"'],
    ['RENDER_FMT 0 2 0', 'RENDER_FMT 48000 2 0'],
    ['<RENDER_CFG\n    ZXZhdxgAAQ==', '<RENDER_CFG\n    ZXZhdyAAAQ=='],
    ['RENDER_RANGE 1 0 0 0 1000', 'RENDER_RANGE 0 0 ' + spec.frames/48000 + ' 0 1000']
  ]) {
    assert.equal(project.split(from).length, 2, 'Unsupported render settings')
    project = project.replace(from, () => to)
  }
  let count = 0
  project = project.replace(/^    MUTESOLO 0 0 0$/gm, line => {
    const bed = ++count === 2
    return (part === 'vocal' && bed || part === 'backing' && !bed) ? '    MUTESOLO 1 0 0' : line
  })
  assert.equal(count, spec.tracks)
  return project
}

function launch(dir, profile, part) {
  return run(path.join(process.env.ProgramFiles,'PowerShell/7/pwsh.exe'),
    ['-NoProfile','-NonInteractive','-File',path.join(__dirname,'preview.ps1'),
     '-Directory',dir,'-Profile',profile,'-Part',part])
}

function preview(args) {
  const options = {}
  for (const key of ['vocal','inst','out','profile','meek','bpm']) options[key] = { type: 'string' }
  for (const key of ['neutral','space','foundation','responsive']) options[key] = { type: 'boolean' }
  const { values: v } = parseArgs({ args, options })
  for (const key of ['vocal','inst','out','profile','meek']) assert(v[key], 'Missing --'+key)
  assert.equal(process.platform, 'win32', 'Requires Windows REAPER 7.76 x64')
  const profile = fs.realpathSync(v.profile)
  assert(/\\(aa-)?reaper-test\\reaper\.ini$/i.test(profile), 'Use a dedicated test profile')
  const meek = fs.realpathSync(v.meek)
  const dest = path.resolve(v.out)
  assert(!/["$\r\n]/.test(dest), 'Unsupported render directory')
  fs.mkdirSync(dest)
  const dir = path.join(dest,'session')
  const flags = ['neutral','space','foundation','responsive'].filter(k => v[k]).map(k => '--'+k)
  if (v.bpm) flags.push('--bpm',v.bpm)
  const report = JSON.parse(run(meek, ['prepare','--vocal',path.resolve(v.vocal),'--inst',
    path.resolve(v.inst),'--out',dir,'--json',...flags]))
  const spec = expectations(report, JSON.parse(read(path.join(dir,'manifest.json'))))
  const host = part => launch(dir, profile, part)
  write(path.join(dir,'inspect.lua'), spec.header + read(path.join(__dirname,'preview.lua')))
  host('inspect')
  const receipt = read(path.join(dir,'host.txt'))
  assert.equal(receipt,'7.76/x64 OK','Host readback failed. See session/host.txt')
  const state = JSON.parse(run(meek,['retained','--bundle',dir,'--snapshot',path.join(dir,'snapshot-1.json')]))
  assert(state.run===report.run && state.vocal==='kept' && state.instrumental==='kept' &&
    state.rides.every(r=>r.status==='kept'), 'Gain readback mismatch')
  if (spec.entry==='Meek') assert.equal(state.fx,'unplanned')
  else assert(state.fx.variant===spec.entry && state.fx.stages.length>0 &&
    state.fx.stages.every(s=>s.status==='confirmed'), 'Native processing unavailable or changed')
  const template = read(path.join(dir,spec.entry+'.rpp'))
  const wav = part => path.join(dest,part+'.wav')
  for (const part of parts) {
    write(path.join(dir,part+'.rpp'), renderCopy(template,part,dest,spec,receipt))
    assert(!fs.existsSync(wav(part)))
    host(part)
    assert(fs.existsSync(wav(part)), 'Missing '+part+' print')
    markPrint(wav(part))
  }
  const check = JSON.parse(run(meek, ['verify-render', ...parts.flatMap(p => ['--'+p,wav(p)])]))
  assert(check.passed && check.frames === spec.frames, 'Unexpected render bounds')
  const tail = spawnSync('ffmpeg',['-nostdin','-v','error','-i',wav('vocal'),'-af',
    'atrim=start_sample='+(spec.frames-48000),'-f','f32le','-'],{windowsHide:true,timeout:60000})
  assert(tail.status === 0 && tail.stdout.length === 48000*8)
  let peak = 0
  for (let i=0; i<tail.stdout.length; i+=4) peak = Math.max(peak,Math.abs(tail.stdout.readFloatLE(i)))
  assert(peak <= 1e-5, 'Vocal decay still active')
  const evidence = { ...check, host:'7.76/x64', project:spec.entry, processing:state.fx, extra_seconds:5, final_second_peak:peak }
  write(path.join(dest,'verified.json'), JSON.stringify(evidence,null,2)+'\n')
  console.log(JSON.stringify(evidence))
}

module.exports = { expectations, renderCopy, launch, preview, run }
if (require.main === module) {
  try { preview(process.argv.slice(2)) }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
