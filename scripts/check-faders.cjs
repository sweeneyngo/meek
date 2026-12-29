// Generated balance session. No playback or renders. Use a dedicated Windows test profile.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {expectations,launch,run} = require('./preview.cjs')
assert.equal(process.argv.length,5,'Supply meek.exe, test reaper.ini and a new folder')
const [cli,profile,root] = process.argv.slice(2).map(x=>path.resolve(x))
fs.mkdirSync(root)
const dir = path.join(root,'session')
const file = name=>path.join(dir,name)
const json = name=>JSON.parse(fs.readFileSync(file(name),'utf8'))
function tone(name,level,hz) {
  const wav = path.join(root,name+'.wav')
  run('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi','-i',
    'aevalsrc='+level+'*sin(2*PI*'+hz+'*t):s=48000:d=4','-c:a','pcm_f32le',wav])
  return wav
}
const report = JSON.parse(run(cli,['prepare','--vocal',tone('lead',0.08,500),
  '--inst',tone('bed',0.1,520),'--out',dir,'--json']))
const spec = expectations(report,json('manifest.json'))
assert.equal(spec.entry,'Meek')
assert.deepEqual(report.plan.rides,[])
const {vocal_db:v,instrumental_db:b} = report.plan
assert(v-b>1 && v-b<2.25,'Expected a nonzero baseline balance')

// preview.lua reopens the imported project and writes snapshot 1 before this hook.
const hook = String.raw`
  local bed=r.GetTrack(0,1)
  local function save(i,delta)
    near(r.GetMediaTrackInfo_Value(vocal,"D_VOL"),10^((gain[1]-3+delta)/20))
    near(r.GetMediaTrackInfo_Value(bed,"D_VOL"),10^((gain[2]-3)/20))
    proxy.ShowMessageBox=function(msg) assert(msg=="Wrote snapshot-"..i..".json",msg) end
    assert(loadfile(capture,"t",setmetatable({reaper=proxy},{__index=_G})))()
  end
  local function set(t,key,x) assert(r.SetMediaTrackInfo_Value(t,key,x)) end
  set(vocal,"D_VOL",10^((gain[1]-3)/20))
  set(bed,"D_VOL",10^((gain[2]-3)/20))
  save(2,0)
  local adjusted=10^((gain[1]-2.5)/20)
  set(vocal,"D_VOL",adjusted)
  save(3,0.5)
  local adjustedFile=dir.."Adjusted.rpp"
  assert(not r.file_exists(adjustedFile))
  r.Main_SaveProjectEx(0,adjustedFile,8)
  assert(r.file_exists(adjustedFile))
  set(bed,"B_MUTE",1)
  near(r.GetMediaTrackInfo_Value(bed,"B_MUTE"),1)
  save(4,0.5)
  set(bed,"B_MUTE",0)
  save(5,0.5)

  local function toggle(t,kind)
    local section=r.SectionFromUniqueID(0)
    local action
    for i=0,50000 do
      local id,label=r.kbd_enumerateActions(section,i)
      if not id or id==0 then break end
      if label=="Track: Toggle track "..kind.." envelope visible" then action=id;break end
    end
    assert(action,"Cannot confirm English track "..kind.." action")
    r.SetOnlyTrackSelected(t)
    r.Main_OnCommand(action,0)
  end
  set(bed,"I_SOLO",1)
  assert(r.GetMediaTrackInfo_Value(bed,"I_SOLO")>0)
  save(6,0.5)
  set(bed,"I_SOLO",0)
  proxy.GetPlayState=function() return 1 end -- Simulate a running transport without playback.
  save(7,0.5)
  proxy.GetPlayState=nil
  save(8,0.5)

  toggle(vocal,"volume")
  local volume=assert(r.GetTrackEnvelopeByChunkName(vocal,"<VOLENV2"),"Missing post-FX Volume envelope")
  assert(select(2,r.GetEnvelopeStateChunk(volume,"")):match("ACT 1"))
  local mode=r.GetEnvelopeScalingMode(volume)
  for i=1,2 do
    assert(r.InsertEnvelopePoint(volume,i,r.ScaleToEnvelopeMode(mode,1/i),0,0,false,true))
  end
  r.Envelope_SortPoints(volume)
  assert(r.CountEnvelopePoints(volume)>=2)
  set(vocal,"D_VOL",adjusted)
  save(9,0.5)

  toggle(bed,"mute")
  local mute=assert(r.GetTrackEnvelopeByChunkName(bed,"<MUTEENV"))
  assert(select(2,r.GetEnvelopeStateChunk(mute,"",false)):match("ACT 1"))
  save(10,0.5)

  -- Restore the static faders before testing unrelated edits.
  r.Main_openProject("noprompt:"..adjustedFile)
  vocal,bed=r.GetTrack(0,0),r.GetTrack(0,1)
  toggle(vocal,"pre-FX volume")
  local pre=assert(r.GetTrackEnvelopeByChunkName(vocal,"<VOLENV"))
  assert(select(2,r.GetEnvelopeStateChunk(pre,"",false)):match("ACT 1"))
  local cut=r.ScaleToEnvelopeMode(r.GetEnvelopeScalingMode(pre),10^(-2/20))
  assert(r.InsertEnvelopePoint(pre,2,cut,0,0,false,false))
  save(11,0.5)

  local slot=r.TrackFX_AddByName(bed,"VST: ReaEQ (Cockos)",false,-1)
  assert(slot==0 and r.TrackFX_GetCount(bed)==1)
  local ok,id=r.TrackFX_GetNamedConfigParm(bed,slot,"fx_ident")
  local expected=(r.GetExePath().."/Plugins/FX/ReaEQ.dll"):lower():gsub("\\","/")
  assert(ok and id:lower():gsub("\\","/"):match("^(.-)<")==expected)
  save(12,0.5)
`
const base = fs.readFileSync(path.join(__dirname,'preview.lua'),'utf8').replace(/\r\n/g,'\n')
const end = '\nend\n\nlocal ok,err'
assert.equal(base.split(end).length,2)
fs.writeFileSync(file('inspect.lua'),spec.header+base.replace(end,()=>hook+end),{flag:'wx'})
launch(dir,profile,'inspect')
assert.equal(fs.readFileSync(file('host.txt'),'utf8'),'7.76/x64 OK')
const near = (a,b)=>assert(Number.isFinite(a) && Math.abs(a-b)<0.001,a+' vs '+b)
for (let i=1;i<=12;i++) {
  const name = 'snapshot-'+i+'.json'
  const shot = json(name)
  const state = JSON.parse(run(cli,['retained','--bundle',dir,'--snapshot',file(name)]))
  const common = i===1 ? 0 : -3, delta = i>=3 ? 0.5 : 0
  near(shot.vocal.db,v+common+delta)
  near(shot.instrumental.db,b+common)
  const leadStatic = ![7,9,10].includes(i)
  const backingStatic = ![4,6,7,10].includes(i)
  assert.equal(shot.vocal.static_fader,leadStatic)
  assert.equal(shot.instrumental.static_fader,backingStatic)
  assert.equal(shot.instrumental.fx_count,i===12?1:0)
  assert.equal(shot.vocal.fx_count,0)
  assert.deepEqual(state.edit_context,{
    vocal_pre_fx:i>=11?'changed':'matched',instrumental_pre_fx:'matched',
    vocal_return_fx:'matched',instrumental_fx:i===12?'changed':'matched'
  })
  const balance = state.fader_balance
  if (!leadStatic || !backingStatic) assert.equal(balance,null)
  else {
    near(balance.planned_db,v-b)
    near(balance.measured_db,v-b+delta)
    near(balance.delta_db,delta)
  }
  console.log(JSON.stringify({snapshot:i,balance}))
}
