// Build two or three anonymous excerpts. Apply attenuation in REAPER only.
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { randomInt } = require('node:crypto')
const markPrint = require('./print.cjs')
const { blank, orderedSources } = require('./listen.cjs')

function ffmpeg(args) {
  const job = spawnSync('ffmpeg',['-nostdin','-hide_banner','-nostats','-n',...args],
    { windowsHide:true, timeout:120000, encoding:'utf8' })
  if (job.error) throw job.error
  if (job.status !== 0) throw Error(job.stderr)
  return job.stderr
}

function measure(file, db) {
  const log = ffmpeg(['-i',file,'-af','volume='+db+'dB,ebur128=peak=true:framelog=verbose','-f','null','-'])
  const loudness = Number(log.match(/I:\s+([-\d.]+) LUFS/)?.[1])
  const peak = Number(log.match(/Peak:\s+([-\d.]+) dBFS/)?.[1])
  assert(Number.isFinite(loudness) && loudness > -69.9 && Number.isFinite(peak),
    'Skip this silent or ungated passage')
  return { loudness, peak }
}

function compare(args) {
  assert((args.length===5 || args.length===6) && args.every(Boolean),
    'Supply two or three aligned stereo 48 kHz WAVs, a new folder, start and exclusive end frames')
  const [out,from,to] = args.slice(-3)
  return prepare(args.slice(0,-3),[{out,start:Number(from),end:Number(to)}],false)[0]
}

compare.batch = (inputs,jobs,beforeWrite) => {
  assert(Array.isArray(inputs) && inputs.length===3 && Array.from(inputs).every(s=>typeof s==='string' && s),
    'Supply three ordered input files')
  assert(Array.isArray(jobs) && jobs.length,'Supply comparison passages')
  return prepare(inputs,jobs,true,beforeWrite)
}

function prepare(files,jobs,batch,beforeWrite) {
  const outputs = new Set()
  for (const {start,end,out} of jobs) {
    assert(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start>=0 &&
      end-start>=48000 && end-start<=48000*300, 'Choose a passage of 1 to 300 seconds')
    if (batch) {
      assert(typeof out==='string' && out,'Supply a new folder for each passage')
      const dest = path.resolve(out)
      const key = process.platform==='win32' ? dest.toLowerCase() : dest
      assert(!outputs.has(key) && !fs.existsSync(dest),'Supply a new folder for each passage')
      outputs.add(key)
    }
  }
  const inputs = files.map(file => path.resolve(file))
  const stamp = file => {
    const stat = fs.statSync(file,{bigint:true})
    if (batch) assert(stat.isFile(),'Expected a regular input file')
    const {dev,ino,size,mtimeNs,ctimeNs} = stat
    return {fileId:dev+':'+ino,version:[dev,ino,size,mtimeNs,ctimeNs].join(':')}
  }
  const initial = inputs.length===3 ? inputs.map(stamp) : null
  if (batch) assert(new Set(initial.map(s=>s.fileId)).size===3,'Supply three distinct input files')
  function unchanged() {
    if (initial) assert(inputs.every((file,i)=>stamp(file).version===initial[i].version),'Input changed during comparison')
  }
  const frames = inputs.map(input => {
    const r = spawnSync('ffprobe',['-v','error','-show_streams','-of','json',input],
      { encoding:'utf8', windowsHide:true, timeout:30000 })
    assert.equal(r.status,0,'Cannot inspect input')
    const {streams} = JSON.parse(r.stdout)
    const s = streams[0]
    assert(streams.length===1 && s.channels===2 && s.sample_rate==='48000' && s.time_base==='1/48000' &&
      s.codec_name==='pcm_f32le' && Number.isSafeInteger(s.duration_ts),'Use stereo 48 kHz float WAV prints')
    return s.duration_ts
  })
  const shortest = Math.min(...frames)
  for (const {start,end} of jobs)
    assert(start<shortest && end<=(batch ? shortest : Math.max(...frames)),'Passage outside source')
  const identity = initial && orderedSources(inputs)
  unchanged()
  if (beforeWrite) {
    beforeWrite()
    unchanged()
  }
  const results = jobs.map(job=>passage(inputs,job,batch,identity,unchanged))
  unchanged()
  return results
}

function passage(inputs,{out,start,end},batch,identity,unchanged) {
  fs.mkdirSync(out)
  const dest = name => path.resolve(out,name)
  const save = (name,data) => fs.writeFileSync(dest(name),data,{flag:'wx'})
  const labels = 'ABC'.slice(0,inputs.length).split('')
  const remaining = inputs.map((_,i) => i)
  const order = labels.map(() => remaining.splice(randomInt(remaining.length),1)[0])
  const clips = order.map((index,i) => {
    const wav = dest(labels[i]+'.wav')
    const pad = batch ? '' : ',apad=whole_len='+(end-start)
    ffmpeg(['-xerror','-i',inputs[index],'-af','atrim=start_sample='+start+':end_sample='+end+
      ',asetpts=PTS-STARTPTS'+pad,'-map_metadata','-1','-c:a','pcm_f32le',wav])
    const pcm = markPrint(wav)
    if (batch) assert(pcm.length===(end-start)*8,'Incomplete passage')
    return { wav, ...measure(wav,0) }
  })
  // Attenuate only. Lower the common target when any clip needs true-peak headroom.
  const target = Math.min(...clips.map(c => c.loudness-Math.max(0,c.peak+1)))
  const levels = clips.map(c => {
    const db = Math.min(0,Number((target-c.loudness).toFixed(2)))
    const matched = measure(c.wav,db)
    assert(matched.peak<0,'Insufficient monitoring headroom')
    return { trim_db:db, lufs:matched.loudness, true_peak_dbtp:matched.peak }
  })
  const loudness = levels.map(level => level.lufs)
  const residual = Math.max(...loudness)-Math.min(...loudness)
  assert(residual<=0.200001,'Residual exceeds 0.2 LU')
  const result = { start_frame:start, end_frame_exclusive:end, rate:48000,
    residual_lu:Number(residual.toFixed(2)) }
  if (identity) result.source_set = identity
  unchanged()
  const key = {}
  labels.forEach((label,i) => {
    result[label] = levels[i]
    key[label+'_input'] = order[i]+1
  })
  const header = 'local frames='+ (end-start)+'\nlocal trims={'+levels.map(c=>c.trim_db).join(',')+'}\n'
  save('Compare.lua',header+fs.readFileSync(path.join(__dirname,'compare.lua'),'utf8'))
  const card = blank(out,result,labels,key)
  save('reveal.json',JSON.stringify(key)+'\n')
  save('rating.json',JSON.stringify(card,null,2)+'\n')
  save('monitor.json',JSON.stringify(result,null,2)+'\n')
  const {source_set,...summary} = result
  return summary
}
module.exports = compare
if (require.main === module) {
  try { console.log(JSON.stringify(compare(process.argv.slice(2)))) }
  catch (e) { console.error(e.message); process.exitCode=1 }
}
