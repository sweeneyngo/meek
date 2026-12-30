if a=="null" and b=="null" then r.ShowMessageBox("No matching AA tracks","Meek",0);return end
-- A failed import must never be scored as retained. Check the current state
-- again in case a track or an effect has been re-enabled since the error.
local failure=""
if stopped then
  local safe=true
  for n=0,r.CountTracks(0)-1 do
    local track=r.GetTrack(0,n)
    if r.GetMediaTrackInfo_Value(track,"B_MUTE")~=1 then safe=false end
    for k=0,r.TrackFX_GetCount(track)-1 do
      if r.TrackFX_GetEnabled(track,k) then safe=false end
    end
  end
  failure=(',"import_stopped":{"reason":"%s","muted_and_bypassed":%s}'):format(stopped,tostring(safe))
end
local ok,variant,slots=pcall(native)
if not ok then variant,slots="null","null" end
local identified,event=pcall(capture)
if not identified then event=nil end
