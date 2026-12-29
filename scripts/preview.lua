-- The trusted local CLI generated the importer and numeric expectations for this job.
local r = reaper
local dir = select(2,r.get_action_context()):match("^(.*[/\\])")
local function near(x,y,tolerance)
  assert(math.abs(x-y) <= (tolerance or 0.000001),"Unexpected host value")
end

local function check_fx(t,chain)
  assert(r.TrackFX_GetCount(t)==#chain)
  for n,spec in ipairs(chain) do
    local k=n-1
    local fx,controls=table.unpack(spec)
    assert(r.TrackFX_GetEnabled(t,k) and not r.TrackFX_GetOffline(t,k))
    assert(select(2,r.TrackFX_GetFXName(t,k,""))=="VST: "..fx.." (Cockos)")
    for _,c in ipairs(controls) do
      local i,label,target=table.unpack(c)
      assert(select(2,r.TrackFX_GetParamName(t,k,i,""))==label)
      local value=select(2,r.TrackFX_GetFormattedParamValue(t,k,i,""))
      local tol=(label:match("Hipass$") or label:match("Lowpass$")) and 1 or 0.001
      near(assert(tonumber(value)),target,tol)
    end
    if fx=="ReaDelay" or fx=="ReaVerbate" then
      assert(select(2,r.TrackFX_GetFormattedParamValue(t,k,1,""))=="-inf")
    end
  end
end

local function check()
  assert(r.GetAppVersion()=="7.76/x64")
  assert(r.CountTracks(0)==0 and r.IsProjectDirty(0)==0)
  local script=dir.."Open "..entry..".lua"
  local proxy=setmetatable({
    get_action_context=function() return false,script end,
    ShowMessageBox=function(msg) error(msg) end
  },{__index=r})
  if not trial_db then
    assert(loadfile(script,"t",setmetatable({reaper=proxy},{__index=_G})))()
    r.Main_OnCommand(40023,0)
  end
  local project=dir..entry..".rpp"
  assert(r.file_exists(project))
  r.Main_openProject("noprompt:"..project)
  if trial_db then
    local target=dir.."Trial.rpp"
    assert(not r.file_exists(target))
    local v=r.GetTrack(0,0)
    near(r.GetMediaTrackInfo_Value(v,"D_VOL"),10^(gain[1]/20))
    assert(r.SetMediaTrackInfo_Value(v,"D_VOL",10^(trial_db/20)))
    r.Main_SaveProjectEx(0,target,8)
    assert(r.file_exists(target))
    r.Main_openProject("noprompt:"..target)
    gain[1]=trial_db
  end
  assert(r.CountTracks(0)==2+#sends)
  assert(r.GetSetProjectInfo(0,"PROJECT_SRATE",0,false)==48000)
  assert(r.GetSetProjectInfo(0,"PROJECT_SRATE_USE",0,false)==1)
  local roles={"Vocal","Instrumental","Vocal Room","Vocal Echo"}
  local master=r.GetMasterTrack(0)
  check_fx(master,{})
  near(r.GetMediaTrackInfo_Value(master,"D_VOL"),1)
  near(r.GetMediaTrackInfo_Value(master,"D_PAN"),0)
  local vocal=r.GetTrack(0,0)
  for j=1,2+#sends do
    local t=r.GetTrack(0,j-1)
    assert(select(2,r.GetSetMediaTrackInfo_String(t,"P_EXT:meek","",false))==run_id.."/"..roles[j])
    near(r.GetMediaTrackInfo_Value(t,"D_VOL"),10^((gain[j] or 0)/20))
    for key,v in pairs({D_PAN=0,B_MUTE=0,I_SOLO=0,B_MAINSEND=1,I_FXEN=1}) do
      near(r.GetMediaTrackInfo_Value(t,key),v)
    end
    assert(r.GetTrackNumSends(t,0)==(j==1 and #sends or 0))
    assert(r.GetTrackNumSends(t,-1)==(j>2 and 1 or 0))
    check_fx(t,chains[j])
    if j<=2 then
      assert(r.CountTrackMediaItems(t)==1)
      local item=r.GetTrackMediaItem(t,0)
      near(r.GetMediaItemInfo_Value(item,"D_POSITION"),0)
      near(r.GetMediaItemInfo_Value(item,"D_LENGTH"),lengths[j],1/48000)
      assert(r.CountTakes(item)==1)
      for key,want in pairs({D_FADEINLEN=0,D_FADEOUTLEN=0,D_VOL=1,B_MUTE=0,B_LOOPSRC=0}) do
        near(r.GetMediaItemInfo_Value(item,key),want)
      end
      local take=r.GetActiveTake(item)
      near(r.GetMediaItemTakeInfo_Value(take,"D_VOL"),1)
      near(r.GetMediaItemTakeInfo_Value(take,"D_PLAYRATE"),1)
      near(r.GetMediaItemTakeInfo_Value(take,"D_STARTOFFS"),0)
      local source=r.GetMediaItemTake_Source(take)
      local function local_path(p) return p:lower():gsub("\\","/") end
      assert(local_path(r.GetMediaSourceFileName(source,""))==local_path(dir..media[j]))
    else
      assert(r.CountTrackMediaItems(t)==0)
      local function send(key) return r.GetTrackSendInfo_Value(vocal,0,j-3,key) end
      assert(send("P_DESTTRACK")==t)
      near(send("I_MIDIFLAGS"),31)
      near(send("D_VOL"),10^(sends[j-2]/20))
      for _,key in ipairs({"I_SENDMODE","B_MUTE","D_PAN","B_PHASE","B_MONO","I_SRCCHAN","I_DSTCHAN"}) do
        near(send(key),0)
      end
    end
  end
  local env=r.GetTrackEnvelopeByChunkName(vocal,"<VOLENV")
  if env then assert(r.CountAutomationItems(env)==0) end
  if #rides==0 then assert(not env or r.CountEnvelopePoints(env)==0)
  else
    assert(r.CountEnvelopePoints(env)==#rides)
    assert(select(2,r.GetEnvelopeStateChunk(env,"",false)):match("ACT 1"))
    for i,p in ipairs(rides) do
      local ok,time,value,shape=r.GetEnvelopePoint(env,i-1)
      assert(ok and shape==0)
      near(time,p[1]/48000,0.5/48000)
      near(r.ScaleFromEnvelopeMode(r.GetEnvelopeScalingMode(env),value),10^(p[2]/20))
    end
  end
  -- Capture the reopened project before rendering. Suppress only the success prompt.
  local capture=dir.."Snapshot.lua"
  local shot=trial_db and "snapshot-2.json" or "snapshot-1.json"
  proxy.get_action_context=function() return false,capture end
  proxy.ShowMessageBox=function(msg) assert(msg=="Wrote "..shot,msg) end
  assert(loadfile(capture,"t",setmetatable({reaper=proxy},{__index=_G})))()
  assert(r.file_exists(dir..shot))
end

local ok,err=pcall(check)
local log=assert(io.open(dir..(trial_db and "trial-host.txt" or "host.txt"),"w"))
log:write(ok and "7.76/x64 OK" or tostring(err))
log:close()
if r.IsProjectDirty(0)~=0 then r.Main_SaveProjectEx(0,dir.."discard.rpp",8) end
r.defer(function() r.Main_OnCommand(40004,0) end)
