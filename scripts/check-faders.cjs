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
const report = JSON.parse(run(cli,['prepare','--light','--vocal',tone('lead',0.08,500),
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

  local function action(labelWanted,take)
    local section=r.SectionFromUniqueID(0)
    for i=0,50000 do
      local id,label=r.kbd_enumerateActions(section,i)
      if not id or id==0 then break end
      if label==labelWanted or (take and label:lower():match(labelWanted.."$")) then
        r.Main_OnCommand(id,0)
        return
      end
    end
    error("Cannot confirm English action: "..labelWanted)
  end
  local function toggle(t,kind)
    r.SetOnlyTrackSelected(t)
    action("Track: Toggle track "..kind.." envelope visible")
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
  local function reopen(path)
    r.Main_openProject("noprompt:"..path)
    vocal,bed=r.GetTrack(0,0),r.GetTrack(0,1)
  end
  reopen(adjustedFile)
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

  local function roundtrip(i,edit)
    reopen(adjustedFile)
    for j,t in ipairs({vocal,bed}) do
      local item=assert(r.GetTrackMediaItem(t,0))
      edit(j,t,item,assert(r.GetActiveTake(item)))
    end
    save(i,0.5)
    local target=dir.."Media"..i..".rpp"
    assert(not r.file_exists(target))
    r.Main_SaveProjectEx(0,target,8)
    assert(r.file_exists(target))
    reopen(target)
    save(i+1,0.5)
  end
  roundtrip(13,function(j,t,item,take)
    local sign=j==1 and 1 or -1
    assert(r.SetMediaItemInfo_Value(item,"D_VOL",10^(-.5*sign/20)))
    assert(r.SetMediaItemTakeInfo_Value(take,"D_VOL",10^(.25*sign/20)))
    set(t,"D_PAN",.15*sign)
    assert(r.SetMediaItemTakeInfo_Value(take,"D_PAN",-.2*sign))
  end)
  roundtrip(15,function(j,t,item,take)
    toggle(t,j==1 and "pan" or "pre-FX pan")
    local pan=assert(r.GetTrackEnvelopeByChunkName(t,j==1 and "<PANENV2" or "<PANENV"))
    assert(r.InsertEnvelopePoint(pan,1,.75,0,0,false,false))
    r.SelectAllMediaItems(0,false)
    r.SetMediaItemSelected(item,true)
    action("toggle take "..(j==1 and "volume" or "pan").." envelope",true)
    local e=assert(r.GetTakeEnvelope(take,0))
    assert(r.InsertEnvelopePoint(e,1,.65,0,0,false,false))
  end)
  for muted=1,2 do
    roundtrip(15+2*muted,function(j,t,item,take)
      if j==muted then assert(r.SetMediaItemInfo_Value(item,"B_MUTE",1));return end
      assert(r.TakeFX_AddByName(take,"VST: ReaEQ (Cockos)",-1)==0)
      local valid,fx=r.TakeFX_GetNamedConfigParm(take,0,"fx_ident")
      assert(valid and fx:lower():gsub("\\","/"):match("^(.-)<")==expected)
    end)
  end
  reopen(adjustedFile)
  assert(r.SplitMediaItem(r.GetTrackMediaItem(vocal,0),1.5))
  save(21,0.5)
  assert(r.AddTakeToMediaItem(r.GetTrackMediaItem(bed,0)))
  save(22,0.5)
  reopen(adjustedFile)
  save(23,0.5)
  -- Keep both faders steady. Geometry must survive a save and reopen.
  roundtrip(24,function(j,t,item,take)
    if j==1 then
      assert(r.SetMediaItemInfo_Value(item,"D_POSITION",1/48000))
      assert(r.SetMediaItemInfo_Value(item,"D_LENGTH",4-1/48000))
    else
      assert(r.SetMediaItemTakeInfo_Value(take,"D_STARTOFFS",1/48000))
      assert(r.SetMediaItemTakeInfo_Value(take,"D_PLAYRATE",0.99))
    end
  end)
  roundtrip(26,function(j,t,item,take)
    if j==1 then
      local src=assert(r.PCM_Source_CreateFromFile(dir.."instrumental.wav"))
      assert(r.SetMediaItemTake_Source(take,src))
    end
  end)
`
const base = fs.readFileSync(path.join(__dirname,'preview.lua'),'utf8').replace(/\r\n/g,'\n')
const end = '\nend\n\nlocal ok,err'
assert.equal(base.split(end).length,2)
fs.writeFileSync(file('inspect.lua'),spec.header+base.replace(end,()=>hook+end),{flag:'wx'})
launch(dir,profile,'inspect')
assert.equal(fs.readFileSync(file('host.txt'),'utf8'),'7.76/x64 OK')
const near = (a,b)=>assert(Number.isFinite(a) && Math.abs(a-b)<0.001,a+' vs '+b)
const defaults={item_gain:1,take_gain:1,track_pan:0,take_pan:0,item_muted:false,
  pan_automation:false,take_envelopes:0,take_fx:0}
function media(i,track,sign) {
  if (i===22 || (i===21 && sign===1)) {
    assert.equal(track.media,null)
    return {status:'unknown',changes:null}
  }
  let changes={}
  if (i===13 || i===14) {
    changes={item_gain:10**(-.5*sign/20),take_gain:10**(.25*sign/20),track_pan:.15*sign,take_pan:-.2*sign}
    for (const key of ['item_gain','take_gain']) {
      assert(Math.abs(track.media[key]/changes[key]-1)<=1e-6,key)
      changes[key]=track.media[key] // Project save rounds linear gains to six decimals.
    }
  } else if (i===15 || i===16) changes={pan_automation:true,take_envelopes:1}
  else if (i>=17 && i<=20) changes=(i<=18)===(sign===1)?{item_muted:true}:{take_fx:1}
  assert.deepEqual(track.media,{...defaults,...changes})
  return {status:Object.keys(changes).length?'changed':'matched',changes}
}
const captures=new Set()
for (let i=1;i<=27;i++) {
  const name = 'snapshot-'+i+'.json'
  const shot = json(name)
  const state = JSON.parse(run(cli,['retained','--bundle',dir,'--snapshot',file(name)]))
  assert(shot.capture && Number.isSafeInteger(shot.capture.unix_s) && shot.capture.unix_s>0)
  assert(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(shot.capture.id))
  assert(!captures.has(shot.capture.id),'Snapshot writer reused a capture')
  captures.add(shot.capture.id)
  assert(state.capture?.id===shot.capture.id && state.capture.unix_s===shot.capture.unix_s)
  const common = i===1 ? 0 : -3, delta = i>=3 ? 0.5 : 0
  near(shot.vocal.db,v+common+delta)
  near(shot.instrumental.db,b+common)
  const leadStatic = ![7,9,10].includes(i)
  const backingStatic = ![4,6,7,10].includes(i)
  assert.equal(shot.vocal.static_fader,leadStatic)
  assert.equal(shot.instrumental.static_fader,backingStatic)
  const volume = i===9 || i===10
  assert.equal(shot.vocal.post_fx_volume,volume)
  assert.equal(shot.instrumental.post_fx_volume,false)
  assert.equal(shot.instrumental.fx_count,i===12?1:0)
  assert.equal(shot.vocal.fx_count,0)
  assert.deepEqual(state.edit_context,{
    vocal_media:media(i,shot.vocal,1),instrumental_media:media(i,shot.instrumental,-1),
    vocal_pre_fx:i===11||i===12?'changed':'matched',instrumental_pre_fx:'matched',
    vocal_post_fx:volume?'changed':'matched',instrumental_post_fx:'matched',
    vocal_return_fx:'matched',instrumental_fx:i===12?'changed':'matched'
  })
  for (const role of ['vocal','instrumental']) {
    const lead = role==='vocal'
    const ambiguous = i===22 || (i===21 && lead)
    const changed = i===24 || i===25 ? (lead ? ['position','length'] : ['offset','playrate']) :
      i>=26 && lead ? ['source_path'] : []
    const keys = ['position','length','offset','playrate','source_path']
    const expected = keys.map(k=>[k,ambiguous?'unknown':changed.includes(k)?'changed':'matched'])
    assert.deepEqual(state.item_placement[role],Object.fromEntries(expected),'placement '+i+' '+role)
    assert.equal(shot[role].placement===null,ambiguous)
  }
  assert(!/vocal\.wav|instrumental\.wav/i.test(JSON.stringify(shot)))
  const balance = state.fader_balance
  if (!leadStatic || !backingStatic) assert.equal(balance,null)
  else {
    near(balance.planned_db,v-b)
    near(balance.measured_db,v-b+delta)
    near(balance.delta_db,delta)
  }
  console.log(JSON.stringify({snapshot:i,balance}))
}
