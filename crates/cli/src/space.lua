-- Post-fader audio only. Muting the returns restores the original vocal chain.
space=function(vocal)
  local r=reaper
  assert(r.CountTracks(0)==2 and r.GetTrackNumSends(vocal,0)==0,"Unexpected routing")
  for i,route in ipairs(returns) do
    local fx,db,controls=table.unpack(route)
    local idx=r.CountTracks(0)
    r.InsertTrackAtIndex(idx,false)
    local dest=r.GetTrack(0,idx)
    local name=i==1 and "Vocal Room" or "Vocal Echo"
    assert(r.GetSetMediaTrackInfo_String(dest,"P_NAME",name,true))
    assert(r.GetSetMediaTrackInfo_String(dest,"P_EXT:meek",run.."/"..name,true))
    assert(r.SetMediaTrackInfo_Value(dest,"D_VOL",1))
    assert(r.SetMediaTrackInfo_Value(dest,"B_MAINSEND",1))
    configure(dest,{{name,fx,controls}})
    local send=r.CreateTrackSend(vocal,dest)
    assert(send==i-1,"Cannot create vocal send")
    for key,want in pairs({I_SENDMODE=0,I_SRCCHAN=0,I_DSTCHAN=0,I_MIDIFLAGS=31,
                           D_VOL=10^(db/20),D_PAN=0,B_MUTE=0,B_PHASE=0,B_MONO=0}) do
      assert(r.SetTrackSendInfo_Value(vocal,0,send,key,want),key)
      assert(math.abs(r.GetTrackSendInfo_Value(vocal,0,send,key)-want)<0.000001,key)
    end
    assert(r.GetTrackSendInfo_Value(vocal,0,send,"P_DESTTRACK")==dest,"Wrong return")
    assert(r.GetTrackNumSends(dest,-1)==1 and r.GetTrackNumSends(dest,0)==0,"Unexpected return routing")
  end
end
