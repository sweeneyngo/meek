// Generated 48 kHz send controls. "-" in place of a profile runs only the planner.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const [meek,ini,folder] = process.argv.slice(2)
assert(meek && ini && folder, 'Supply meek.exe, test reaper.ini or -, and a new directory')
const root = path.resolve(folder)
fs.mkdirSync(root)
const file = name => path.join(root,name)
const write = (name,s) => fs.writeFileSync(file(name),s,{flag:'wx'})
const read = name => fs.readFileSync(file(name),'utf8')
const rate = 48000
const run = (exe,args) => execFileSync(exe,args,{windowsHide:true,timeout:30000,encoding:'utf8'})
function make(name,expr) {
  run('ffmpeg',['-nostdin','-n','-v','error','-f','lavfi','-i',
    'aevalsrc='+expr.replaceAll(',','\\,')+':s=48000:d=8','-threads','1','-c:a','pcm_f32le',file(name)])
}
const bed = '0.04*sin(2*PI*800*t)'
make('bed.wav',bed+'|'+bed)
make('lead.wav','0.04*sin(2*PI*1000*t)*clip(min(mod(t,1)-0.10,0.55-mod(t,1))*200,0,1)')
function plan(bpm) {
  const args = ['--vocal',file('lead.wav'),'--inst',file('bed.wav'),'--space','--bpm',String(bpm)]
  const report = JSON.parse(run(meek,['prepare',...args,'--inspect','--json']))
  assert.deepEqual(report.plan.rides,[])
  assert.deepEqual(report.foundation.stages,[])
  assert.equal(report.space.policy,'adaptive')
  assert.equal(report.space.mode,'post_fader')
  assert.equal(report.space.wet_only,true)
  assert.equal(report.space.evidence.tested_starts,7)
  return {args,report}
}
// 750 ms places the repeat across every new entry. 250 ms leaves them clear.
const crowded = plan(40).report.space
assert.equal(crowded.evidence.overlapping_starts,7)
assert.equal(crowded.evidence.reason,'echo_overlaps_entries')
assert.deepEqual(crowded.returns.map(r=>r.effect),['ReaVerbate'])
const {args,report} = plan(120)
// A withheld tap and a clear tap both lack a specific collision to audition.
assert.equal(crowded.evidence.echo_entry,null)
assert.equal(report.space.evidence.echo_entry,null)
const pause=report.space.evidence.room_gap
assert.deepEqual(pause,crowded.evidence.room_gap)
assert.equal(pause.start,report.plan.phrases[0][1])
assert.equal(pause.start-pause.source_start,rate/10)
assert.equal(pause.end-pause.start,rate/10)
const routes = report.space.returns
assert.equal(report.space.evidence.overlapping_starts,0)
assert.deepEqual(routes.map(r=>r.effect),['ReaVerbate','ReaDelay'])
// Generated notes stop dead, so they get the full extra for a dry recording.
assert.deepEqual(routes.map(r=>r.send_db),[-12,-20])
const tap = routes[1].controls.find(c=>c.label==='1: Length (time)').value
assert.equal(tap,250)
if (ini==='-') {
  console.log(JSON.stringify({crowded:crowded.evidence,clear:report.space.evidence,tap}))
  process.exit(0)
}

const { preview, launch, renderCopy } = require('./preview.cjs')
const profile = fs.realpathSync(ini)
preview(['--meek',meek,'--profile',profile,...args,'--out',file('on')])
const verified = JSON.parse(read('on/verified.json'))
assert(verified.passed && verified.frames===13*rate)
assert.deepEqual(verified.processing.stages.map(s=>[s.effect,s.status,s.routing.routed,
  s.routing.planned_send_db]),routes.map(r=>[r.effect,'confirmed',true,r.send_db]))

// Use the normal enabled checks first. Then change send mutes and only the
// vocal fader on scratch copies. Bypassing the return FX could add dry audio.
const dir = file('copies')
fs.mkdirSync(dir)
for (const name of ['vocal.wav','instrumental.wav','Open Space.lua','Snapshot.lua']) {
  fs.copyFileSync(file('on/session/'+name),path.join(dir,name),fs.constants.COPYFILE_EXCL)
}
const variants = [
  ['direct',1,1,1],['room',0,1,1],['echo',1,0,1],
  ['roomHalf',0,1,0.5],['echoHalf',1,0,0.5]
]
const hook = '\nend\n\nlocal ok,err'
const inspect = read('on/session/inspect.lua').replace(/\r\n/g,'\n')
assert(inspect.includes(hook))
const controls = `
  assert(#sends==2 and r.TrackFX_GetCount(vocal)==0)
  local tap=r.GetTrack(0,3)
  local original=r.TrackFX_GetParamNormalized(tap,0,10)
  local function record(i)
    proxy.ShowMessageBox=function(msg) assert(msg=="Wrote snapshot-"..i..".json",msg) end
    assert(loadfile(dir.."Snapshot.lua","t",setmetatable({reaper=proxy},{__index=_G})))()
  end
  assert(r.TrackFX_SetParamNormalized(tap,0,10,0.75))
  record(2)
  assert(r.TrackFX_SetParamNormalized(tap,0,10,original))
  -- A different count could be an extra tap. Leave the actual project intact.
  proxy.TrackFX_GetNumParams=function(t,k)
    if t==tap and k==0 then return 16 end
    return r.TrackFX_GetNumParams(t,k)
  end
  proxy.TrackFX_GetFormattedParamValue=function(t,k,i,...)
    if t==tap and k==0 and i==15 then return false,"" end
    return r.TrackFX_GetFormattedParamValue(t,k,i,...)
  end
  record(3)
  proxy.TrackFX_GetNumParams=nil
  proxy.TrackFX_GetFormattedParamValue=nil
  record(4)
  assert(r.SetMediaTrackInfo_Value(tap,"D_VOL",0.5))
  record(5)
  assert(r.SetMediaTrackInfo_Value(tap,"D_VOL",1))
  record(6)
  local level=r.GetMediaTrackInfo_Value(vocal,"D_VOL")
  for _,case in ipairs({${variants.map(v=>'{'+JSON.stringify(v).slice(1,-1)+'}').join(',')}}) do
    local name,room,echo,scale=table.unpack(case)
    local target=dir..name..".rpp"
    assert(not r.file_exists(target))
    local v=r.GetTrack(0,0)
    assert(r.SetMediaTrackInfo_Value(v,"D_VOL",level*scale))
    assert(r.SetTrackSendInfo_Value(v,0,0,"B_MUTE",room))
    assert(r.SetTrackSendInfo_Value(v,0,1,"B_MUTE",echo))
    r.Main_SaveProjectEx(0,target,8)
    assert(r.file_exists(target))
    r.Main_openProject("noprompt:"..target)
    v=r.GetTrack(0,0)
    near(r.GetMediaTrackInfo_Value(v,"D_VOL"),level*scale)
    assert(r.GetTrackNumSends(v,0)==2)
    for i,mute in ipairs({room,echo}) do
      local function send(key) return r.GetTrackSendInfo_Value(v,0,i-1,key) end
      near(send("B_MUTE"),mute)
      near(send("I_SENDMODE"),0)
      near(send("D_VOL"),10^(sends[i]/20))
      assert(send("P_DESTTRACK")==r.GetTrack(0,i+1))
    end
  end`
write('copies/inspect.lua',inspect.replace(hook,controls+hook))
launch(dir,profile,'inspect')
const receipt = read('copies/host.txt')
assert.equal(receipt,'7.76/x64 OK')
for (const i of [2,3,4,5,6]) {
  if (i===2) {
    const raw = JSON.parse(read('copies/snapshot-2.json'))
    assert.notEqual(raw.native.find(f=>f.track==='Vocal Echo').controls[10],0)
  }
  const state = JSON.parse(run(meek,['retained','--bundle',file('on/session'),'--snapshot',file('copies/snapshot-'+i+'.json')]))
  assert.deepEqual(state.fx.stages.map(s=>s.status),['confirmed',i===4||i===6?'confirmed':'unavailable'])
}
function samples(name,n) {
  const b = execFileSync('ffmpeg',['-nostdin','-v','error','-i',file(name),'-f','f32le','-'],
    {maxBuffer:8*1024*1024,windowsHide:true,timeout:30000})
  assert.equal(b.length,n*4)
  return new Float32Array(b.buffer,b.byteOffset,n)
}
const input = samples('lead.wav',8*rate)
const n = 2*verified.frames
const both = samples('on/vocal.wav',n)
const prints = {}
for (const [name] of variants) {
  const dest = file(name)
  fs.mkdirSync(dest)
  const template = read('copies/'+name+'.rpp')
  write('copies/vocal.rpp',renderCopy(template,'vocal',dest,{frames:verified.frames,tracks:4},receipt))
  launch(dir,profile,'vocal')
  fs.renameSync(file('copies/vocal.rpp'),file('copies/'+name+'-render.rpp'))
  prints[name] = samples(name+'/vocal.wav',n)
}
const {direct,room,echo,roomHalf,echoHalf} = prints
const fader = 10**(report.plan.vocal_db/20)
let peak=0, dryError=0, sumError=0, directPower=0
for (let i=0;i<n;++i) {
  const d = direct[i]
  peak = Math.max(peak,Math.abs(d),Math.abs(both[i]),Math.abs(room[i]),
    Math.abs(echo[i]),Math.abs(roomHalf[i]),Math.abs(echoHalf[i]))
  dryError = Math.max(dryError,Math.abs(d-(input[i>>1]??0)*fader))
  sumError = Math.max(sumError,Math.abs(both[i]-room[i]-echo[i]+d))
  directPower += d*d
}
function onset(x) {
  let max=0
  for (let i=0;i<n;++i) max=Math.max(max,Math.abs(x[i]))
  assert(max>1e-5,'No measurable signal')
  return Math.floor(x.findIndex(v=>Math.abs(v)>=max*0.001)/2)
}
const start = onset(direct)
function measure(full,half) {
  const wet = new Float32Array(n)
  let power=0, reducedPower=0, error=0, tail=0, entryPower=0, entryDry=0
  for (let i=0;i<n;++i) {
    wet[i] = full[i]-direct[i]
    const reduced = half[i]-0.5*direct[i]
    // First 80 ms of entries 2–8. Report the wet contribution relative
    // to the vocal, excluding the first entry which has no previous phrase.
    const frame = i>>1
    if (frame>=rate && frame<8*rate && frame%rate>=0.1*rate && frame%rate<0.18*rate) {
      entryPower += wet[i]**2
      entryDry += direct[i]**2
    }
    power += wet[i]**2
    reducedPower += reduced**2
    error = Math.max(error,Math.abs(reduced-0.5*wet[i]))
    if (i>=n-2*rate) tail = Math.max(tail,Math.abs(wet[i]))
  }
  // Compare the mono fold-down against the mean stereo power. Measure
  // tail length above -60 dB relative to each isolated return's own peak.
  let monoPower=0, maximum=0
  for (let i=0;i<n;i+=2) {
    monoPower += (wet[i]+wet[i+1])**2/2
    maximum = Math.max(maximum,Math.abs(wet[i]),Math.abs(wet[i+1]))
  }
  const end = Math.floor(wet.findLastIndex(v=>Math.abs(v)>=maximum*0.001)/2)
  const tail_ms = 1000*(end/rate-7.55)
  const mono_db = 10*Math.log10(monoPower/power)
  const entry_db = entryPower>0 && entryDry>0 ? 10*Math.log10(entryPower/entryDry) : null
  return {relative_db:10*Math.log10(power/directPower),entry_db,tail_ms,mono_db,half_change_db:10*Math.log10(reducedPower/power),
    half_error:error,onset_ms:1000*(onset(wet)-start)/rate,tail_peak:tail}
}
// The 100 ms dry-input cue should land on a gap with a measurable isolated room tail.
let gapPower=0
for (let j=pause.start*2; j<pause.end*2; j++) {
  assert(Math.abs(direct[j])<1e-5)
  gapPower+=(room[j]-direct[j])**2
}
assert(gapPower>1e-10,'Missing room in the marked pause')
const evidence = {host:verified.host,peak,dry_error:dryError,sum_error:sumError,
  room:measure(room,roomHalf),echo:measure(echo,echoHalf)}
write('returns.json',JSON.stringify(evidence,null,2)+'\n')
console.log(JSON.stringify(evidence))
assert(peak<1 && dryError<=1e-5 && sumError<=1e-5,'Mute or summation mismatch, or clipping')
for (const m of [evidence.room,evidence.echo]) {
  assert(Number.isFinite(m.mono_db) && m.tail_ms>0,'Missing mono return or decay')
  assert(m.tail_peak<=1e-5 && m.onset_ms>=20,'Dry leakage or unfinished tail')
  assert(m.half_error<=1e-5 && Math.abs(m.half_change_db-20*Math.log10(0.5))<0.01,
    'Return did not follow vocal fader')
}
assert(Math.abs(evidence.echo.onset_ms-tap)<=1,'Unexpected first echo arrival')
