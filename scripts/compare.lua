-- Run once in a new unsaved empty tab. Use T with the selected item stopped.
local r=reaper
local dir=select(2,r.get_action_context()):match("^(.*[/\\])")
local _,project=r.EnumProjects(-1,"")
assert(project=="" and r.CountTracks(0)==0 and r.IsProjectDirty(0)==0 and r.GetPlayState()==0,
       "Open a fresh empty stopped project")
assert(#trims==2 or #trims==3)
local labels={"A","B","C"}
local sources={}
for i=1,#trims do
  sources[i]=assert(r.PCM_Source_CreateFromFile(dir..labels[i]..".wav"))
  assert(r.GetMediaSourceSampleRate(sources[i])==48000 and r.GetMediaSourceNumChannels(sources[i])==2)
  assert(math.abs(r.GetMediaSourceLength(sources[i])-frames/48000)<1/48000)
end
r.GetSetProjectInfo(0,"PROJECT_SRATE",48000,true)
r.GetSetProjectInfo(0,"PROJECT_SRATE_USE",1,true)
r.InsertTrackAtIndex(0,false)
local track=r.GetTrack(0,0)
r.GetSetMediaTrackInfo_String(track,"P_NAME","AA listening",true)
local item=r.AddMediaItemToTrack(track)
for k,v in pairs({D_POSITION=0,D_LENGTH=frames/48000,D_FADEINLEN=0,D_FADEOUTLEN=0,
                  B_LOOPSRC=0,B_ALLTAKESPLAY=0}) do
  assert(r.SetMediaItemInfo_Value(item,k,v))
end
local takes={}
for i=1,#trims do
  local take=r.AddTakeToMediaItem(item)
  takes[i]=take
  assert(r.SetMediaItemTake_Source(take,sources[i]))
  r.GetSetMediaItemTakeInfo_String(take,"P_NAME",labels[i],true)
  for key,value in pairs({D_VOL=10^(trims[i]/20),D_STARTOFFS=0,D_PLAYRATE=1}) do
    assert(r.SetMediaItemTakeInfo_Value(take,key,value))
    assert(math.abs(r.GetMediaItemTakeInfo_Value(take,key)-value)<0.000001)
  end
end
assert(r.CountTakes(item)==#trims)
for i=#takes,1,-1 do
  local take=takes[i]
  r.SetActiveTake(take)
  assert(r.GetActiveTake(item)==take and r.GetMediaItemInfo_Value(item,"B_ALLTAKESPLAY")==0)
end
r.SetMediaItemSelected(item,true)
r.SetEditCurPos(0,false,false)
r.UpdateArrange()
