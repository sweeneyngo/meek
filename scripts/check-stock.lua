-- Manual integration test for the generated two-tone fixture only.
-- Copy this script beside AA-stock-test.rpp. See docs/qa/stock.md.
local r = reaper
local dir = select(2, r.get_action_context()):match("^(.*[/\\])")
local _, project = r.EnumProjects(-1, "")
local saved = dir .. "AA-stock-saved.rpp"
local checking = project == saved
assert(checking or project == dir .. "AA-stock-test.rpp", "Open the disposable AA stock test project")
assert(r.IsProjectDirty(0) == 0 and r.GetPlayState() == 0, "Stop playback and open the saved fixture")
assert(r.CountTracks(0) == 2 and (checking or not r.file_exists(saved)), "Unexpected fixture or existing result")
local vocal = r.GetTrack(0, 0)
local log = {"REAPER " .. r.GetAppVersion()}
local function near(actual, expected, tolerance, label)
  assert(math.abs(actual - expected) <= tolerance, label .. " read " .. actual .. ", expected " .. expected)
end
local function db(gain) return 20 * math.log(gain, 10) end
for n, role in ipairs({"Vocal", "Instrumental"}) do
  local track = r.GetTrack(0, n - 1)
  local _, name = r.GetTrackName(track)
  assert(name == role and r.CountTrackMediaItems(track) == 1, "Unexpected track")
  local item = r.GetTrackMediaItem(track, 0)
  local take = r.GetActiveTake(item)
  local source = r.GetMediaItemTake_Source(take)
  local file = n == 1 and "vocal.wav" or "instrumental.flac"
  assert(r.GetMediaSourceFileName(source, "") == dir .. file and r.file_exists(dir .. file), "Nonlocal media")
  near(r.GetMediaSourceLength(source), n + 2, 1/48000, "Duration")
  near(r.GetMediaItemInfo_Value(item, "D_POSITION"), 0, 1/48000, "Start")
  local gain = db(r.GetMediaTrackInfo_Value(track, "D_VOL"))
  near(gain, n == 1 and 2.14 or 0, 0.01, "Fader")
  log[#log+1] = ("%s %s %.2f dB"):format(name, file, gain)
end
local env = assert(r.GetTrackEnvelopeByChunkName(vocal, "<VOLENV"), "Missing pre-FX volume")
local _, chunk = r.GetEnvelopeStateChunk(env, "", false)
assert(chunk:match("ACT 1") and r.CountEnvelopePoints(env) == 5, "Unexpected envelope")
for i, point in ipairs({{0,0}, {1.20,0}, {1.22,-3}, {1.39,-3}, {1.41,0}}) do
  local ok, t, v, shape = r.GetEnvelopePoint(env, i-1)
  assert(ok and shape == 0)
  near(t, point[1], 1/48000, "Point time")
  near(db(r.ScaleFromEnvelopeMode(r.GetEnvelopeScalingMode(env), v)), point[2], 0.01, "Point dB")
end
-- Resolve monotone controls against the host display. Indices alone are insufficient.
local effects = {
  {"ReaEQ", true, {{3,"Freq-Band 2",420,"Hz",0.1},{4,"Gain-Band 2",-2,"dB",0.05},{5,"BW-Band 2",1.5,"octaves",0.01}}},
  {"ReaComp", false, {{0,"Threshold",-18,"dB",0.05},{1,"Ratio",2.5,":1",0.01},{2,"Attack",18,"ms",0.05},{3,"Release",125,"ms",0.5}}}
}
assert(r.TrackFX_GetCount(vocal) == (checking and 2 or 0), "Unexpected FX count")
for k, spec in ipairs(effects) do
  local index = k - 1
  local name = "VST: " .. spec[1] .. " (Cockos)"
  if not checking then
    assert(r.TrackFX_AddByName(vocal, name, false, -1) == index, "Missing " .. name)
    r.TrackFX_SetEnabled(vocal, index, spec[2])
  end
  local _, actual = r.TrackFX_GetFXName(vocal, index, "")
  assert(actual == name and r.TrackFX_GetEnabled(vocal, index) == spec[2], "Unexpected effect or bypass")
  log[#log+1] = name .. (spec[2] and " active" or " bypassed")
  for _, param in ipairs(spec[3]) do
    local id, label, want, unit, tolerance = table.unpack(param)
    local _, field = r.TrackFX_GetParamName(vocal, index, id, "")
    assert(field == label, "Unexpected parameter " .. field)
    local function read()
      local ok, value = r.TrackFX_GetFormattedParamValue(vocal, index, id, "")
      assert(ok and tonumber(value), "Non-numeric display for " .. label)
      return tonumber(value)
    end
    if not checking then
      local lo, hi = 0, 1
      for _ = 1, 28 do
        local mid = (lo + hi) / 2
        assert(r.TrackFX_SetParamNormalized(vocal, index, id, mid))
        local got = read()
        if math.abs(got - want) <= tolerance then break end
        if got < want then lo = mid else hi = mid end
      end
    end
    near(read(), want, tolerance, label)
    log[#log+1] = ("%s %g %s normalized %.8f"):format(label, read(), unit, r.TrackFX_GetParamNormalized(vocal,index,id))
  end
end
if checking then
  assert(r.IsProjectDirty(0) == 0, "Readback changed the project")
else
  r.Main_SaveProjectEx(0, saved, 8)
  assert(r.file_exists(saved), "Save failed")
end
local file = assert(io.open(dir .. (checking and "reopened.txt" or "configured.txt"), "w"))
assert(file:write(table.concat(log, "\n"), "\n"))
assert(file:close())
r.ShowMessageBox(checking and "Readback passed" or "Saved. Move the folder and reopen the saved project.", "AA stock check", 0)
