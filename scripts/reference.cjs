// Optional private measurements. Never read this library from the two-file preparation path.
const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { parseArgs } = require('node:util')

const pairs = require('./pair-metrics.cjs')
const {pairTargets} = require('./pair-targets.cjs')
const {targets,roles} = require('./targets.cjs')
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
const isPairCommand = action=>action==='add-stems' || action==='compare-stems'
function options(args) {
  const names = ['library','id','file','type','section','start','end','song','role','vocal','backing','direct','returns','source','passage']
  const spec = Object.fromEntries(names.map(k => [k,{type:'string'}]))
  spec.pairs={type:'boolean'}
  spec['confirm-edition']={type:'boolean'}
  let parsed
  try { parsed = parseArgs({args,options:spec,allowPositionals:true,tokens:true}) }
  catch { throw new Invalid('Invalid command or option') }
  const {positionals,values:v,tokens} = parsed
  const action = positionals[0]
  const clip = ['file','section','start','end']
  const interval = ['file','backing','start','end']
  const stemArgs = ['vocal','backing','type',...clip]
  const commands = {list:[],inspect:['id'],remove:['id'],add:['id','type',...clip],compare:clip,
    timing:interval,edition:interval,stems:stemArgs,'add-stems':['id','song',...stemArgs],'compare-stems':['song',...stemArgs]}
  check(positionals.length === 1 && Object.hasOwn(commands,action),'Choose '+Object.keys(commands).join(', '))
  const paired = isPairCommand(action)
  const required = ['timing','edition','stems'].includes(action) ? [...commands[action]] : ['library', ...commands[action]]
  if ((paired || action==='stems') && (v.direct!==undefined || v.returns!==undefined)) required.push('direct','returns')
  const allowed = [...required]
  if (action==='edition') {
    check(v['confirm-edition']===true,'Edition confirmation required (--confirm-edition)')
    allowed.push('confirm-edition')
  }
  if (['list','inspect','remove'].includes(action)) allowed.push('pairs')
  if (action==='compare-stems') allowed.push('source')
  if (action==='add-stems' || action==='add') {
    allowed.push('passage')
    if (v.passage!==undefined) check(validId(v.passage) && validId(v.song),'Supply a simple passage key and song key')
  }
  if (action==='compare') allowed.push('type')
  if (action==='compare' || action==='add') allowed.push('song','role')
  if (paired) check(validId(v.song),'Supply a simple song key')
  else if (v.song!==undefined || v.role!==undefined) {
    check(validId(v.song) && roles.includes(v.role),'Supply both a simple song key and a valid signal role')
  }
  if (v.source!==undefined) {
    check(kinds.includes(v.source) && (v.type==='estimate')===(v.source==='estimate'),
      'Compare estimates only with estimates and known components only with known components')
  }
  check(required.every(k => v[k]?.trim()) && Object.keys(v).every(k => allowed.includes(k)) &&
    tokens.filter(t => t.kind === 'option').length === Object.keys(v).length, 'Missing, repeated or incompatible option')
  if (v.id) check(validId(v.id),'Use a simple local ID of 1 to 64 letters, digits, underscores or hyphens')
  if (v.type !== undefined) check(kinds.includes(v.type),'Invalid source type')
  if (v.file) {
    if (action!=='timing' && action!=='edition') check(sections.includes(v.section),'Invalid section')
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

const recordFile = id => 'ref-'+id.toLowerCase()+'.json'
function safeRead(file) {
  const info = fs.lstatSync(file)
  check(info.isFile() && info.nlink === 1 && info.size <= 8192,'Invalid library file')
  return fs.readFileSync(file,'utf8')
}
function library(base,create,paired=false) {
  const marker=paired?'AA paired measurements v3\n':'AA private measurements v1\n'
  const root = localPath(base)
  const dir = path.join(root,paired?'.aa-pairs':'.aa-references')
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
function allRecords(dir,paired) {
  return dir ? fs.readdirSync(dir).filter(name=>name!=='format').sort().map(name=>readRecord(dir,name,paired)) : []
}
function readRecord(dir,name,paired) {
  const invalid = 'Unexpected or damaged reference record'
  check(/^ref-[a-z0-9][a-z0-9_-]{0,63}\.json$/.test(name),invalid)
  const record = JSON.parse(safeRead(path.join(dir,name)))
  if (paired) return validatePair(record,name)
  const keyed = record?.version===7
  const labelled = record?.version===2 || keyed
  if (keyed) check(validId(record.passage),invalid)
  check((labelled ? validId(record.song) && roles.includes(record.role) : record?.version===version) && validId(record.id) && recordFile(record.id)===name &&
    kinds.includes(record.type) && sections.includes(record.section) &&
    validRange(record.start,record.end) && record.version_uncertainty===uncertainty[record.type] &&
    fields.every(k => Number.isFinite(record.metrics?.[k]) && Math.abs(record.metrics[k])<=150) &&
    Object.keys(record.metrics).length===fields.length && Object.keys(record).length===(keyed ? 11 : labelled ? 10 : 8),invalid)
  return record
}

const rounded = x => Math.round(x*1000)/1000
function quantile(values,f) {
  const sorted = values.toSorted((a,b) => a-b)
  const i = f*(sorted.length-1), lo = Math.floor(i)
  return sorted[lo]+(i-lo)*(sorted[Math.ceil(i)]-sorted[lo])
}
function inspect(file) {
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

  return {source,input,stream:s}
}

function explain(d) {
  if (!d) return null
  const parts = d.pair==='direct_returns' ? 'Direct vocal and returns' : 'Vocal and backing'
  switch (d.code) {
    case 'shared_content':
    case 'gate_sensitive': {
      const risk = d.code==='shared_content' ? 'The estimated vocal may contain backing.' :
        'The estimated vocal depends on blocks close to the activity threshold.'
      const effect = d.failed==='overlap' ? 'Too few blocks remain for comparison.' :
        'The median vocal balance changes by more than 1 dB.'
      const review = d.code==='shared_content' ? 'Check for instruments in gaps and try a clearer passage.' :
        'Check quiet words and try a passage with more simultaneous singing and backing.'
      return `${risk} ${effect} Listen to the vocal estimate on its own at ${d.first_review_ms} ms from the passage start. ${review}`
    }
    case 'insufficient_overlap':
      if (!d.active_blocks) return 'Neither signal passed the activity gate. Choose a passage with both singing and backing.'
      return `Both signals were active in ${d.paired_blocks} of ${d.active_blocks} active ${d.block_ms} ms blocks. At least ${d.required_blocks} are required. Choose a passage with more simultaneous singing and backing.`
    case 'clipping': return `The ${d.role} signal reaches full scale. Check peaks and reprint all parts with matching headroom.`
    case 'non_finite': return `The ${d.role} signal contains an invalid sample. Check the export.`
    case 'sum_mismatch': {
      const sum = d.pair==='direct_returns' ? 'processed vocal' : 'mix'
      return `${parts} do not sum to the ${sum}. Check alignment, gain and processing on the summed signal.`
    }
    case 'cancellation': return `${parts} cancel strongly in at least one block. Check polarity and routing.`
    case 'proportional': return `${parts} appear to be scaled copies. Check the exported tracks.`
    default: return 'Check the source category and lengths of the aligned stereo exports.'
  }
}

function decodeStereo({input}, start, frames) {
  const proc=spawnSync('ffmpeg',['-nostdin','-v','error','-xerror','-threads','1',
    '-ss',String(start),...input,'-map','0:a:0','-af','atrim=end_sample='+frames,
    '-f','f32le','pipe:1'],{windowsHide:true,timeout:30000,maxBuffer:frames*8+65536})
  check(proc.status===0 && proc.stdout.length===frames*8,'Incomplete or invalid audio selection')
  const signal = new Float64Array(frames*2)
  for(let i=0; i<signal.length; i++) signal[i]=proc.stdout.readFloatLE(i*4)
  return signal
}

function timingSelection({file,backing,start,end}) {
  check(end<=86400 && Math.abs(end-start-15)<1e-9,'Choose exactly 15 seconds from the same timeline')
  const sources=[file,backing].map(inspect)
  const [a,b]=sources.map(s=>fs.statSync(s.source,{bigint:true}))
  check(a.dev!==b.dev || a.ino!==b.ino,'Choose separate files for the mix and backing')
  const rate=Number(sources[0].stream.sample_rate)
  check([44100,48000].includes(rate) && sources.every(s=>
    s.stream.channels===2 && Number(s.stream.sample_rate)===rate),'Use stereo files at the same 44.1 or 48 kHz sample rate')
  return {rate,sources}
}

function timing(opt) {
  const {rate,sources}=timingSelection(opt)
  const [mix,bed]=sources.map(s=>decodeStereo(s,opt.start,15*rate))
  return require('./reference-timing.cjs').checkTiming(mix,bed,rate)
}

async function edition(opt) {
  const {checkTiming}=require('./reference-timing.cjs')
  const {rate,sources}=timingSelection(opt)
  const start=Math.round(opt.start*rate)
  const read=(source,frame)=>decodeStereo(source,(frame/rate).toFixed(6),15*rate)
  const withheld=(reason,reasons=[])=>({status:'withheld',reason,reasons,metrics:null})
  const mix=read(sources[0],start)
  let bed=read(sources[1],start)
  const first=checkTiming(mix,bed,rate)
  if (!['consistent','offset'].includes(first.status) || !Number.isInteger(first.lag_frames))
    return withheld('timing_review',first.reasons)

  // Keep the complete mix interval. Positive lag means an event occurs
  // later in the mix, so read the backing that many native frames earlier.
  const lag=first.lag_frames
  if (lag) {
    const from=start-lag
    if (from<0) return withheld('aligned_audio_unavailable')
    try { bed=read(sources[1],from) }
    catch (e) {
      if (!(e instanceof Invalid)) throw e
      return withheld('aligned_audio_unavailable')
    }
  }
  const aligned=checkTiming(mix,bed,rate)
  if (aligned.status!=='consistent' || aligned.lag_frames!==0)
    return withheld('aligned_timing_review',aligned.reasons)

  // Measure the very samples that passed, without another seek or a temporary file.
  const measureSignal=signal=>{
    const audio=Buffer.alloc(signal.length*4)
    for (let i=0;i<signal.length;i++) audio.writeFloatLE(signal[i],4*i)
    return measureInput(['-f','f32le','-ar',String(rate),'-ac','2','-i','pipe:0'],15,audio)
  }
  const full=await measureSignal(mix), backing=await measureSignal(bed)
  const delta=Object.fromEntries(fields.map(k=>[k,rounded(full[k]-backing[k])]))
  return {status:'measured',sample_rate:rate,lag_frames:lag,aligned_lag_frames:aligned.lag_frames,
    metrics:{mix:full,backing,mix_minus_backing:delta},
    limitations:['Positive lag means backing events occur later in the mix. The mix interval stays fixed.',
      'One window cannot verify the edition or every event. These differences cannot isolate a vocal or identify processing.']}
}

function stems(opt) {
  const {type,section,start,end}=opt
  check(end-start<=30 && end<=86400,'Select at most 30 seconds from the same timeline')
  const frames=Math.round(end*48000)-Math.round(start*48000)
  function decode(file) {
    const source=inspect(file)
    check(source.stream.channels===2 && Number(source.stream.sample_rate)===48000,'Use aligned stereo 48 kHz stems')
    return decodeStereo(source,start,frames)
  }
  const data={type:type==='estimate'?'estimate':'known',mix:decode(opt.file)}
  for(const role of ['vocal','backing','direct','returns']) if(opt[role]) data[role]=decode(opt[role])
  const {metrics,diagnostic}=pairs.diagnose(data)
  const status=!metrics?'fallback':metrics.uncertain?'estimate':'measured'
  return {version:2,section,type,status,metrics,diagnostic,
    reason:explain(diagnostic),
    limitations:[uncertainty[type],'Block counts cannot establish event order or audible decay.',
      'Compare only like sections. These measurements do not change the plan.']}
}

// The paired store has a separate marker and schema. Only explicit local
// administration commands need the user-supplied passage and song keys.
function pairRecord(opt,m) {
  const {id,song,type,section,start,end}=opt
  check(m.type===(type==='estimate'?'estimate':'known') && m.uncertain===(type==='estimate'),
    'Stem source label mismatch')
  const identity={version:type==='estimate'?9:8}
  if (opt.passage!==undefined) identity.passage=opt.passage
  return {...identity,id,song,type,section,start,end,metrics:{
    prominence_db:m.prominence_db.median,depth_db:m.depth_db?.median ?? null,
    depth_status:m.depth_status,active_blocks:m.active_blocks,paired_blocks:m.paired_blocks,
    depth_active_blocks:m.depth_active_blocks,depth_blocks:m.depth_blocks,
    direct_only_blocks:m.direct_only_blocks,returns_only_blocks:m.returns_only_blocks
  }}
}

function validatePair(r,name) {
  const invalid='Unexpected or damaged paired record'
  function exact(x,keys) {
    return x && typeof x==='object' && !Array.isArray(x) && Object.keys(x).length===keys.length &&
      keys.every(k=>Object.hasOwn(x,k))
  }
  const keys=['version','id','song','type','section','start','end','metrics']
  const hasSplit=r?.version===8 || r?.version===9
  if (hasSplit || r?.version===6) {
    // Versions 6 and 9 carry checked estimates. Version 8 is for known stems.
    check(r.version===8 ? r.type!=='estimate' : r.type==='estimate',invalid)
    if (Object.hasOwn(r,'passage')) {
      check(validId(r.passage),invalid)
      keys.push('passage')
    }
  } else if (r?.version===4 || r?.version===5) {
    // Keep labelled estimates (v4) distinct from labelled known stems (v5).
    const expectedVersion=r.type==='estimate'?4:5
    check(r.version===expectedVersion && validId(r.passage),invalid)
    keys.push('passage')
  } else check(r?.version===3,invalid)
  check(exact(r,keys) && validId(r.id) && recordFile(r.id)===name && validId(r.song) &&
    kinds.includes(r.type) && sections.includes(r.section) && validRange(r.start,r.end) &&
    r.end-r.start<=30 && r.end<=86400,invalid)
  const m=r.metrics
  const fields=['prominence_db','depth_db','depth_status','active_blocks','paired_blocks',
    'depth_active_blocks','depth_blocks']
  if (hasSplit) fields.push('direct_only_blocks','returns_only_blocks')
  check(exact(m,fields),invalid)
  const frames=Math.round(r.end*48000)-Math.round(r.start*48000)
  const blocks=Math.floor(frames/4800)
  const validDb=x=>Number.isFinite(x) && Math.abs(x)<=60
  const supported=(active,paired)=>{
    check(Number.isInteger(active) && active>=0 && active<=blocks &&
      Number.isInteger(paired) && paired>=0 && paired<=active,invalid)
    return paired>=pairs.requiredBlocks(active)
  }
  check(supported(m.active_blocks,m.paired_blocks) && validDb(m.prominence_db),invalid)
  const depth=supported(m.depth_active_blocks,m.depth_blocks)
  if (depth) check(m.depth_status==='available' && validDb(m.depth_db),invalid)
  else check(m.depth_db===null && (m.depth_status==='insufficient_overlap' ||
    (m.depth_status==='missing_components' && m.depth_active_blocks===0)),invalid)
  if (hasSplit) {
    const {direct_only_blocks:d,returns_only_blocks:w}=m
    if (m.depth_status==='missing_components') check(d===null && w===null,invalid)
    else check(Number.isInteger(d) && d>=0 && Number.isInteger(w) && w>=0 &&
      d+w===m.depth_active_blocks-m.depth_blocks,invalid)
  }
  return r
}

// Report the current stability check without adding it to stored measurements.
function candidateCheck(metrics) {
  if (!metrics.estimate_check) return {}
  const {retained_blocks,required_blocks,shared_blocks,marginal_blocks}=metrics.estimate_check
  return {candidate_estimate_check:{
    paired_blocks:metrics.paired_blocks,retained_blocks,required_blocks,shared_blocks,marginal_blocks,
    interpretation:'Vocal balance uses all originally paired 100 ms blocks. Only the stability check sets aside shared blocks and blocks near the activity threshold. The estimate can still contain backing or lose vocal detail.'
  }}
}

function pairedCommand(opt,dir) {
  const result=stems(opt)
  const save=opt.action==='add-stems'
  if (!result.metrics) return {...result,version:3,...(save?{saved:false}:{})}
  const candidate=pairRecord(opt,result.metrics)
  if (save) {
    const name=recordFile(opt.id)
    validatePair(candidate,name)
    const destination=path.join(dir || library(opt.library,true,true),name)
    fs.writeFileSync(destination,JSON.stringify(candidate,null,2)+'\n',{flag:'wx',mode:0o600})
    return {version:candidate.version,saved:true,...candidateCheck(result.metrics)}
  }
  const records=allRecords(dir,true)
  const {section,type}=opt
  const comparison=pairTargets(records,candidate,opt.source)
  const reversals=[]
  for (const metric of ['prominence','depth']) {
    for (const group of comparison[metric].groups) {
      if (group.holdout_reversal) reversals.push(
        `For ${metric} in the ${group.type} group, the candidate falls above or below the median depending on which reference recording is left out. The direction is unreliable.`)
    }
  }
  return {version:3,section,type,uncertain:type==='estimate',
    ...candidateCheck(result.metrics),
    ...comparison,
    limitations:[type==='master'?'Component identity and mastering history are user-supplied.':uncertainty[type],
      'Each recording counts once per group. Deltas compare the candidate with the reference median in dB.',
      ...reversals,
      'Compare passage_weighted_songs with count for each metric. Missing keys or inconsistent passage lengths leave repeated runs weighted individually within that recording.',
      ...(type==='estimate'?[
        'Earlier estimates lack the shared-content check. Re-measure them to include them. Passing the check does not establish stem quality.',
        'Passage keys link repeated estimates. A split can reflect different excerpts or disagreement on the same audio.']:[]),
      'Return level measures energy relative to the direct vocal. Perceived depth also depends on timing and tone.',
      'Check comparable passages by ear. These values do not change the mix.']}
}

async function measure({file,start,end}) {
  const {input} = inspect(file)
  return measureInput(['-ss',String(start),'-t',String(end-start),...input],end-start)
}

async function measureInput(input,seconds,audio) {
  // Pack the original and two filtered stereo signals into six interleaved floats per frame.
  // Keep one 100 ms energy value per block, discarding audio immediately after measurement.
  const filters = [
    '[0:a:0]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asplit=3[raw][lo][hi]',
    '[lo]highpass=f=250,lowpass=f=500[body]',
    '[hi]highpass=f=5000,lowpass=f=10000[air]',
    '[raw][body][air]join=inputs=3:channel_layout=5.1:map=0.0-FL|0.1-FR|1.0-FC|1.1-LFE|2.0-BL|2.1-BR[out]'
  ].join(';')
  const proc = spawn('ffmpeg',['-nostdin','-v','error','-xerror','-threads','1','-filter_complex_threads','1',
    ...input,'-filter_complex',filters,'-map','[out]',
    '-threads','1','-c:a','pcm_f32le','-f','f32le','pipe:1'],
    {windowsHide:true,stdio:[audio?'pipe':'ignore','pipe','ignore'],timeout:120000})
  const status = new Promise(resolve => {
    proc.once('error',()=>resolve(-1))
    if (audio) proc.stdin.once('error',()=>resolve(-1))
    proc.once('close',resolve)
  })
  if (audio) proc.stdin.end(audio)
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
  check(await status===0 && tail.length===0 && Math.abs(frames-48000*seconds)<=2,
    'Decode failed or selection extends outside the source')
  check([total,low,high,side].every(Number.isFinite) && total/frames>1e-12,'Silent or invalid passage')
  const gate = Math.max(...blocks)*1e-6
  // Float32 rounding after gain can move a -60 dB tie across the gate.
  // Keep ties inactive within one part per million of the cutoff power.
  const tolerance = gate*1e-6
  const active = blocks.filter(x=>x>gate+tolerance)
  check(active.length>=2,'Insufficient active audio')
  const ratio = power => rounded(10*Math.log10(Math.max(1e-12,power/total)))
  return {
    low_mid_db:ratio(low), high_db:ratio(high), side_db:ratio(side),
    dynamics_db:rounded(10*Math.log10(quantile(active,.90)/quantile(active,.10)))
  }
}

async function main(args) {
  const opt = options(args)
  if (opt.action==='timing') return timing(opt)
  if (opt.action==='edition') return edition(opt)
  if (opt.action==='stems') return stems(opt)
  const stemCommand=isPairCommand(opt.action)
  const paired=opt.pairs || stemCommand
  const dir = library(opt.library,false,paired)
  if (stemCommand) return pairedCommand(opt,dir)
  if (opt.action==='inspect' || opt.action==='remove') {
    check(dir,'Missing reference')
    const name = recordFile(opt.id)
    const record = readRecord(dir,name,paired)
    check(record.id===opt.id,'Unknown ID')
    if (opt.action==='inspect') return {version:record.version,record}
    fs.unlinkSync(path.join(dir,name))
    return {version:paired?3:version,removed:true}
  }
  if (opt.action==='add') {
    const {id,type,section,start,end} = opt
    const metrics = await measure(opt)
    const record = {version,id,type,section,start,end,metrics,version_uncertainty:uncertainty[type]}
    if (opt.song) Object.assign(record,{version:2,song:opt.song,role:opt.role})
    if (opt.passage) Object.assign(record,{version:7,passage:opt.passage})
    const file = path.join(dir || library(opt.library,true),recordFile(id))
    fs.writeFileSync(file,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600})
    return {version:record.version,record}
  }
  const records = allRecords(dir,paired)
  if (opt.action==='list') return {version:paired?3:version,records}
  const metrics = await measure(opt)
  if (opt.song) return {metrics,...targets(records,{...opt,metrics})}
  // Never mix unlabelled observations and grouped evidence.
  const matches = records.filter(r=>r.version===1 && r.section===opt.section && (!opt.type || opt.type===r.type))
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
  return {section:opt.section,count:matches.length,metrics,groups,limitations,
    excluded_labelled:records.filter(r=>r.version!==1).length}
}

main(process.argv.slice(2))
  .then(result=>console.log(JSON.stringify({ok:true,version,...result})))
  .catch(error=>{
    const message = error instanceof Invalid ? error.message :
      error.code==='EEXIST' ? 'Destination already exists' : 'Local reference operation failed'
    console.log(JSON.stringify({ok:false,error:message}))
    process.exitCode=1
  })
