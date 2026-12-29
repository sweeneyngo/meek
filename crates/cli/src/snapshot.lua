-- Read project state only. Match by persisted ID, never by track name or position.
local r=reaper
local dir=select(2,r.get_action_context()):match("^(.*[/\\])")
local function db(x) return 20*math.log(math.max(x,1e-12),10) end
local function describe(role)
  local t
  for i=0,r.CountTracks(0)-1 do
    local track=r.GetTrack(0,i)
    local _,id=r.GetSetMediaTrackInfo_String(track,"P_EXT:meek","",false)
    if id==run.."/"..role then
      if t then return "null" end
      t=track
    end
  end
  if not t then return "null" end
  local fx,points={},{}
  for i=0,r.TrackFX_GetCount(t)-1 do
    fx[#fx+1]=('{"id":"%s","enabled":%s}'):format(r.TrackFX_GetFXGUID(t,i),tostring(r.TrackFX_GetEnabled(t,i)))
  end
  local env=r.GetTrackEnvelopeByChunkName(t,"<VOLENV")
  local active=true
  if env then
    local _,chunk=r.GetEnvelopeStateChunk(env,"",false)
    active=chunk:match("ACT 1")~=nil
    if r.CountAutomationItems(env)>0 then return "null" end
    for i=0,r.CountEnvelopePoints(env)-1 do
      local ok,time,value,shape=r.GetEnvelopePoint(env,i)
      if not ok then return "null" end
      local gain=r.ScaleFromEnvelopeMode(r.GetEnvelopeScalingMode(env),value)
      points[#points+1]=("[%d,%.6f,%d]"):format(math.floor(time*48000+0.5),db(gain),shape)
    end
  end
  return ('{"db":%.6f,"active":%s,"points":[%s],"fx":[%s]}'):format(db(r.GetMediaTrackInfo_Value(t,"D_VOL")),tostring(active),table.concat(points,","),table.concat(fx,","))
end
local a,b=describe("Vocal"),describe("Instrumental")
if a=="null" and b=="null" then r.ShowMessageBox("No matching AA tracks","Meek",0);return end
local i=1
local function path() return dir.."snapshot-"..i..".json" end
while r.file_exists(path()) do i=i+1 end
local f=assert(io.open(path(),"w"))
assert(f:write(('{"schema":1,"run":"%s","vocal":%s,"instrumental":%s}\n'):format(run,a,b)))
assert(f:close())
r.ShowMessageBox("Wrote snapshot-"..i..".json","Meek",0)
