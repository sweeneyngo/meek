// Optional private measurements. Never read this library from the two-file preparation path.
const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { parseArgs } = require('node:util')

const version = 1
const kinds = ['master', 'personal', 'estimate']
const sections = ['verse', 'chorus', 'bridge', 'other']
const fields = ['low_mid_db', 'high_db', 'dynamics_db', 'side_db']
const uncertainty = {
  master: 'Edition and mastering unverified. The mix does not isolate the voice.',
  personal: 'Version and mix intent unverified. This is a personal baseline.',
  estimate: 'Source version unverified. Separation can retain backing or remove vocal detail.'
}
const limitations = [
  'Compare like passages by ear. Section labels are supplied locally.',
  'Relative energy and level spread cannot identify a vocal chain or separate mastering from mixing.',
  'Stereo side energy is a width cue only. Mono has no side signal.',
  'Delta is candidate minus the median of each source type in dB. No automatic target is applied.'
]

class Invalid extends Error {}
function check(value, message) {
  if (!value) throw new Invalid(message)
}
function options(args) {
  const names = ['library','id','file','type','section','start','end']
  const spec = Object.fromEntries(names.map(k => [k,{type:'string'}]))
  let parsed
  try { parsed = parseArgs({args,options:spec,allowPositionals:true,tokens:true}) }
  catch { throw new Invalid('Invalid command or option') }
  const {positionals,values:v,tokens} = parsed
  const action = positionals[0]
  const clip = ['file','section','start','end']
  const commands = {list:[],inspect:['id'],remove:['id'],add:['id','type',...clip],compare:clip}
  check(positionals.length === 1 && Object.hasOwn(commands,action),'Choose add, list, inspect, remove or compare')
  const required = ['library', ...commands[action]]
  const allowed = action === 'compare' ? [...required,'type'] : required
  check(required.every(k => v[k]?.trim()) && Object.keys(v).every(k => allowed.includes(k)) &&
    tokens.filter(t => t.kind === 'option').length === Object.keys(v).length, 'Missing, repeated or incompatible option')
  if (v.id) check(validId(v.id),'Use a simple local ID of 1 to 64 letters, digits, underscores or hyphens')
  if (v.type !== undefined) check(kinds.includes(v.type),'Invalid source type')
  if (v.file) {
    check(sections.includes(v.section),'Invalid section')
    for (const k of ['start','end']) {
      check(/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(v[k]),'Invalid time in seconds')
      v[k] = Number(v[k])
    }
    check(validRange(v.start,v.end),'Choose a passage of 1 to 300 seconds')
  }
  return {action,...v}
}
function validId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id) &&
    !/^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(id)
}
function validRange(start,end) {
  return Number.isFinite(start) && Number.isFinite(end) && start>=0 &&
    end-start >= 1 && end-start <= 300
}

// Reject device paths, URLs, traversal and symlink redirects. Only ordinary local paths are supported.
function localPath(input) {
  const stripped = process.platform === 'win32' ? input.replace(/^[a-z]:[\\/]/i,'') : input
  check(!/^[\\/]{2}|[:\0\r\n]/.test(stripped) && !input.split(/[\\/]/).includes('..'),'Unsafe local path')
  const resolved = path.resolve(input)
  const root = path.parse(resolved).root
  check(resolved !== root && !/^[\\/]{2}/.test(root),'Choose a local path below the filesystem root')
  let current = root
  for (const part of resolved.slice(root.length).split(path.sep)) {
    current = path.join(current,part)
    check(!fs.lstatSync(current,{throwIfNoEntry:false})?.isSymbolicLink(),'Linked paths are unsupported')
  }
  return resolved
}

const marker = 'AA private measurements v1\n'
const recordFile = id => 'ref-'+id.toLowerCase()+'.json'
function safeRead(file) {
  const info = fs.lstatSync(file)
  check(info.isFile() && info.nlink === 1 && info.size <= 8192,'Invalid library file')
  return fs.readFileSync(file,'utf8')
}
function library(base,create) {
  const root = localPath(base)
  const dir = path.join(root,'.aa-references')
  const tag = path.join(dir,'format')
  if (!fs.lstatSync(dir,{throwIfNoEntry:false})) {
    if (!create) return null
    fs.mkdirSync(root,{recursive:true,mode:0o700})
    fs.mkdirSync(dir,{mode:0o700})
    fs.writeFileSync(tag,marker,{flag:'wx',mode:0o600})
  }
  check(fs.lstatSync(dir).isDirectory() && safeRead(tag)===marker,'Invalid or unknown library version')
  return dir
}
function readRecord(dir,name) {
  const invalid = 'Unexpected or damaged reference record'
  check(/^ref-[a-z0-9][a-z0-9_-]{0,63}\.json$/.test(name),invalid)
  const record = JSON.parse(safeRead(path.join(dir,name)))
  check(record?.version===version && validId(record.id) && recordFile(record.id)===name &&
    kinds.includes(record.type) && sections.includes(record.section) &&
    validRange(record.start,record.end) && record.version_uncertainty===uncertainty[record.type] &&
    fields.every(k => Number.isFinite(record.metrics?.[k]) && Math.abs(record.metrics[k])<=150) &&
    Object.keys(record.metrics).length===fields.length && Object.keys(record).length===8,invalid)
  return record
}

const rounded = x => Math.round(x*1000)/1000
function quantile(values,f) {
  const sorted = values.toSorted((a,b) => a-b)
  const i = f*(sorted.length-1), lo = Math.floor(i)
  return sorted[lo]+(i-lo)*(sorted[Math.ceil(i)]-sorted[lo])
}
async function measure({file,start,end}) {
  const source = localPath(file)
  const format = path.extname(source).slice(1).toLowerCase()
  check(['wav','flac'].includes(format) && fs.lstatSync(source).isFile(),'Use a local WAV or FLAC file')
  const input = ['-protocol_whitelist','file','-f',format,'-i',source]
  const probe = spawnSync('ffprobe',['-v','error','-select_streams','a',
    '-show_entries','stream=channels,sample_rate,codec_name','-of','json',...input],
    {windowsHide:true,timeout:30000,encoding:'utf8'})
  check(probe.status===0,'Cannot inspect audio')
  const {streams} = JSON.parse(probe.stdout)
  const s = streams[0]
  check(streams.length===1 && [1,2].includes(s.channels) && Number(s.sample_rate)>=22050 &&
    (s.codec_name==='flac' || s.codec_name.startsWith('pcm_')),'Expected mono or stereo PCM/FLAC at 22.05 kHz or above')

  // Pack the original and two filtered stereo signals into six interleaved floats per frame.
  // Keep one 100 ms energy value per block, discarding audio immediately after measurement.
  const filters = [
    '[0:a:0]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asplit=3[raw][lo][hi]',
    '[lo]highpass=f=250,lowpass=f=500[body]',
    '[hi]highpass=f=5000,lowpass=f=10000[air]',
    '[raw][body][air]join=inputs=3:channel_layout=5.1:map=0.0-FL|0.1-FR|1.0-FC|1.1-LFE|2.0-BL|2.1-BR[out]'
  ].join(';')
  const proc = spawn('ffmpeg',['-nostdin','-v','error','-xerror','-threads','1','-filter_complex_threads','1',
    '-ss',String(start),'-t',String(end-start),...input,'-filter_complex',filters,'-map','[out]',
    '-threads','1','-c:a','pcm_f32le','-f','f32le','pipe:1'],
    {windowsHide:true,stdio:['ignore','pipe','ignore'],timeout:120000})
  const status = new Promise(resolve => {
    proc.once('error',()=>resolve(-1))
    proc.once('close',resolve)
  })
  let tail=Buffer.alloc(0), total=0, low=0, high=0, side=0, block=0, frames=0
  const blocks=[]
  for await (const chunk of proc.stdout) {
    const data = tail.length ? Buffer.concat([tail,chunk]) : chunk
    const limit = data.length - data.length%24
    for (let i=0;i<limit;i+=24) {
      const l=data.readFloatLE(i), r=data.readFloatLE(i+4)
      const power=(l*l+r*r)/2
      total+=power
      block+=power
      side+=((l-r)/2)**2
      low+=(data.readFloatLE(i+8)**2+data.readFloatLE(i+12)**2)/2
      high+=(data.readFloatLE(i+16)**2+data.readFloatLE(i+20)**2)/2
      if (++frames%4800===0) {
        blocks.push(block)
        block=0
      }
    }
    tail=data.subarray(limit)
  }
  check(await status===0 && tail.length===0 && Math.abs(frames-48000*(end-start))<=2,
    'Decode failed or selection extends outside the source')
  check([total,low,high,side].every(Number.isFinite) && total/frames>1e-12,'Silent or invalid passage')
  const gate = Math.max(...blocks)*1e-6
  const active = blocks.filter(x=>x>gate)
  check(active.length>=2,'Insufficient active audio')
  const ratio = power => rounded(10*Math.log10(Math.max(1e-12,power/total)))
  return {
    low_mid_db:ratio(low), high_db:ratio(high), side_db:ratio(side),
    dynamics_db:rounded(10*Math.log10(quantile(active,.90)/quantile(active,.10)))
  }
}

async function main(args) {
  const opt = options(args)
  const dir = library(opt.library,false)
  if (opt.action==='inspect' || opt.action==='remove') {
    check(dir,'Missing reference')
    const name = recordFile(opt.id)
    const record = readRecord(dir,name)
    check(record.id===opt.id,'Unknown ID')
    if (opt.action==='inspect') return {record}
    fs.unlinkSync(path.join(dir,name))
    return {removed:true}
  }
  if (opt.action==='add') {
    const {id,type,section,start,end} = opt
    const metrics = await measure(opt)
    const record = {version,id,type,section,start,end,metrics,version_uncertainty:uncertainty[type]}
    const file = path.join(dir || library(opt.library,true),recordFile(id))
    fs.writeFileSync(file,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600})
    return {record}
  }
  const records = dir ? fs.readdirSync(dir).filter(name=>name!=='format').sort().map(name=>readRecord(dir,name)) : []
  if (opt.action==='list') return {records}
  const metrics = await measure(opt)
  const matches = records.filter(r=>r.section===opt.section && (!opt.type || opt.type===r.type))
  const groups=[]
  for (const type of kinds) {
    const subset = matches.filter(r=>r.type===type)
    if (!subset.length) continue
    const median={}, delta={}
    for (const k of fields) {
      median[k]=rounded(quantile(subset.map(r=>r.metrics[k]),.5))
      delta[k]=rounded(metrics[k]-median[k])
    }
    groups.push({type,count:subset.length,version_uncertainty:uncertainty[type],median,delta})
  }
  return {section:opt.section,count:matches.length,metrics,groups,limitations}
}

main(process.argv.slice(2))
  .then(result=>console.log(JSON.stringify({ok:true,version,...result})))
  .catch(error=>{
    const message = error instanceof Invalid ? error.message :
      error.code==='EEXIST' ? 'Destination already exists' : 'Local reference operation failed'
    console.log(JSON.stringify({ok:false,error:message}))
    process.exitCode=1
  })
