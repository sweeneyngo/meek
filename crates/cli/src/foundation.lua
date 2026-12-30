-- Stock Windows VST audition. Refuse unexpected identities, controls or defaults.
local space
local function automate_wet(t,k,points,length)
  local r=reaper
  local wet=r.TrackFX_GetParamFromIdent(t,k,":wet")
  assert(wet==22 and select(2,r.TrackFX_GetParamName(t,k,wet,""))=="Wet","Unknown control Wet")
  local env=assert(r.GetFXEnvelope(t,k,wet,true),"Missing Wet envelope")
  assert(r.GetEnvelopeScalingMode(env)==0 and r.CountAutomationItems(env)==0,"Unsupported Wet envelope")
  r.DeleteEnvelopePointRange(env,-1,length+1)
  for _,p in ipairs(points) do
    assert(r.InsertEnvelopePoint(env,p[1]/48000,p[2],0,0,false,true),"Cannot write Wet point")
  end
  r.Envelope_SortPoints(env)
  assert(r.CountEnvelopePoints(env)==#points,"Unexpected Wet point count")
  local ok,chunk=r.GetEnvelopeStateChunk(env,"",false)
  assert(ok and chunk:match("\n%s*ACT%s+1%s"),"Inactive Wet envelope")
  for i,p in ipairs(points) do
    local valid,time,value,shape=r.GetEnvelopePoint(env,i-1)
    assert(valid and shape==0 and math.abs(time*48000-p[1])<=0.5 and math.abs(value-p[2])<=0.00001,"Unexpected Wet automation")
  end
end
local function configure(t,stages)
  local r=reaper
  assert(r.TrackFX_GetCount(t)==0,"Expected a fresh vocal track")
  for n,spec in ipairs(stages) do
    local role,fx,controls=table.unpack(spec)
    local name="VST: "..fx.." (Cockos)"
    local k=r.TrackFX_AddByName(t,name,false,-1)
    assert(k==n-1,"Missing "..name)
    local _,actual=r.TrackFX_GetFXName(t,k,"")
    local _,id=r.TrackFX_GetNamedConfigParm(t,k,"fx_ident")
    local expected=(r.GetExePath().."/Plugins/FX/"..fx..".dll"):lower():gsub("\\","/")
    assert(actual==name and id:lower():gsub("\\","/"):match("^(.-)<")==expected,"Unexpected bundled VST identity")
    local function display(i)
      local ok,value=r.TrackFX_GetFormattedParamValue(t,k,i,"")
      assert(ok,"Cannot read "..fx.." display")
      return value
    end
    if fx=="ReaComp" then
      for _,i in ipairs({4,7,8,9,12,14,15,16}) do
        assert(tonumber(display(i))==0,"Use factory ReaComp defaults")
      end
      assert(display(10)=="-inf" and tonumber(display(11))==0,"Check ReaComp dry/wet")
    elseif fx=="ReaEQ" then
      local kind,enabled=read_eq(t,k)
      assert(kind==8 and enabled and tonumber(display(4))==0,"Unknown control layout. Use factory ReaEQ bands")
    else
      assert(fx=="ReaVerbate" or fx=="ReaDelay")
      assert(r.TrackFX_SetParamNormalized(t,k,0,0.5))
      assert(r.TrackFX_SetParamNormalized(t,k,1,0))
      assert(tonumber(display(0))==0 and display(1)=="-inf","Return must be wet only")
      if fx=="ReaDelay" then
        assert(r.TrackFX_GetNumParams(t,k)==15 and display(2)=="ON" and display(5)=="-inf","Use one enabled tap without feedback")
        assert(tonumber(display(10))==0 and tonumber(display(11))==0 and tonumber(display(9))==1
          and tonumber(display(8))==24,"Check delay tap")
      end
    end
    local wet=({ReaComp=22,ReaEQ=17,ReaVerbate=9,ReaDelay=13})[fx]
    assert(tonumber(display(wet))==100 and display(wet+1)=="normal","Unexpected wet or delta")
    for _,c in ipairs(controls) do
      local i,label,target=table.unpack(c)
      assert(select(2,r.TrackFX_GetParamName(t,k,i,""))==label,"Unknown control "..label)
      local function read() return assert(tonumber(display(i)),"Invalid display "..label) end
      if label=="1: Length (musical)" then assert(r.TrackFX_SetParamNormalized(t,k,i,0)) end
      local tolerance=(label:match("Hipass$") or label:match("Lowpass$")) and 1 or 0.001
      local function tune()
        local lo,hi=0,1
        for _=1,28 do
          if math.abs(read()-target)<=tolerance then break end
          local mid=(lo+hi)/2
          assert(r.TrackFX_SetParamNormalized(t,k,i,mid))
          if read()<target then lo=mid else hi=mid end
        end
        return math.abs(read()-target)<=tolerance and math.abs(read()-target)<=tolerance
      end
      -- An inconsistent display can misdirect the search. Restart once
      -- on ReaEQ, still requiring two matching reads at the original tolerance.
      assert(tune() or (fx=="ReaEQ" and tune()),"Cannot confirm "..label)
    end
    if fx=="ReaEQ" then
      local shelf=role=="tone"
      local kind,enabled=read_eq(t,k,shelf)
      assert(kind==(shelf and 1 or 8) and enabled,"Unknown control state for ReaEQ "..(shelf and "shelf" or "Band 2"))
    end
    if spec[4] then
      assert(role=="de_essing" and fx=="ReaComp","Unsupported Wet automation")
      automate_wet(t,k,spec[4],lengths[1])
    end
    r.TrackFX_SetEnabled(t,k,true)
    assert(r.TrackFX_GetEnabled(t,k) and not r.TrackFX_GetOffline(t,k),"Offline "..role)
  end
end
local function foundation(t) configure(t,chain) end
