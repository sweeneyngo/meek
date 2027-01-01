-- Read project state only. Match by persisted ID, never by track name or position.
local r=reaper
local dir=select(2,r.get_action_context()):match("^(.*[/\\])")
local function db(x) return 20*math.log(math.max(x,1e-12),10) end
local function number(x)
  if not x or x~=x or math.abs(x)==math.huge then return "null" end
  return (("%.12g"):format(x):gsub(",","."))
end
local function field(track,key)
  local ok,value=r.GetSetMediaTrackInfo_String(track,"P_EXT:meek"..key,"",false)
  if ok then return value end
end
local function guid(t,i)
  local value=r.TrackFX_GetFXGUID(t,i)
  if value and value:match("^%{[%x%-]+%}$") then return value end
end

-- Identify this observation, even when every control stayed unchanged.
-- Filenames can be reused and exporting the same snapshot twice is one capture.
local function capture()
  local id=r.genGuid()
  id=id:match("^%{([%x%-]+)%}$") or id
  local a,b,c,d,e=id:match("^(%x+)%-(%x+)%-(%x+)%-(%x+)%-(%x+)$")
  if not a or #a~=8 or #b~=4 or #c~=4 or #d~=4 or #e~=12 or not id:find("[1-9a-fA-F]") then return end
  local now=os.time()
  if now>0 then return ('{"id":"%s","unix_s":%d}'):format(id:lower(),now) end
end

local roles={"Vocal","Instrumental","Vocal Room","Vocal Echo"}
local tracks={}
local stopped
for i=0,r.CountTracks(0)-1 do
  local track=r.GetTrack(0,i)
  local id=field(track,"")
  for _,role in ipairs(roles) do
    if id==run.."/"..role then
      local reason=field(track,"_stopped")
      if reason and reason~="" then
        stopped=(reason=="missing_fx" or reason=="unsupported_control") and reason or "setup_failed"
      end
      -- Keep false distinct from a missing role even with more than two copies.
      if tracks[role]==nil then tracks[role]=track else tracks[role]=false end
    end
  end
end

-- REAPER can return an inactive empty envelope on a freshly imported track.
-- Accept only that default state or an absent envelope.
local function unused(t,name)
  local e=r.GetTrackEnvelopeByChunkName(t,name)
  if not e then return true end
  local items,points=r.CountAutomationItems(e),r.CountEnvelopePoints(e)
  if not items or not points or items<0 or points<0 then return nil end
  if items>0 or points>0 then return false end
  local valid,chunk=r.GetEnvelopeStateChunk(e,"",false)
  local active=valid and chunk:match("\n%s*ACT%s+([01])%s")
  if not active then return nil end
  return active=="0"
end

-- The importer creates a single item and take per source. Never pick one
-- after a split or comp, even if the active take looks like the original.
local function single_take(t)
  if r.CountTrackMediaItems(t)~=1 then return end
  local item=r.GetTrackMediaItem(t,0)
  if not item or r.CountTakes(item)~=1 then return end
  local take=r.GetActiveTake(item)
  if not take then return end
  return item,take
end

-- Compare the full expected location locally. Never serialize a source path.
local function source_matches(take,name)
  local source=r.GetMediaItemTake_Source(take)
  if not source then return end
  local path=r.GetMediaSourceFileName(source,"")
  if not path or path=="" then return end
  local expected=dir..name
  if package.config:sub(1,1)=="\\" then
    path=path:lower():gsub("\\","/")
    expected=expected:lower():gsub("\\","/")
    if not (path:match("^%a:/") or path:match("^//")) then return end
  elseif path:sub(1,1)~="/" then return end
  return path==expected
end

local function placement(item,take,name)
  if not take then return end
  local ok,same=pcall(source_matches,take,name)
  return ('{"position_s":%s,"length_s":%s,"offset_s":%s,"playrate":%s,"source_path_matches":%s}'):format(
    number(r.GetMediaItemInfo_Value(item,"D_POSITION")),number(r.GetMediaItemInfo_Value(item,"D_LENGTH")),
    number(r.GetMediaItemTakeInfo_Value(take,"D_STARTOFFS")),number(r.GetMediaItemTakeInfo_Value(take,"D_PLAYRATE")),
    ok and type(same)=="boolean" and tostring(same) or "null")
end

local function media(t,item,take)
  if not take then return end
  local mute=r.GetMediaItemInfo_Value(item,"B_MUTE")
  if mute~=0 and mute~=1 then return end
  local pre,post=unused(t,"<PANENV"),unused(t,"<PANENV2")
  if pre==nil or post==nil then return end
  return ('{"item_gain":%s,"take_gain":%s,"track_pan":%s,"take_pan":%s,'..
          '"item_muted":%s,"pan_automation":%s,"take_envelopes":%d,"take_fx":%d}'):format(
    number(r.GetMediaItemInfo_Value(item,"D_VOL")),number(r.GetMediaItemTakeInfo_Value(take,"D_VOL")),
    number(r.GetMediaTrackInfo_Value(t,"D_PAN")),number(r.GetMediaItemTakeInfo_Value(take,"D_PAN")),
    tostring(mute==1),tostring(not (pre and post)),r.CountTakeEnvelopes(take),r.TakeFX_GetCount(take))
end

-- The clip's own volume envelope. Absent means no points, never unknown.
local function clip(take)
  local env=take and r.GetTakeEnvelopeByName(take,"Volume")
  if not take then return end
  if not env then return '{"active":false,"points":[]}' end
  local valid,chunk=r.GetEnvelopeStateChunk(env,"",false)
  local active=valid and chunk:match("\n%s*ACT%s+([01])%s")
  if not active or r.CountAutomationItems(env)>0 then return end
  local points={}
  for i=0,r.CountEnvelopePoints(env)-1 do
    local ok,time,value,shape=r.GetEnvelopePoint(env,i)
    if not ok then return end
    local gain=r.ScaleFromEnvelopeMode(r.GetEnvelopeScalingMode(env),value)
    points[#points+1]=("[%d,%s,%d]"):format(math.floor(time*48000+0.5),number(db(gain)),shape)
  end
  return ('{"active":%s,"points":[%s]}'):format(tostring(active=="1"),table.concat(points,","))
end

local function describe(t,name)
  if not t then return "null" end
  local fx,points={},{}
  local count=r.TrackFX_GetCount(t)
  for i=0,count-1 do
    local id=guid(t,i)
    if id then fx[#fx+1]=('{"id":"%s","enabled":%s}'):format(id,tostring(r.TrackFX_GetEnabled(t,i))) end
  end
  local env=r.GetTrackEnvelopeByChunkName(t,"<VOLENV")
  local active=true
  if env then
    local valid,chunk=r.GetEnvelopeStateChunk(env,"",false)
    if not valid or r.CountAutomationItems(env)>0 then return "null" end
    active=chunk:match("ACT 1")~=nil
    for i=0,r.CountEnvelopePoints(env)-1 do
      local ok,time,value,shape=r.GetEnvelopePoint(env,i)
      if not ok then return "null" end
      local gain=r.ScaleFromEnvelopeMode(r.GetEnvelopeScalingMode(env),value)
      points[#points+1]=("[%d,%s,%d]"):format(math.floor(time*48000+0.5),number(db(gain)),shape)
    end
  end
  -- D_VOL alone cannot describe the ordinary post-FX Volume envelope.
  -- The separate pre-FX ride points above do not move this fader.
  local volume=r.GetMediaTrackInfo_Value(t,"D_VOL")
  -- Read independently of playback, mute and solo. Record only whether
  -- Volume differs from the empty default, never a curve or inferred gain.
  local ok_post,unused_post=pcall(unused,t,"<VOLENV2")
  local post=ok_post and type(unused_post)=="boolean" and tostring(not unused_post) or "null"
  local static=r.GetPlayState()==0 and volume>0 and r.GetMediaTrackInfo_Value(t,"B_MUTE")==0
    and r.GetMediaTrackInfo_Value(t,"I_SOLO")==0
    and ok_post and unused_post==true
    and unused(t,"<MUTEENV")==true
  local found,item,take=pcall(single_take,t)
  local ok,details=pcall(media,t,item,take)
  local valid,state=pcall(placement,item,take,name)
  local read,levels=pcall(clip,take)
  return ('{"db":%s,"static_fader":%s,"post_fx_volume":%s,"active":%s,"points":[%s],"fx_count":%d,"fx":[%s],"media":%s,"placement":%s,"clip":%s}'):format(
    number(db(volume)),tostring(static),post,tostring(active),table.concat(points,","),count,table.concat(fx,","),
    found and ok and details or "null",found and valid and state or "null",found and read and levels or "null")
end

local vocal=tracks.Vocal
local wet_index={ReaComp=22,ReaEQ=17,ReaVerbate=9,ReaDelay=13}
local function identify(t,slot)
  local _,name=r.TrackFX_GetFXName(t,slot,"")
  local ok,id=r.TrackFX_GetNamedConfigParm(t,slot,"fx_ident")
  if not ok or not id then return end
  for fx in pairs(wet_index) do
    local expected=(r.GetExePath().."/Plugins/FX/"..fx..".dll"):lower():gsub("\\","/")
    if name=="VST: "..fx.." (Cockos)" and id:lower():gsub("\\","/"):match("^(.-)<")==expected then
      return fx
    end
  end
end

local function return_send(t,fx,display)
  if r.GetTrackNumSends(t,-1)~=1 then return "null",false end
  local slot
  for i=0,r.GetTrackNumSends(vocal,0)-1 do
    if r.GetTrackSendInfo_Value(vocal,0,i,"P_DESTTRACK")==t then
      if slot then return "null",false end
      slot=i
    end
  end
  if not slot then return "null",false end
  local function send(key) return r.GetTrackSendInfo_Value(vocal,0,slot,key) end
  local level=send("D_VOL")
  local gain=number(db(level))
  if level<=0 or (fx~="ReaDelay" and fx~="ReaVerbate") then return gain,false end
  for key,want in pairs({I_SENDMODE=0,I_SRCCHAN=0,I_DSTCHAN=0,I_MIDIFLAGS=31,
                         D_PAN=0,B_MUTE=0,B_PHASE=0,B_MONO=0}) do
    if send(key)~=want then return gain,false end
  end
  for key,want in pairs({B_MAINSEND=1,B_MUTE=0,D_VOL=1,D_PAN=0,B_PHASE=0}) do
    if r.GetMediaTrackInfo_Value(t,key)~=want then return gain,false end
  end
  local wet=wet_index[fx]
  local routed=r.TrackFX_GetCount(t)==1 and r.GetTrackNumSends(t,0)==0
    and tonumber(display[0])==0 and display[1]=="-inf"
    and tonumber(display[wet])==100 and display[wet+1]=="normal"
  if fx=="ReaDelay" then
    -- A changed tap can leave the main delay controls and send unchanged.
    routed=routed and r.TrackFX_GetNumParams(t,0)==15 and display[2]=="ON" and display[5]=="-inf"
      and tonumber(display[8])==24 and tonumber(display[9])==1
      and tonumber(display[10])==0 and tonumber(display[11])==0
  end
  return gain,routed
end

-- Never create an envelope on read. A cursor-position Wet display cannot
-- establish whether the de-esser stays dry outside the planned consonants.
local function wet_envelope(t,slot)
  local wet=wet_index.ReaComp
  if r.TrackFX_GetParamFromIdent(t,slot,":wet")~=wet then return "null" end
  local named,label=r.TrackFX_GetParamName(t,slot,wet,"")
  if not named or label~="Wet" then return "null" end
  local env=r.GetFXEnvelope(t,slot,wet,false)
  -- Only a verified Wet control without an envelope has a static reading.
  if not env then return "null",true end
  if r.CountAutomationItems(env)~=0 or r.GetEnvelopeScalingMode(env)~=0 then return "null" end
  local count=r.CountEnvelopePoints(env)
  if count<0 or count>32769 then return "null" end
  local valid,chunk=r.GetEnvelopeStateChunk(env,"",false)
  local active=valid and chunk:match("\n%s*ACT%s+([01])%s")
  if not active then return "null" end
  local points={}
  for i=0,count-1 do
    local ok,time,value,shape=r.GetEnvelopePoint(env,i)
    if not ok or number(time*48000)=="null" or number(value)=="null" then return "null" end
    local sample=("%.17g"):format(time*48000):gsub(",",".")
    local normalized=("%.17g"):format(value):gsub(",",".")
    points[#points+1]=("[%s,%s,%d]"):format(sample,normalized,shape)
  end
  return ('{"active":%s,"points":[%s]}'):format(tostring(active=="1"),table.concat(points,","))
end

local function eq_band(t,slot)
  local kind,enabled=read_eq(t,slot)
  if not kind then return "null" end
  return ('{"index":1,"type":%d,"enabled":%s}'):format(kind,tostring(enabled))
end

-- Nil on every other ReaEQ, including one whose Band 2 is not a bell.
local function eq_shelf(t,slot)
  local kind,enabled=read_eq(t,slot,true)
  return kind and (',"eq_shelf":{"index":3,"type":%d,"enabled":%s}'):format(kind,tostring(enabled)) or ""
end

local function slot_record(role,t,i)
  local fx=identify(t,i)
  local id=guid(t,i)
  local matched=fx~=nil and id~=nil and id==field(t,"_fx_"..i)
  local enabled=r.GetMediaTrackInfo_Value(t,"I_FXEN")==1 and r.TrackFX_GetEnabled(t,i)
  local offline=r.TrackFX_GetOffline(t,i)
  local controls,display={},{}
  if fx and labels[fx] and not offline then
    for k,label in pairs(labels[fx]) do
      local ok,name=r.TrackFX_GetParamName(t,i,k,"")
      if not ok or name~=label then matched=false end
    end
    for k=0,r.TrackFX_GetNumParams(t,i)-1 do
      local ok,text=r.TrackFX_GetFormattedParamValue(t,i,k,"")
      if ok then
        display[k]=text
        local value=number(tonumber(text))
        if value~="null" then controls[#controls+1]=('"%d":%s'):format(k,value) end
      end
    end
  end
  local gain,routed="null",true
  if role~="Vocal" then gain,routed=return_send(t,fx,display) end
  local extra=""
  if offline and not fx then
    -- Offline REAPER slots can lose their name. GUID equality identifies
    -- only the original slot, never the plug-in type or its controls.
    local same_slot=id~=nil and id==field(t,"_fx_"..i)
    extra=',"slot_guid_matches":'..tostring(same_slot)
  elseif role=="Vocal" and fx=="ReaComp" and matched and not offline then
    local ok,data,static=pcall(wet_envelope,t,i)
    extra=',"wet_envelope":'..(ok and data or "null")..',"static_wet":'..tostring(ok and static==true)
  elseif role=="Vocal" and fx=="ReaEQ" and matched and not offline then
    local ok,data=pcall(eq_band,t,i)
    extra=',"eq_band":'..(ok and data or "null")
    if labels.ReaEQ[10] then
      local read,more=pcall(eq_shelf,t,i)
      if read then extra=extra..more end
    end
  end
  -- Only fixed role and effect labels and numeric displays enter the snapshot.
  return ('{"track":"%s","slot":%d,"effect":%s,"matched":%s,"enabled":%s,"offline":%s,'..
          '"controls":{%s},"send_db":%s,"routed":%s%s}'):format(
    role,i,fx and '"'..fx..'"' or "null",tostring(matched),tostring(enabled),tostring(offline),
    table.concat(controls,","),gain,tostring(routed),extra)
end

local function native()
  if not vocal then return "null","null" end
  local variant=field(vocal,"_variant")
  if variant~="Meek" and variant~="Foundation" and variant~="Space" then return "null","null" end
  local label='"'..variant..'"'
  local count=tonumber(field(vocal,"_returns"))
  if not tracks.Instrumental or not (count==0 or count==1 or count==2)
    or (variant=="Space")~=(count>0) then return label,"null" end
  for j=1,2 do
    local t=tracks[roles[j+2]]
    if t==false or (t~=nil)~=(j<=count) then return label,"null" end
  end
  local slots={}
  for _,role in ipairs({"Vocal","Vocal Room","Vocal Echo"}) do
    local t=tracks[role]
    if t then
      for i=0,r.TrackFX_GetCount(t)-1 do slots[#slots+1]=slot_record(role,t,i) end
    end
  end
  return label,"["..table.concat(slots,",").."]"
end

local a,b=describe(vocal,names[1]),describe(tracks.Instrumental,names[2])
