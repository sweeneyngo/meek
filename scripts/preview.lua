-- The trusted local CLI generated the importer and numeric expectations for this job.
local r = reaper
local dir = select(2,r.get_action_context()):match("^(.*[/\\])")
local function near(x,y,tolerance)
  assert(math.abs(x-y) <= (tolerance or 0.000001),"Unexpected host value")
end

local bypassed
local function check_fx(t,chain)
  assert(r.TrackFX_GetCount(t)==#chain)
  for n,spec in ipairs(chain) do
    local k=n-1
    local fx,controls=table.unpack(spec)
    local enabled=chain~=chains[1] or k~=bypassed
    assert(r.TrackFX_GetEnabled(t,k)==enabled and not r.TrackFX_GetOffline(t,k))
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

local trial=trial_db~=nil or trial_section~=nil or trial_send~=nil or trial_bypass~=nil
local delta_run=delta_frames~=nil
local space=entry=="Space" and (#sends==1 or #sends==2)

local function unused(t,key)
  local e=r.GetTrackEnvelopeByChunkName(t,key)
  if not e then return end
  local ok,chunk=r.GetEnvelopeStateChunk(e,"",false)
  assert(ok and chunk:match("\n%s*ACT%s+0%s"))
  assert(r.CountEnvelopePoints(e)==0 and r.CountAutomationItems(e)==0)
end

local function volume(t)
  local e=assert(r.GetTrackEnvelopeByChunkName(t,"<VOLENV2"))
  local ok,chunk=r.GetEnvelopeStateChunk(e,"",false)
  assert(ok and chunk:match("\n%s*ACT%s+1%s") and r.CountAutomationItems(e)==0)
  return e
end

local function section_trial(v)
  local first,last,delta,ramp=table.unpack(trial_section)
  assert(#trial_section==4 and ramp==28800 and first%1==0 and last%1==0)
  assert(first>=0 and last-first>2*ramp and last<=math.min(table.unpack(lengths))*48000+0.5)
  assert(delta~=0 and delta>=-1.5 and delta<=9)
  assert(space or ((entry=="Meek" or entry=="Foundation") and #sends==0))
  assert(r.CountTracks(0)==2+#sends)
  local path=dir.."section-curve.json"
  assert(not r.file_exists(path))
  local function guard(reopened)
    assert(r.GetPlayState()==0)
    for i=0,1 do
      local t=r.GetTrack(0,i)
      assert(r.GetMediaTrackInfo_Value(t,"I_AUTOMODE")==0)
      near(r.GetMediaTrackInfo_Value(t,"D_VOL"),10^(gain[i+1]/20))
      unused(t,"<MUTEENV")
      if not reopened or i==1 then unused(t,"<VOLENV2") end
    end
  end
  guard(false)
  local section=r.SectionFromUniqueID(0)
  local confirmed=false
  for i=0,50000 do
    local id,label=r.kbd_enumerateActions(section,i)
    if not id or id==0 then break end
    if id==40406 then confirmed=label=="Track: Toggle track volume envelope visible";break end
  end
  assert(confirmed,"Cannot confirm English post-FX volume action")
  r.SetOnlyTrackSelected(v)
  r.Main_OnCommand(40406,0)
  local e=volume(v)
  local mode=r.GetEnvelopeScalingMode(e)
  local points={{first,0},{first+ramp,delta},{last-ramp,delta},{last,0}}
  if first>0 then table.insert(points,1,{0,0}) end
  r.DeleteEnvelopePointRange(e,-1,lengths[1]+1)
  for _,p in ipairs(points) do
    local value=r.ScaleToEnvelopeMode(mode,10^(p[2]/20))
    assert(r.InsertEnvelopePoint(e,p[1]/48000,value,0,0,false,true))
  end
  r.Envelope_SortPoints(e)
  -- Toggling the envelope can transfer the original trim into its first point.
  assert(r.SetMediaTrackInfo_Value(v,"D_VOL",10^(gain[1]/20)))
  return function()
    guard(true)
    local env=volume(r.GetTrack(0,0))
    assert(r.GetEnvelopeScalingMode(env)==mode and r.CountEnvelopePoints(env)==#points)
    for i,p in ipairs(points) do
      local ok,time,value,shape=r.GetEnvelopePoint(env,i-1)
      assert(ok and shape==0)
      near(time,p[1]/48000,0.5/48000)
      near(r.ScaleFromEnvelopeMode(mode,value),10^(p[2]/20))
    end
    -- Sample both ramps in playback order. Linear points can use fader scaling.
    local function sample(start)
      local values={}
      for k=0,120 do
        local count,value=r.Envelope_Evaluate(env,(start+240*k)/48000,48000,1)
        assert(count>0)
        local amp=r.ScaleFromEnvelopeMode(mode,value)
        assert(amp>0 and amp<math.huge)
        values[#values+1]=("%.12g"):format(amp):gsub(",",".")
      end
      return table.concat(values,",")
    end
    local up,down=sample(first),sample(last-ramp)
    assert(not r.file_exists(path))
    local f=assert(io.open(path,"w"))
    assert(f:write('{"up":[',up,'],"down":[',down,']}\n'))
    assert(f:close())
  end
end

-- The difference already includes vocal inserts, automation and trim. Feed it
-- through the original returns once, leaving the instrumental in its own slot.
local function return_check()
  local target=dir.."ReturnCheck.rpp"
  assert(not r.file_exists(target) and r.GetPlayState()==0)
  local source=assert(r.PCM_Source_CreateFromFile(dir.."section-difference.wav"))
  assert(r.GetMediaSourceNumChannels(source)==2 and r.GetMediaSourceSampleRate(source)==48000)
  near(r.GetMediaSourceLength(source),delta_frames/48000,0.5/48000)
  local ids={}
  for i=0,1+#sends do ids[i]=r.GetTrackGUID(r.GetTrack(0,i)) end
  r.DeleteTrack(r.GetTrack(0,0))
  r.InsertTrackAtIndex(0,false)
  local t=r.GetTrack(0,0)
  assert(r.GetTrackGUID(t)~=ids[0])
  ids[0]=r.GetTrackGUID(t)
  for key,value in pairs({D_VOL=1,D_PAN=0,B_MAINSEND=1,C_BEATATTACHMODE=0}) do
    assert(r.SetMediaTrackInfo_Value(t,key,value))
  end
  local item=assert(r.AddMediaItemToTrack(t))
  local take=assert(r.AddTakeToMediaItem(item))
  assert(r.SetMediaItemTake_Source(take,source))
  for key,value in pairs({D_POSITION=0,D_LENGTH=delta_frames/48000,D_FADEINLEN=0,D_FADEOUTLEN=0,B_LOOPSRC=0}) do
    assert(r.SetMediaItemInfo_Value(item,key,value))
  end
  for i,db in ipairs(sends) do
    local index=r.CreateTrackSend(t,r.GetTrack(0,i+1))
    assert(index==i-1)
    for key,value in pairs({I_SENDMODE=0,I_SRCCHAN=0,I_DSTCHAN=0,I_MIDIFLAGS=31,
                             D_VOL=10^(db/20),D_PAN=0,B_MUTE=0,B_PHASE=0,B_MONO=0}) do
      assert(r.SetTrackSendInfo_Value(t,0,index,key,value))
    end
  end
  r.Main_SaveProjectEx(0,target,8)
  assert(r.file_exists(target))
  r.Main_openProject("noprompt:"..target)
  for i=0,1+#sends do assert(r.GetTrackGUID(r.GetTrack(0,i))==ids[i]) end
end

local function verify_project(replaced)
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
    if replaced and j==1 then
      for _,key in ipairs({"<VOLENV","<VOLENV2","<PANENV","<PANENV2","<WIDTHENV","<WIDTHENV2","<MUTEENV"}) do
        unused(t,key)
      end
      assert(r.TrackFX_GetRecCount(t)==0)
      near(r.GetMediaTrackInfo_Value(t,"D_WIDTH"),1)
    else
      assert(select(2,r.GetSetMediaTrackInfo_String(t,"P_EXT:meek","",false))==run_id.."/"..roles[j])
    end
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
      if replaced and j==1 then
        near(r.GetMediaItemTakeInfo_Value(take,"D_PAN"),0)
        assert(r.TakeFX_GetCount(take)==0 and r.CountTakeEnvelopes(take)==0)
        assert(r.GetMediaSourceNumChannels(source)==2 and r.GetMediaSourceSampleRate(source)==48000)
        near(r.GetMediaSourceLength(source),delta_frames/48000,0.5/48000)
      elseif j==1 and #phrases>0 then
        assert(r.CountTakeEnvelopes(take)==1)
        local clip=assert(r.GetTakeEnvelopeByName(take,"Volume"))
        assert(r.CountEnvelopePoints(clip)==#phrases and r.CountAutomationItems(clip)==0)
        assert(select(2,r.GetEnvelopeStateChunk(clip,"",false)):match("ACT 1"))
        for i,p in ipairs(phrases) do
          local ok,time,value,shape=r.GetEnvelopePoint(clip,i-1)
          assert(ok and shape==0)
          near(time,p[1]/48000,0.5/48000)
          near(r.ScaleFromEnvelopeMode(r.GetEnvelopeScalingMode(clip),value),10^(p[2]/20))
        end
      else assert(r.CountTakeEnvelopes(take)==0) end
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
  return vocal,env
end

local function check()
  assert(trial_db==nil or trial_section==nil,"Only one trial is allowed")
  if trial_send~=nil then
    assert(trial_db==nil and trial_section==nil,"Only one trial is allowed")
    assert(space and (trial_send==1 or trial_send==2) and trial_send<=#sends)
  end
  if delta_run then
    assert(not trial and space and delta_frames%1==0)
    assert(delta_frames==math.ceil(math.max(table.unpack(lengths))*48000)+5*48000)
  end
  assert(r.GetAppVersion()=="7.76/x64")
  assert(r.CountTracks(0)==0 and r.IsProjectDirty(0)==0)
  local script=dir.."Open "..entry..".lua"
  local proxy=setmetatable({
    get_action_context=function() return false,script end,
    ShowMessageBox=function(msg) error(msg) end
  },{__index=r})
  if not trial and not delta_run then
    assert(loadfile(script,"t",setmetatable({reaper=proxy},{__index=_G})))()
    r.Main_OnCommand(40023,0)
  end
  local project=dir..entry..".rpp"
  assert(r.file_exists(project))
  r.Main_openProject("noprompt:"..project)
  if trial then
    local target=dir.."Trial.rpp"
    assert(not r.file_exists(target))
    local v=r.GetTrack(0,0)
    near(r.GetMediaTrackInfo_Value(v,"D_VOL"),10^(gain[1]/20))
    local verify
    if trial_bypass~=nil then
      assert(not trial_send and not trial_db and not trial_section and space and r.GetPlayState()==0)
      assert(chains[1][trial_bypass+1][1]==(trial_eq and "ReaEQ" or "ReaComp"))
      verify_project(false)
      r.TrackFX_SetEnabled(v,trial_bypass,false)
      bypassed=trial_bypass
    elseif trial_send then
      assert(r.GetPlayState()==0)
      verify_project(false)
      sends[trial_send]=sends[trial_send]-3
      assert(r.SetTrackSendInfo_Value(v,0,trial_send-1,"D_VOL",10^(sends[trial_send]/20)))
    elseif trial_section then
      verify=section_trial(v)
    else
      assert(r.SetMediaTrackInfo_Value(v,"D_VOL",10^(trial_db/20)))
    end
    r.Main_SaveProjectEx(0,target,8)
    assert(r.file_exists(target))
    r.Main_openProject("noprompt:"..target)
    if verify then verify() elseif trial_db then gain[1]=trial_db end
  end
  local vocal,env=verify_project(false)
  if delta_run then
    return_check()
    gain[1],chains[1],rides=0,{},{}
    lengths[1],media[1]=delta_frames/48000,"section-difference.wav"
    verify_project(true)
    return
  end
  -- Capture the reopened project before rendering. Suppress only the success prompt.
  local capture=dir.."Snapshot.lua"
  local shot=trial and "snapshot-2.json" or "snapshot-1.json"
  proxy.get_action_context=function() return false,capture end
  proxy.ShowMessageBox=function(msg) assert(msg=="Wrote "..shot,msg) end
  assert(loadfile(capture,"t",setmetatable({reaper=proxy},{__index=_G})))()
  assert(r.file_exists(dir..shot))
  if trial_lift then
    assert(trial_eq and bypassed==0 and r.GetPlayState()==0)
    near(trial_lift,gain[1]+0.5)
    local target=dir.."Lift.rpp"
    assert(not r.file_exists(target))
    assert(r.SetMediaTrackInfo_Value(vocal,"D_VOL",10^(trial_lift/20)))
    r.Main_SaveProjectEx(0,target,8)
    assert(r.file_exists(target))
    r.Main_openProject("noprompt:"..target)
    gain[1]=trial_lift
    verify_project(false)
    shot="snapshot-3.json"
    assert(loadfile(capture,"t",setmetatable({reaper=proxy},{__index=_G})))()
    assert(r.file_exists(dir..shot))
  end
end

local ok,err=pcall(check)
local receipt=delta_run and "delta-host.txt" or trial and "trial-host.txt" or "host.txt"
local log=assert(io.open(dir..receipt,"w"))
log:write(ok and "7.76/x64 OK" or tostring(err))
log:close()
if r.IsProjectDirty(0)~=0 then r.Main_SaveProjectEx(0,dir.."discard.rpp",8) end
r.defer(function() r.Main_OnCommand(40004,0) end)
