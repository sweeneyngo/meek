-- Stock Windows VST audition. Refuse unexpected identities, controls or defaults.
local function foundation(t)
  local r=reaper
  assert(r.TrackFX_GetCount(t)==0,"Expected a fresh vocal track")
  for n,spec in ipairs(chain) do
    local role,fx,controls=table.unpack(spec)
    local name="VST: "..fx.." (Cockos)"
    local k=r.TrackFX_AddByName(t,name,false,-1)
    assert(k==n-1,"Missing "..name)
    local _,actual=r.TrackFX_GetFXName(t,k,"")
    local _,id=r.TrackFX_GetNamedConfigParm(t,k,"fx_ident")
    local expected=(r.GetExePath().."/Plugins/FX/"..fx..".dll"):lower():gsub("\\","/")
    assert(actual==name and id:lower():gsub("\\","/"):match("^(.-)<")==expected,"Unexpected bundled VST identity")
    local function display(i)
      return select(2,r.TrackFX_GetFormattedParamValue(t,k,i,""))
    end
    if fx=="ReaComp" then
      for _,i in ipairs({4,7,8,9,12,14,15,16}) do
        assert(tonumber(display(i))==0,"Use factory ReaComp defaults")
      end
      assert(display(10)=="-inf" and tonumber(display(11))==0,"Check ReaComp dry/wet")
    else
      for _,i in ipairs({1,4,7,10,13,15}) do
        assert(tonumber(display(i))==0,"Use factory ReaEQ defaults")
      end
      local _,band=r.TrackFX_GetNamedConfigParm(t,k,"BANDENABLED1")
      local _,hp=r.TrackFX_GetNamedConfigParm(t,k,"BANDENABLED4")
      assert(band=="1" and hp=="0","Use factory ReaEQ bands")
    end
    local wet=fx=="ReaComp" and 22 or 17
    assert(tonumber(display(wet))==100 and display(wet+1)=="normal","Unexpected wet or delta")
    for _,c in ipairs(controls) do
      local i,label,target=table.unpack(c)
      assert(select(2,r.TrackFX_GetParamName(t,k,i,""))==label,"Unknown control "..label)
      local function read() return assert(tonumber(display(i)),"Invalid display "..label) end
      local tolerance=(label=="Hipass" or label=="Lowpass") and 1 or 0.001
      local lo,hi=0,1
      for _=1,28 do
        if math.abs(read()-target)<=tolerance then break end
        local mid=(lo+hi)/2
        assert(r.TrackFX_SetParamNormalized(t,k,i,mid))
        if read()<target then lo=mid else hi=mid end
      end
      assert(math.abs(read()-target)<=tolerance,"Cannot confirm "..label)
    end
    r.TrackFX_SetEnabled(t,k,true)
    assert(r.TrackFX_GetEnabled(t,k) and not r.TrackFX_GetOffline(t,k),"Offline "..role)
  end
end
