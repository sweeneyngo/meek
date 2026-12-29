// Windows-only, disposable REAPER profile. Generate both inputs locally.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { launch, run } = require('./preview.cjs')
assert.equal(process.argv.length,5,'Expected CLI, test profile and a fresh output directory')
const [cli,profile,job]=process.argv.slice(2).map(s=>path.resolve(s))
const band={index:1,type:8,enabled:true}
const reopened=[
  ['confirmed',band],
  ['unavailable',null], // Unexpected control label
  ['adjusted',{...band,enabled:false}],
  ['adjusted',{...band,type:0}],
  ['unavailable',null], // Missing band readback
  ['bypassed',band],
  ['adjusted',band], // Width only
  ['unavailable',null], // Extra active high-pass
  ['unavailable',null], // Automated EQ
  ['bypassed',band] // Whole track FX disabled
]
fs.mkdirSync(job)
const vocal=path.join(job,'lead.wav'), bed=path.join(job,'bed.wav')
for (const [name,signal] of [
  [vocal,'aevalsrc=0.06*sin(2*PI*350*t):s=44100:d=6'],
  [bed,'aevalsrc=0.1*sin(2*PI*380*t)|0.08*sin(2*PI*400*t):s=48000:d=7']
]) run('ffmpeg',['-v','error','-f','lavfi','-i',signal,name])
for (const fault of ['missing','order','shape','mapping','stale','occupied','reopened']) {
  const dir=path.join(job,fault)
  const report=JSON.parse(run(cli,['prepare','--space','--fixed-space','--bpm','130',
    '--vocal',vocal,'--inst',bed,'--out',dir,'--json']))
  assert.equal(report.foundation.stages[0].effect,'ReaEQ')
  assert.deepEqual(report.foundation.stages[0].eq_band,band)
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
  local width_reads=0
  if fault=="reopened" or fault=="stale" then
    -- At the target, return one conflicting display or keep disagreeing.
    proxy.TrackFX_GetFormattedParamValue=function(t,k,i,...)
      local ok,value=r.TrackFX_GetFormattedParamValue(t,k,i,...)
      if k==0 and i==5 and tonumber(value)==1 then
        width_reads=width_reads+1
        if width_reads==3 or fault=="stale" then return true,"2.00" end
      end
      return ok,value
    end
  end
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
  elseif fault=="shape" then
    proxy.TrackFX_GetNamedConfigParm=function(t,k,key,...)
      if key=="BANDTYPE1" then return true,"0" end
      return r.TrackFX_GetNamedConfigParm(t,k,key,...)
    end
  elseif fault=="mapping" then
    proxy.TrackFX_GetEQParam=function(t,k,i)
      local ok,filter,ordinal,param,v=r.TrackFX_GetEQParam(t,k,i)
      return ok,filter,ordinal,param+1,v
    end
  elseif fault=="occupied" then
    r.InsertTrackAtIndex(0,false)
  elseif fault~="reopened" and fault~="stale" then error("unexpected fault") end
  assert(loadfile(src,"t",setmetatable({reaper=proxy},{__index=_G})))()
  if fault=="reopened" then
    assert(message=="",message)
    assert(width_reads>=5 and r.file_exists(dir.."Space.rpp"))
    proxy.TrackFX_GetFormattedParamValue=nil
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
    proxy.TrackFX_GetParamName=nil
    local vocal=r.GetTrack(0,0)
    local function enable_band(value)
      -- This setter can return false even after applying an edit. Check the getter.
      r.TrackFX_SetNamedConfigParm(vocal,0,"BANDENABLED1",value)
      local ok,state=r.TrackFX_GetNamedConfigParm(vocal,0,"BANDENABLED1")
      assert(ok and state==value)
    end
    enable_band("0")
    capture()
    enable_band("1")
    -- Vary only the reported shape so a renamed control cannot mask the type check.
    local readable=true
    proxy.TrackFX_GetNamedConfigParm=function(t,k,key,...)
      if t==vocal and k==0 and key=="BANDTYPE1" then return readable,"0" end
      return r.TrackFX_GetNamedConfigParm(t,k,key,...)
    end
    capture()
    readable=false
    capture()
    proxy.TrackFX_GetNamedConfigParm=nil
    r.TrackFX_SetEnabled(vocal,0,false)
    capture()
    r.TrackFX_SetEnabled(vocal,0,true)
    local original=r.TrackFX_GetParamNormalized(vocal,0,5)
    assert(r.TrackFX_SetParamNormalized(vocal,0,5,0.375))
    assert(tonumber(select(2,r.TrackFX_GetFormattedParamValue(vocal,0,5,"")))==1.5)
    capture()
    assert(r.TrackFX_SetParamNormalized(vocal,0,5,original))
    r.TrackFX_SetNamedConfigParm(vocal,0,"BANDENABLED4","1")
    assert(select(2,r.TrackFX_GetNamedConfigParm(vocal,0,"BANDENABLED4"))=="1")
    capture()
    r.Main_openProject("noprompt:"..dir.."Space.rpp")
    vocal=r.GetTrack(0,0)
    assert(r.GetFXEnvelope(vocal,0,4,true))
    capture()
    r.Main_openProject("noprompt:"..dir.."Space.rpp")
    vocal=r.GetTrack(0,0)
    assert(r.SetMediaTrackInfo_Value(vocal,"I_FXEN",0))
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
  assert(message:find(fault=="missing" and "Missing VST" or fault=="stale" and "Cannot confirm" or "Unknown control"))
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
    const count=fault==='reopened'?reopened.length:2
    for (let i=1;i<=count;i++) {
      const file=path.join(dir,'snapshot-'+i+'.json')
      const args=['retained','--bundle',dir,'--snapshot',file]
      const state=JSON.parse(run(cli,args))
      if (fault==='reopened') {
        const eq=state.fx.stages[0]
        const [status,measured]=reopened[i-1]
        const raw=JSON.parse(fs.readFileSync(file,'utf8')).native.find(f=>f.track==='Vocal' && f.slot===0)
        assert.deepEqual(raw.eq_band??null,measured)
        assert.equal(raw.enabled,status!=='bypassed')
        assert.equal(eq.effect,'ReaEQ')
        assert.equal(eq.status,status)
        assert.deepEqual(eq.eq_band,{planned:band,measured})
        if (i===2) assert(eq.controls.every(c=>c.measured===null))
        else if (i===7) assert.equal(eq.controls.find(c=>c.index===5).measured,1.5)
        else assert(eq.controls.every(c=>c.measured===c.planned))
        continue
      }
      assert.equal(state.status,'import_stopped')
      assert.equal(state.reason,fault==='missing'?'missing_fx':fault==='stale'?'setup_failed':'unsupported_control')
      assert.equal(state.muted_and_bypassed,i===1)
      assert.equal(state.fx,'unavailable')
      assert.match(run(cli,[...args,'--text']),i===1?/Tracks muted and FX bypassed/:/Do not play/)
    }
  }
}
