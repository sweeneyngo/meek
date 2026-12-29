-- Only for the generated check-bells fixture after normal import and snapshot checks.
assert(r.CountTracks(0)==2 and r.GetTrack(0,0)==vocal and r.GetPlayState()==0)
assert(#chains==2 and #chains[1]==1 and chains[1][1][1]=="ReaEQ" and #chains[2]==0)
assert(r.TrackFX_GetCount(vocal)==1 and r.TrackFX_GetEnabled(vocal,0))
assert((center==2340 or center==375 or center==1000 or center==4500) and target==-1 and width==0.25)
local specs={chains[1][1][2],{{3,"Freq-Band 2",center},{4,"Gain-Band 2",target},{5,"BW-Band 2",width}}}
assert(#specs[1]==3 and specs[1][1][3]==350 and specs[1][2][3]>=-1.5 and specs[1][2][3]<0 and specs[1][3][3]==1)
local ids={assert(r.TrackFX_GetFXGUID(vocal,0))}

-- Keep configure's empty-chain precondition and the original insert intact.
r.InsertTrackAtIndex(2,false)
local tmp=assert(r.GetTrack(0,2))
assert(r.CountTracks(0)==3 and tmp~=vocal and r.CountTrackMediaItems(tmp)==0)
configure(tmp,{{"probe","ReaEQ",specs[2]}})
assert(r.TrackFX_GetCount(tmp)==1)
r.TrackFX_CopyToTrack(tmp,0,vocal,1,true)
assert(r.TrackFX_GetCount(vocal)==2 and r.TrackFX_GetFXGUID(vocal,0)==ids[1])
ids[2]=assert(r.TrackFX_GetFXGUID(vocal,1))
assert(ids[1]~=ids[2] and tmp==r.GetTrack(0,2) and r.CountTrackMediaItems(tmp)==0 and r.TrackFX_GetCount(tmp)==0)
r.DeleteTrack(tmp)

local function verify(low,narrow)
  local t=r.GetTrack(0,0)
  local master=r.GetMasterTrack(0)
  assert(r.CountTracks(0)==2 and r.TrackFX_GetCount(t)==2 and r.TrackFX_GetCount(r.GetTrack(0,1))==0)
  assert(r.TrackFX_GetCount(master)==0 and r.GetSetProjectInfo(0,"PROJECT_SRATE",0,false)==48000)
  near(r.GetMediaTrackInfo_Value(master,"D_VOL"),1)
  near(r.GetMediaTrackInfo_Value(master,"D_PAN"),0)
  for i,want in ipairs({low,narrow}) do
    local k=i-1
    local track=r.GetTrack(0,k)
    near(r.GetMediaTrackInfo_Value(track,"D_VOL"),10^(gain[i]/20))
    for key,v in pairs({I_FXEN=1,B_MUTE=0,I_SOLO=0,D_PAN=0,B_MAINSEND=1}) do
      near(r.GetMediaTrackInfo_Value(track,key),v)
    end
    assert(r.CountTrackMediaItems(track)==1 and r.GetTrackNumSends(track,0)==0 and r.GetTrackNumSends(track,-1)==0)
    assert(r.TrackFX_GetFXGUID(t,k)==ids[i],"Insert moved or replaced")
    assert(r.TrackFX_GetEnabled(t,k)==want and not r.TrackFX_GetOffline(t,k),"Unexpected bypass or offline state")
    local ok,id=r.TrackFX_GetNamedConfigParm(t,k,"fx_ident")
    local expected=(r.GetExePath().."/Plugins/FX/ReaEQ.dll"):lower():gsub("\\","/")
    assert(ok and id:lower():gsub("\\","/"):match("^(.-)<")==expected,"Unexpected ReaEQ identity")
    assert(select(2,r.TrackFX_GetFXName(t,k,""))=="VST: ReaEQ (Cockos)")
    local kind,enabled=read_eq(t,k)
    assert(kind==8 and enabled,"Unexpected Band 2 or altered defaults")
    for _,c in ipairs(specs[i]) do
      local j,label,value=table.unpack(c)
      assert(select(2,r.TrackFX_GetParamName(t,k,j,""))==label)
      local valid,text=r.TrackFX_GetFormattedParamValue(t,k,j,"")
      assert(valid and tonumber(text) and math.abs(tonumber(text)-value)<=0.001,label.." readback")
    end
  end
end

local function faults(t)
  local function reject(label)
    assert(not pcall(verify,true,true),"Accepted fault: "..label)
  end
  for _,fault in ipairs({{1,3,"center"},{1,4,"gain"},{1,5,"width"},{1,7,"other band"},{1,17,"Wet"},{0,4,"low gain"}}) do
    local k,j,label=table.unpack(fault)
    local before=r.TrackFX_GetParamNormalized(t,k,j)
    assert(r.TrackFX_SetParamNormalized(t,k,j,before>0.8 and 0.6 or 0.9))
    reject(label)
    assert(r.TrackFX_SetParamNormalized(t,k,j,before))
    verify(true,true)
  end
  for k=0,1 do
    r.TrackFX_SetEnabled(t,k,false)
    reject("insert bypass "..k)
    r.TrackFX_SetEnabled(t,k,true)
    verify(true,true)
  end
  -- This setter can report failure after applying the change. Read it back.
  r.TrackFX_SetNamedConfigParm(t,1,"BANDENABLED1","0")
  assert(select(2,r.TrackFX_GetNamedConfigParm(t,1,"BANDENABLED1"))=="0")
  reject("Band 2 disabled")
  r.TrackFX_SetNamedConfigParm(t,1,"BANDENABLED1","1")
  verify(true,true)
end

local function reopen(file)
  r.Main_openProject("noprompt:"..file)
  local _,actual=r.EnumProjects(-1,"")
  assert(actual:lower():gsub("\\","/")==file:lower():gsub("\\","/") and r.IsProjectDirty(0)==0,"Project did not reopen cleanly")
end

for _,state in ipairs({{"Bypass",false,false},{"Low",true,false},{"Narrow",false,true},{"Both",true,true},{"Restore",true,false}}) do
  local name,low,narrow=table.unpack(state)
  local project=dir..name..".rpp"
  assert(not r.file_exists(project))
  local t=r.GetTrack(0,0)
  r.TrackFX_SetEnabled(t,0,low)
  r.TrackFX_SetEnabled(t,1,narrow)
  verify(low,narrow)
  r.Main_SaveProjectEx(0,project,8)
  assert(r.file_exists(project))
  reopen(project)
  verify(low,narrow)
  if name=="Both" then
    faults(r.GetTrack(0,0))
    -- Drop all in-memory edits before saving the restored low-only state.
    reopen(dir.."Narrow.rpp")
    verify(false,true)
    reopen(project)
    verify(low,narrow)
  end
end
