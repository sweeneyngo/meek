-- Run once in an empty project. The .rpp is the entry point after the first save.
local r=reaper
local dir=select(2,r.get_action_context()):match("^(.*[/\\])")
local variant=space and "Space" or foundation and "Foundation" or "Meek"
local project=dir..variant..".rpp"
local function check(ok,why) if not ok then error(why,0) end return ok end
local function amp(db) return 10^(db/20) end
local function remember(t,key,value)
  check(r.GetSetMediaTrackInfo_String(t,"P_EXT:meek_"..key,value,true),"Cannot store AA identity")
end
local function remember_slots(t)
  for i=0,r.TrackFX_GetCount(t)-1 do
    local guid=r.TrackFX_GetFXGUID(t,i)
    check(guid and guid~="","Missing FX identity")
    remember(t,"fx_"..i,guid)
  end
end
local started=false
local function import()
  local _,path=r.EnumProjects(-1,"")
  check(path=="" and r.CountTracks(0)==0 and r.IsProjectDirty(0)==0,"Use a fresh empty project")
  check(not r.file_exists(project),"Open the existing project instead: "..project)
  for _,name in ipairs(names) do check(r.file_exists(dir..name),"Missing "..name) end
  local function confirm(number,name,what)
    local section=r.SectionFromUniqueID(0)
    for i=0,50000 do
      local id,label=r.kbd_enumerateActions(section,i)
      if not id or id==0 then break end
      if id==number and label==name then return end
    end
    error("Cannot confirm "..what.." action "..number..". Use English REAPER or prepare --neutral.",0)
  end
  if #points>0 then confirm(40408,"Track: Toggle track pre-FX volume envelope visible","pre-FX") end
  if #phrases>0 then confirm(40693,"Take: Toggle take volume envelope","clip gain") end
  check(r.GetPlayState()==0,"Stop playback before import")
  started=true
  r.GetSetProjectInfo(0,"PROJECT_SRATE",48000,true)
  r.GetSetProjectInfo(0,"PROJECT_SRATE_USE",1,true)
  for i,role in ipairs({"Vocal","Instrumental"}) do
    r.InsertTrackAtIndex(i-1,false)
    local t=r.GetTrack(0,i-1)
    r.GetSetMediaTrackInfo_String(t,"P_NAME",role,true)
    check(r.GetSetMediaTrackInfo_String(t,"P_EXT:meek",run.."/"..role,true),"Missing track ID")
    r.SetMediaTrackInfo_Value(t,"D_VOL",amp(gains[i]))
    r.SetMediaTrackInfo_Value(t,"C_BEATATTACHMODE",0)
    local source=check(r.PCM_Source_CreateFromFile(dir..names[i]),"Unreadable media")
    check(math.abs(r.GetMediaSourceLength(source)-lengths[i])<1/48000,"Length mismatch")
    local item=r.AddMediaItemToTrack(t)
    local take=r.AddTakeToMediaItem(item)
    check(r.SetMediaItemTake_Source(take,source),"Cannot attach source")
    r.SetMediaItemInfo_Value(item,"D_POSITION",0)
    r.SetMediaItemInfo_Value(item,"D_LENGTH",lengths[i])
    r.SetMediaItemInfo_Value(item,"D_FADEINLEN",0)
    r.SetMediaItemInfo_Value(item,"D_FADEOUTLEN",0)
    r.SetMediaItemInfo_Value(item,"B_LOOPSRC",0)
    r.SetMediaItemTakeInfo_Value(take,"D_PLAYRATE",1)
    r.SetMediaItemTakeInfo_Value(take,"D_STARTOFFS",0)
  end
  if #points>0 then
    -- REAPER adds a first point at zero when the first ride starts later.
    table.insert(points,1,{0,0})
    local t=r.GetTrack(0,0)
    r.SetOnlyTrackSelected(t)
    r.Main_OnCommand(40408,0)
    local env=check(r.GetTrackEnvelopeByChunkName(t,"<VOLENV"),"No pre-FX volume envelope")
    r.DeleteEnvelopePointRange(env,-1,lengths[1]+1)
    for _,p in ipairs(points) do
      local v=r.ScaleToEnvelopeMode(r.GetEnvelopeScalingMode(env),amp(p[2]))
      check(r.InsertEnvelopePoint(env,p[1]/48000,v,0,0,false,true),"Cannot write gain point")
    end
    r.Envelope_SortPoints(env)
    check(r.CountEnvelopePoints(env)==#points,"Unexpected point count")
  end
  if #phrases>0 then
    local item=r.GetTrackMediaItem(r.GetTrack(0,0),0)
    local take=r.GetActiveTake(item)
    r.SelectAllMediaItems(0,false)
    r.SetMediaItemSelected(item,true)
    r.Main_OnCommand(40693,0)
    r.SetMediaItemSelected(item,false)
    local env=check(r.GetTakeEnvelopeByName(take,"Volume"),"No clip volume envelope")
    r.DeleteEnvelopePointRange(env,-1,lengths[1]+1)
    for _,p in ipairs(phrases) do
      local v=r.ScaleToEnvelopeMode(r.GetEnvelopeScalingMode(env),amp(p[2]))
      check(r.InsertEnvelopePoint(env,p[1]/48000,v,0,0,false,true),"Cannot write phrase level")
    end
    r.Envelope_SortPoints(env)
    check(r.CountEnvelopePoints(env)==#phrases and r.CountTakeEnvelopes(take)==1,"Unexpected phrase level count")
  end
  local vocal=r.GetTrack(0,0)
  if foundation then foundation(vocal) end
  if space then space(vocal) end
  -- All three audition projects share a run. Preserve which one this is, even if renamed.
  remember(vocal,"variant",variant)
  remember(vocal,"returns",tostring(space and #returns or 0))
  if foundation then remember_slots(vocal) end
  if space then
    for n=1,#returns do remember_slots(r.GetTrack(0,n+1)) end
  end
  r.UpdateArrange()
  r.Main_SaveProjectEx(0,project,8)
  check(r.file_exists(project),"Cannot save project")
end
local ok,err=pcall(import)
if not ok then
  -- Only a synchronous import into a verified empty project may touch tracks.
  if started then
    local safe=true
    for i=0,r.CountTracks(0)-1 do
      local t=r.GetTrack(0,i)
      r.SetMediaTrackInfo_Value(t,"B_MUTE",1)
      if r.GetMediaTrackInfo_Value(t,"B_MUTE")~=1 then safe=false end
      for k=0,r.TrackFX_GetCount(t)-1 do
        r.TrackFX_SetEnabled(t,k,false)
        if r.TrackFX_GetEnabled(t,k) then safe=false end
      end
    end
    local reason=tostring(err):find("Missing VST:",1,true) and "missing_fx"
      or tostring(err):find("Unknown control ",1,true) and "unsupported_control" or "setup_failed"
    for i=0,r.CountTracks(0)-1 do
      r.GetSetMediaTrackInfo_String(r.GetTrack(0,i),"P_EXT:meek_stopped",reason,true)
    end
    err=tostring(err).."\n"..(safe and "Imported tracks muted and effects bypassed." or "Could not confirm bypass. Do not play this project.")
      .." Discard this tab without saving. Correct the problem and import into a new empty tab."
  end
  r.ShowMessageBox(err,"Meek | Import stopped",0)
end
