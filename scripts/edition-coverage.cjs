// One anonymous group per release. Keep every requested window, including
// failures, without retaining the edition command's measurements or errors.
const fs=require('node:fs')
const path=require('node:path')
const {parseArgs}=require('node:util')
const {spawnSync}=require('node:child_process')
const {parseEvidence}=require('./listen.cjs')

function readManifest(file) {
  const stripped=process.platform==='win32'?file.replace(/^[a-z]:[\\/]/i,''):file
  if(!file.trim() || /^[\\/]{2}|[:\0\r\n]/.test(stripped) || file.split(/[\\/]/).includes('..')) throw Error()
  const name=path.resolve(file)
  let current=path.parse(name).root
  if(/^[\\/]{2}/.test(current)) throw Error()
  for(const part of name.slice(current.length).split(path.sep)) {
    current=path.join(current,part)
    if(fs.lstatSync(current).isSymbolicLink()) throw Error()
  }
  const info=fs.lstatSync(name)
  if(!info.isFile() || info.nlink!==1 || info.size>65536) throw Error()
  const songs=parseEvidence(fs.readFileSync(name,'utf8').replace(/^\uFEFF/,''),'Duplicate field')
  return {songs,cwd:path.dirname(name)}
}

const reviews=['timing_review','aligned_timing_review','aligned_audio_unavailable']
const fields=['low_mid_db','high_db','side_db','dynamics_db']
function outcome(song,start,invoke) {
  if(!Number.isFinite(start)) return 'failed'
  try {
    const p=invoke(song,start)
    if(p.error || p.signal || p.status!==0) return 'failed'
    const r=JSON.parse(p.stdout)
    if(r.ok!==true || r.version!==1) return 'failed'
    const m=r.metrics
    if(r.status==='withheld' && m===null && reviews.includes(r.reason)) return r.reason
    if(r.status==='measured' && [44100,48000].includes(r.sample_rate) &&
       Number.isInteger(r.lag_frames) && Math.abs(r.lag_frames)<=r.sample_rate &&
       r.aligned_lag_frames===0 && fields.every(k=>
         [m.mix[k],m.backing[k],m.mix_minus_backing[k]].every(Number.isFinite) &&
         Math.round(1000*(m.mix[k]-m.backing[k]))/1000===m.mix_minus_backing[k])) return 'measured'
  } catch { /* Never forward a child error, path or unexpected response. */ }
  return 'failed'
}

function counts(outcomes) {
  const requested=outcomes.length
  const measured=outcomes.filter(x=>x==='measured').length
  const failed=outcomes.filter(x=>x==='failed').length
  return {requested,measured,withheld:requested-measured-failed,failed,coverage:measured/requested}
}

function coverage(manifest,invoke) {
  // Validate the entire schedule before starting any audio reads.
  if(!Array.isArray(manifest) || !manifest.length || manifest.length>64) throw Error()
  let requested=0
  for(const row of manifest) {
    if(!row || Object.keys(row).length!==3 ||
       ![row.file,row.backing].every(s=>typeof s==='string' && s.trim()) ||
       !Array.isArray(row.starts) || !row.starts.length) throw Error()
    requested+=row.starts.length
    if(requested>64) throw Error()
  }
  const songs=manifest.map(row=>{
    const outcomes=row.starts.map(start=>outcome(row,start,invoke))
    return {...counts(outcomes),outcomes}
  })
  const total=counts(songs.flatMap(s=>s.outcomes))
  return {ok:total.failed===0,version:1,total,songs}
}

function main() {
  const options={manifest:{type:'string'},'confirm-edition':{type:'boolean'}}
  const {values,tokens}=parseArgs({options,tokens:true})
  if(tokens.length!==2 || !values.manifest || !values['confirm-edition']) throw Error()
  const {songs,cwd}=readManifest(values.manifest)
  return coverage(songs,({file,backing},start)=>spawnSync(process.execPath,[
    path.join(__dirname,'reference.cjs'),'edition','--confirm-edition',
    '--file='+file,'--backing='+backing,'--start='+start,'--end='+(start+15)
  ],{cwd,encoding:'utf8',timeout:90000,maxBuffer:65536,windowsHide:true}))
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
