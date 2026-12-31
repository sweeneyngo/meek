-- Tested five-band ReaEQ layout. Only Band 2 may differ from the defaults.
-- With shelf set, the gains of Bands 1, 2 and 4 and the global gain may too.
-- Reject other active filters, altered mix/global gain and automated controls.
local function read_eq(t,k,shelf)
  local r=reaper
  if r.TrackFX_GetNumParams(t,k)~=19 then return end
  local function display(i)
    local ok,value=r.TrackFX_GetFormattedParamValue(t,k,i,"")
    return ok and value or nil
  end
  for i=0,18 do
    if r.GetFXEnvelope(t,k,i,false) then return end
  end
  for _,i in ipairs(shelf and {7,13} or {1,7,10,13,15}) do
    if tonumber(display(i))~=0 then return end
  end
  if tonumber(display(17))~=100 or display(18)~="normal" then return end
  local kind,enabled
  for n,expected in ipairs({"0","8","8","1","4"}) do
    local index=n-1
    local ok,shape=r.TrackFX_GetNamedConfigParm(t,k,"BANDTYPE"..index)
    local valid,on=r.TrackFX_GetNamedConfigParm(t,k,"BANDENABLED"..index)
    if not ok or not valid or not shape:match("^%d+$") or (on~="0" and on~="1") then return end
    if index==(shelf and 3 or 1) then
      kind,enabled=tonumber(shape),on=="1"
    elseif shape~=expected or on~=(index==4 and "0" or "1") then
      return
    end
  end
  -- Named configuration uses physical slot 1. The EQ API counts bands
  -- within each filter type, so this same band is type 2, ordinal 0.
  if not shelf and kind==8 then
    for i=3,5 do
      local ok,filter,ordinal,param=r.TrackFX_GetEQParam(t,k,i)
      if not ok or filter~=2 or ordinal~=0 or param~=i-3 then return end
    end
  end
  return kind,enabled
end
