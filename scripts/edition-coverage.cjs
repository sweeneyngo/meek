// One anonymous group per release. Keep every requested window, including
// failures, without retaining the edition command's measurements or errors.
const fs=require('node:fs')
const path=require('node:path')
const {parseArgs}=require('node:util')
const {spawnSync}=require('node:child_process')
// JSON.parse silently keeps the last duplicate. In valid JSON each colon outside a quoted string is one object member,
// even for escaped keys.
const members=json=>json.replace(/"(?:[^"\\]|\\.)*"/g,'').split(':').length-1
function parseEvidence(text,message) {
  const value=JSON.parse(text)
  if (members(text)!==members(JSON.stringify(value))) throw Error(message)
  return value
}

function localPath(file,cwd) {
  const stripped=process.platform==='win32'?file.replace(/^[a-z]:[\\/]/i,''):file
  if(!file.trim() || /^[\\/]{2}|[:\0\r\n]/.test(stripped) || file.split(/[\\/]/).includes('..')) throw Error()
  const name=path.resolve(cwd,file)
  let current=path.parse(name).root
  if(name===current || /^[\\/]{2}/.test(current)) throw Error()
  for(const part of name.slice(current.length).split(path.sep)) {
    current=path.join(current,part)
    if(fs.lstatSync(current,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error()
  }
  return name
}

function readManifest(file) {
  const name=localPath(file,process.cwd())
  const info=fs.lstatSync(name)
  if(!info.isFile() || info.nlink!==1 || info.size>65536) throw Error()
  const songs=parseEvidence(fs.readFileSync(name,'utf8').replace(/^\uFEFF/,''),'Duplicate field')
  return {songs,cwd:path.dirname(name)}
}

// Reject repeated paths and hard links before the first comparison. A missing
// file still gets an independent failed outcome for every requested window.
function inputIdentity(file,cwd) {
  const name=localPath(file,cwd)
  const info=fs.lstatSync(name,{bigint:true,throwIfNoEntry:false})
  if(!info) return process.platform==='win32'?name.toLowerCase():name
  if(!info.isFile()) throw Error()
  return String(info.dev)+':'+info.ino
}

const reviews=['timing_review','aligned_timing_review','aligned_audio_unavailable']
const fields=['low_mid_db','high_db','side_db','dynamics_db']
function outcome(song,start,invoke) {
  const failed={status:'failed'}
  if(!Number.isFinite(start) || start<0 || start+15>86400) return failed
  try {
    const p=invoke(song,start)
    if(p.error || p.signal || p.status!==0) return failed
    const r=JSON.parse(p.stdout)
    if(r.ok!==true || r.version!==1) return failed
    const m=r.metrics
    if(r.status==='withheld' && m===null && reviews.includes(r.reason)) return {status:r.reason}
    if(r.status==='measured' && [44100,48000].includes(r.sample_rate) &&
       Number.isInteger(r.lag_frames) && Math.abs(r.lag_frames)<=r.sample_rate &&
       r.aligned_lag_frames===0 && fields.every(k=>
         [m.mix[k],m.backing[k],m.mix_minus_backing[k]].every(Number.isFinite) &&
         Math.round(1000*(m.mix[k]-m.backing[k]))/1000===m.mix_minus_backing[k]))
      return {status:'measured',lagSeconds:r.lag_frames/r.sample_rate}
  } catch { /* Never forward a child error, path or unexpected response. */ }
  return failed
}

function counts(outcomes) {
  const requested=outcomes.length
  const measured=outcomes.filter(x=>x==='measured').length
  const failed=outcomes.filter(x=>x==='failed').length
  return {requested,measured,withheld:requested-measured-failed,failed,coverage:measured/requested}
}

function pairedOutcome({file,second_file,backing},start,invoke) {
  const a=outcome({file,backing},start,invoke)
  const b=outcome({file:second_file,backing},start,invoke)
  const both=a.status==='measured' && b.status==='measured'
  return {first:a.status,second:b.status,lag_disagreement:both?a.lagSeconds!==b.lagSeconds:null}
}

function pairedCounts(outcomes) {
  const requested=outcomes.length
  let both=0,only_first=0,only_second=0,neither=0
  let failed=0,first_failed=0,second_failed=0,lag_disagreements=0
  for(const {first,second,lag_disagreement} of outcomes) {
    if(first==='measured' && second==='measured') both++
    else if(first==='measured') only_first++
    else if(second==='measured') only_second++
    else neither++
    if(first==='failed' || second==='failed') failed++
    if(first==='failed') first_failed++
    if(second==='failed') second_failed++
    if(lag_disagreement) lag_disagreements++
  }
  return {requested,both,only_first,only_second,neither,failed,first_failed,second_failed,
    lag_disagreements,coverage:both/requested}
}

function coverage(manifest,invoke,{paired=false,cwd=process.cwd()}={}) {
  // Validate the entire schedule before starting any audio reads.
  if(!Array.isArray(manifest) || !manifest.length || manifest.length>64) throw Error()
  let requested=0
  for(const row of manifest) {
    if(!row || !Array.isArray(row.starts) || !row.starts.length) throw Error()
    const files=paired?[row.file,row.second_file,row.backing]:[row.file,row.backing]
    if(Object.keys(row).length!==files.length+1 || !files.every(s=>typeof s==='string' && s.trim())) throw Error()
    if(paired && new Set(files.map(s=>inputIdentity(s,cwd))).size!==3) throw Error()
    requested+=row.starts.length
    if(requested>64) throw Error()
  }
  const summarize=paired?pairedCounts:counts
  const songs=manifest.map(row=>{
    const outcomes=row.starts.map(start=>paired?pairedOutcome(row,start,invoke):outcome(row,start,invoke).status)
    return {...summarize(outcomes),outcomes}
  })
  const total=summarize(songs.flatMap(s=>s.outcomes))
  return {ok:total.failed===0,version:1,...(paired?{paired:true}:{}),total,songs}
}

function main() {
  const options={manifest:{type:'string'},'confirm-edition':{type:'boolean'},paired:{type:'boolean'}}
  const {values,tokens}=parseArgs({options,tokens:true})
  const paired=values.paired===true
  if(tokens.length!==(paired?3:2) || !values.manifest || !values['confirm-edition']) throw Error()
  const {songs,cwd}=readManifest(values.manifest)
  return coverage(songs,({file,backing},start)=>spawnSync(process.execPath,[
    path.join(__dirname,'reference.cjs'),'edition','--confirm-edition',
    '--file='+file,'--backing='+backing,'--start='+start,'--end='+(start+15)
  ],{cwd,encoding:'utf8',timeout:90000,maxBuffer:65536,windowsHide:true}),{paired,cwd})
}

module.exports={coverage}
if(require.main===module) {
  try {
    const report=main()
    console.log(JSON.stringify(report))
    if(!report.ok) process.exitCode=1
  } catch {
    console.log(JSON.stringify({ok:false,error:'Check --manifest FILE, --confirm-edition and the private window list.'}))
    process.exitCode=1
  }
}
