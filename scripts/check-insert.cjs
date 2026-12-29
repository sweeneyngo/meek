// Shared generated 8 s mono fixture and 5 s tail. One verified vocal insert only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { preview, launch, renderCopy } = require('./preview.cjs')

module.exports = function checkInsert({meek,profile,file,args,report,role,source,effect='ReaComp'}) {
  assert(['ReaEQ','ReaComp'].includes(effect))
  const read = name => fs.readFileSync(file(name),'utf8')
  const write = (name,s) => fs.writeFileSync(file(name),s,{flag:'wx'})
  const controls = report.foundation.stages[0].controls
  preview(['--meek',meek,'--profile',profile,...args,'--out',file('on')])
  const verified = JSON.parse(read('on/verified.json'))
  assert(verified.passed && verified.frames===13*48000)
  assert.deepEqual(verified.processing.stages.map(s=>[s.effect,s.role,s.status]),
    [[effect,role,'confirmed']])
  for (const {label,value} of controls) {
    assert.equal(verified.processing.stages[0].controls.find(c=>c.label===label).planned,value)
  }
  assert.deepEqual(JSON.parse(read('on/session/plan.json')).rides,report.plan.rides)

  // Check a real bypass on a copy after all normal enabled checks and the snapshot.
  const off = file('off')
  fs.mkdirSync(off)
  for (const name of ['vocal.wav','instrumental.wav','Open Foundation.lua','Snapshot.lua']) {
    fs.copyFileSync(file('on/session/'+name),path.join(off,name),fs.constants.COPYFILE_EXCL)
  }
  const hook = '\nend\n\nlocal ok,err'
  const bypass = [
    '  assert(r.TrackFX_GetCount(vocal)==1 and r.TrackFX_GetEnabled(vocal,0))',
    '  r.TrackFX_SetEnabled(vocal,0,false)',
    '  assert(not r.TrackFX_GetEnabled(vocal,0))',
    '  r.Main_SaveProjectEx(0,dir.."Bypass.rpp",8)',
    '  assert(r.file_exists(dir.."Bypass.rpp"))',
    '  r.Main_openProject("noprompt:"..dir.."Bypass.rpp")',
    '  local reopened=r.GetTrack(0,0)',
    '  assert(r.TrackFX_GetCount(reopened)==1 and not r.TrackFX_GetEnabled(reopened,0))',
    '  assert(select(2,r.TrackFX_GetFXName(reopened,0,""))=="VST: ' + effect + ' (Cockos)")'
  ].join('\n')
  const inspect = read('on/session/inspect.lua').replace(/\r\n/g,'\n')
  assert(inspect.includes(hook))
  write('off/inspect.lua',inspect.replace(hook,'\n'+bypass+hook))
  launch(off,profile,'inspect')
  const copy = renderCopy(read('off/Bypass.rpp'),'vocal',off,
    {frames:verified.frames,tracks:2},read('off/host.txt'))
  assert(copy.includes('RENDER_PATTERN "vocal"'))
  write('off/vocal.rpp',copy.replace('RENDER_PATTERN "vocal"','RENDER_PATTERN "result"'))
  launch(off,profile,'vocal')

  function samples(name,n) {
    const b = execFileSync('ffmpeg',['-nostdin','-v','error','-i',file(name),'-f','f32le','-'],
      {maxBuffer:8*1024*1024,windowsHide:true,timeout:30000})
    assert.equal(b.length,n*4)
    return new Float32Array(b.buffer,b.byteOffset,n)
  }
  const input = samples(source,8*48000)
  const on = samples('on/vocal.wav',2*verified.frames)
  const bypassed = samples('off/result.wav',on.length)
  const fader = 10**(report.plan.vocal_db/20)
  return {verified,input,on,bypassed,fader,samples}
}
