// Windows-only, disposable REAPER profile. Generate both inputs locally.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { launch, run } = require('./preview.cjs')
assert.equal(process.argv.length,5,'Expected CLI, test profile and a fresh output directory')
const [cli,profile,job]=process.argv.slice(2).map(s=>path.resolve(s))
fs.mkdirSync(job)
const vocal=path.join(job,'lead.wav'), bed=path.join(job,'bed.wav')
for (const [name,signal] of [
  [vocal,'aevalsrc=0.06*sin(2*PI*350*t):s=44100:d=6'],
  [bed,'aevalsrc=0.1*sin(2*PI*380*t)|0.08*sin(2*PI*400*t):s=48000:d=7']
]) run('ffmpeg',['-v','error','-f','lavfi','-i',signal,name])
for (const fault of ['missing','order','occupied','reopened']) {
  const dir=path.join(job,fault)
  const report=JSON.parse(run(cli,['prepare','--space','--fixed-space','--bpm','130',
    '--vocal',vocal,'--inst',bed,'--out',dir,'--json']))
  assert.equal(report.foundation.stages[0].effect,'ReaEQ')
  assert.equal(report.space.returns[1].effect,'ReaDelay')
  const lua = String.raw`local r=reaper
local dir=select(2,r.get_action_context()):match("^(.*[/\\])")
local log=assert(io.open(dir.."readback.txt","w"))
local function note(msg) log:write(msg,"\n");log:flush() end
local function check()
  local src=dir.."Open Space.lua"
  local fault="${fault}"
  local message=""
  local function warn(msg) message=msg end
  local proxy=setmetatable({get_action_context=function() return false,src end,ShowMessageBox=warn,MB=warn},{__index=r})
  if fault=="missing" then
    proxy.TrackFX_AddByName=function(t,name,...)
      if name:find("ReaDelay") then return -1 end
      return r.TrackFX_AddByName(t,name,...)
    end
  elseif fault=="order" then
    proxy.TrackFX_GetParamName=function(t,k,i,...)
      if k==0 and i==3 then return true,"Ratio" end
      return r.TrackFX_GetParamName(t,k,i,...)
    end
  elseif fault=="occupied" then
    r.InsertTrackAtIndex(0,false)
  elseif fault~="reopened" then error("unexpected fault") end
  assert(loadfile(src,"t",setmetatable({reaper=proxy},{__index=_G})))()
  if fault=="reopened" then
    assert(message=="" and r.file_exists(dir.."Space.rpp"))
    r.Main_OnCommand(40023,0)
    r.Main_openProject("noprompt:"..dir.."Space.rpp")
    src=dir.."Snapshot.lua"
    local function capture()
      assert(loadfile(src,"t",setmetatable({reaper=proxy},{__index=_G})))()
    end
    capture()
    proxy.TrackFX_GetParamName=function(t,k,i,...)
      if t==r.GetTrack(0,0) and k==0 and i==3 then return true,"Changed label" end
      return r.TrackFX_GetParamName(t,k,i,...)
    end
    capture()
    return
  end
  note(message)
  assert(not r.file_exists(dir.."Space.rpp"))
  if fault=="occupied" then
    assert(message:find("fresh empty project") and r.CountTracks(0)==1)
    assert(r.GetMediaTrackInfo_Value(r.GetTrack(0,0),"B_MUTE")==0)
    return
  end
  assert(r.CountTracks(0)>=2)
  assert(message:find(fault=="missing" and "Missing VST" or "Unknown control"))
  local count=0
  for n=0,r.CountTracks(0)-1 do
    local t=r.GetTrack(0,n)
    assert(r.GetMediaTrackInfo_Value(t,"B_MUTE")==1,"unmuted")
    for k=0,r.TrackFX_GetCount(t)-1 do
      if r.TrackFX_GetEnabled(t,k) then count=count+1 end
    end
  end
  note("Active FX remaining "..count)
  assert(count==0,"partial chain still enabled")
  src=dir.."Snapshot.lua"
  local function capture()
    assert(loadfile(src,"t",setmetatable({reaper=proxy},{__index=_G})))()
  end
  capture()
  -- An old error message is insufficient proof of current bypass.
  r.TrackFX_SetEnabled(r.GetTrack(0,0),0,true)
  capture()
end
local ok,err=pcall(check)
note(ok and "PASS" or tostring(err))
log:close()
if r.IsProjectDirty(0)~=0 then r.Main_SaveProjectEx(0,dir.."discard.rpp",8) end
r.defer(function() r.Main_OnCommand(40004,0) end)
`
  fs.writeFileSync(path.join(dir,'inspect.lua'),lua,{flag:'wx'})
  launch(dir,profile,'inspect')
  const result=fs.readFileSync(path.join(dir,'readback.txt'),'utf8').trim()
  console.log(fault,result)
  assert(result.endsWith('PASS'))
  if (fault !== 'occupied') {
    for (const i of [1,2]) {
      const args=['retained','--bundle',dir,'--snapshot',path.join(dir,'snapshot-'+i+'.json')]
      const state=JSON.parse(run(cli,args))
      if (fault==='reopened') {
        const eq=state.fx.stages[0]
        assert.equal(eq.effect,'ReaEQ')
        assert.equal(eq.status,i===1?'confirmed':'unavailable')
        if (i===2) assert(eq.controls.every(c=>c.measured===null))
        continue
      }
      assert.equal(state.status,'import_stopped')
      assert.equal(state.reason,fault==='missing'?'missing_fx':'unsupported_control')
      assert.equal(state.muted_and_bypassed,i===1)
      assert.equal(state.fx,'unavailable')
      assert.match(run(cli,[...args,'--text']),i===1?/Tracks muted and FX bypassed/:/Do not play/)
    }
  }
}
