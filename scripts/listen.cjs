// Check local comparison folders without exposing notes or unblinding incomplete trials.
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

function requireValid(ok,message) {
  if (!ok) throw new Error(message)
}

function parseEvidence(text,message) {
  const value = JSON.parse(text)
  // JSON.parse silently keeps the last duplicate. In valid JSON each colon
  // outside a quoted string represents one object member, even for escaped keys.
  const members = json => json.replace(/"(?:[^"\\]|\\.)*"/g,'').split(':').length-1
  requireValid(members(text)===members(JSON.stringify(value)),message)
  return value
}

function read(dir,name) {
  return parseEvidence(fs.readFileSync(path.join(dir,name),'utf8'),'Duplicate comparison field')
}

const id = key => createHash('sha256').update(JSON.stringify(key)).digest('hex')

// compare.cjs writes stereo 48 kHz float clips. Locate their sample bytes
// without including RIFF metadata. For other layouts compare the full bytes.
function clipRange(fd,frames) {
  const b=Buffer.alloc(40)
  const read=(at,n)=>fs.readSync(fd,b,0,n,at)===n
  if (!read(0,12) || b.toString('latin1',0,4)!=='RIFF' || b.toString('latin1',8,12)!=='WAVE') return
  const size=b.readUInt32LE(4)+8
  if (size!==fs.fstatSync(fd).size) return
  let format=false, data
  for (let at=12;at<size;) {
    if (!read(at,8)) return
    const chunk=b.toString('latin1',0,4), length=b.readUInt32LE(4), start=at+8
    at=start+length+length%2
    if (at>size) return
    if (chunk==='fmt ') {
      if (format || length<16 || !read(start,Math.min(length,40))) return
      const tag=b.readUInt16LE(0)
      const float=tag===3 || (tag===65534 && length>=40 && b.readUInt16LE(16)>=22 &&
        b.subarray(24).toString('hex')==='0300000000001000800000aa00389b71')
      if (!float || b.readUInt16LE(2)!==2 || b.readUInt32LE(4)!==48000 ||
        b.readUInt16LE(12)!==8 || b.readUInt16LE(14)!==32) return
      format=true
    } else if (chunk==='data') {
      if (!format || data || length!==frames*8) return
      data={start,end:start+length}
    }
  }
  return data
}

// Hash the same bytes used for verification, without loading a clip in memory.
function updateFile(hash,file,clips,frames) {
  const buffer = Buffer.alloc(65536)
  const fd = fs.openSync(file,'r')
  try {
    const clip=clips && createHash('sha256')
    const range=clip && clipRange(fd,frames)
    let n, at=0
    while ((n=fs.readSync(fd,buffer,0,buffer.length,at))>0) {
      const bytes=buffer.subarray(0,n)
      hash.update(bytes)
      if (clip && !range) clip.update(bytes)
      else if (range && at<range.end && at+n>range.start) clip.update(bytes.subarray(Math.max(0,range.start-at),range.end-at))
      at+=n
    }
    if (clip) clips.push(clip.digest('hex'))
  } finally {
    fs.closeSync(fd)
  }
  return hash
}

// Combine fixed-size digests in command order, independent of the random labels.
const printDigest = file=>updateFile(createHash('sha256'),file).digest('hex')
function orderedSources(inputs) {
  return id(inputs.map(printDigest))
}

// Optional review callback for passages expected to share one ordered set.
// Re-read the whole prints on each review, including the explicit reveal.
function expectSources(inputs) {
  requireValid(Array.isArray(inputs) && [2,3].includes(inputs.length) &&
    Array.from(inputs).every(file=>typeof file==='string' && file),'Supply ordered source prints')
  const files=inputs.map(file=>path.resolve(file))
  return (passages,sets)=>{
    requireValid(passages.every((p,i)=>p.takes===files.length && sets[i]),'Missing or incompatible source evidence')
    let digests
    try { digests=files.map(printDigest) }
    catch { throw new Error('Cannot read source prints') }
    const expected=id(digests)
    requireValid(sets.every(s=>s===expected),'Comparison sources differ from the expected prints')
    return digests
  }
}

function fingerprint(dir,monitor,labels,clips) {
  const hash = createHash('sha256').update(JSON.stringify(monitor))
  updateFile(hash,path.join(dir,'Compare.lua'))
  const frames=monitor.end_frame_exclusive-monitor.start_frame
  for (const k of labels) updateFile(hash,path.join(dir,k+'.wav'),clips,frames)
  return hash.digest('hex')
}

function blank(dir,monitor,labels,key) {
  // A fresh nonce keeps even two identical pairs distinct. Keep it with the order.
  key.nonce = randomUUID()
  monitor.trial_id = id(key)
  monitor.check = fingerprint(dir,monitor,labels)
  const { trial_id, start_frame, end_frame_exclusive } = monitor
  const card = { trial_id, start_frame, end_frame_exclusive, preferred:null }
  for (const k of labels) card[k] = { first_repair:null, damage:null }
  return card
}

// A hand-edited card can contain both "damage" and "damage ". Never
// choose between them or echo a possibly private field name in an error.
function ratingFields(record,allowed) {
  requireValid(Object.keys(record).every(k=>allowed.includes(k)),'Unexpected rating field')
}

function inspect(dir,clips) {
  const { check,...m } = read(dir,'monitor.json')
  const labels = Object.hasOwn(m,'C') ? ['A','B','C'] : ['A','B']
  if (Object.hasOwn(m,'source_set')) requireValid(typeof m.source_set==='string' &&
    /^[0-9a-f]{64}$/.test(m.source_set),'Invalid comparison sources')
  const { trial_id,start_frame,end_frame_exclusive,residual_lu } = m
  const frames = end_frame_exclusive-start_frame
  requireValid(m.rate===48000 && Number.isSafeInteger(start_frame) && start_frame>=0 &&
    Number.isSafeInteger(end_frame_exclusive) && frames>=48000 && frames<=48000*300,
    'Invalid comparison range')
  const loudness = labels.map(k=>{
    const v = m[k]
    requireValid(Number.isFinite(v?.trim_db) && v.trim_db<=0 && Number.isFinite(v.lufs) &&
      v.lufs>-69.9 && Number.isFinite(v.true_peak_dbtp) && v.true_peak_dbtp<0,'Invalid meter data')
    return v.lufs
  })
  const spread = Math.max(...loudness)-Math.min(...loudness)
  requireValid(spread<=0.200001 && Number(spread.toFixed(2))===residual_lu,'Invalid loudness spread')
  requireValid(typeof trial_id==='string' && check===fingerprint(dir,m,labels,clips),'Comparison files changed')

  const rating = fs.readFileSync(path.join(dir,'rating.json'))
  const card = parseEvidence(rating.toString('utf8'),'Duplicate rating field')
  requireValid(card.trial_id===trial_id && card.start_frame===start_frame &&
    card.end_frame_exclusive===end_frame_exclusive && Object.hasOwn(card,'C')===labels.includes('C'),
    'Wrong rating for this comparison')
  ratingFields(card,['trial_id','start_frame','end_frame_exclusive','preferred',...labels])
  requireValid([...labels,'tie','unsure',null].includes(card.preferred),'Invalid preferred take')
  const missing = card.preferred===null ? ['preferred'] : []
  for (const k of labels) {
    ratingFields(card[k],['damage','first_repair'])
    const { damage,first_repair } = card[k]
    requireValid(damage===null || typeof damage==='boolean','Invalid damage flag')
    requireValid(first_repair===null || (typeof first_repair==='string' && first_repair.trim()),
      'Leave an unknown repair null')
    if (damage===null) missing.push(k+'.damage')
  }
  // Use the samples from the fingerprint read and the same verified monitor
  // trims. Keep this out of passage summaries and the saved card format.
  const distinctPair = clips?.length===2 && (clips[0]!==clips[1] || m.A.trim_db!==m.B.trim_db)
  return { dir,labels,card,rating,check,sourceSet:m.source_set??null,distinctPair,
    summary:{ start_frame,end_frame_exclusive,residual_lu,takes:labels.length,missing } }
}

// Ratings remain editable between reviews. Compare the exact bytes inspected
// in this call, including when a save overlaps full-print checks or key reads.
function checkRatings(trials) {
  try {
    if (trials.every(t=>t.rating.equals(fs.readFileSync(path.join(t.dir,'rating.json'))))) return
  } catch {
    // A missing or unreadable rating can expose a private path in the error.
  }
  throw new Error('Ratings changed or became unreadable. Finish saving and review again.')
}

function revealPassage({dir,labels,card,summary}) {
  const key = read(dir,'reveal.json')
  const input = k => key[k+'_input']
  const order = labels.map(input)
  requireValid(id(key)===card.trial_id && new Set(order).size===labels.length &&
    order.every(i=>Number.isInteger(i) && i>=1 && i<=labels.length),'Mismatched take order')
  return { ...summary,
    preferred_input:labels.includes(card.preferred) ? input(card.preferred) : card.preferred,
    damaged_inputs:labels.filter(k=>card[k].damage).map(input).sort(),
    order:Object.fromEntries(labels.map(k=>[k,input(k)])) }
}

function review(dirs,reveal=false,validateRanges,validateClips) {
  requireValid(dirs.length>0,'Supply comparison folders')
  const seen = new Set()
  const clipSets=[]
  const trials = dirs.map((dir,i)=>{
    try {
      const clips=validateClips ? [] : undefined
      const trial = inspect(dir,clips)
      if (clips) clipSets.push(id(clips.sort()))
      requireValid(!seen.has(trial.card.trial_id),'Duplicate comparison')
      seen.add(trial.card.trial_id)
      return trial
    } catch (e) {
      // File and parser errors can include paths or the contents of private notes.
      throw new Error('Passage '+(i+1)+' | '+(e.code || e instanceof SyntaxError || e instanceof TypeError ?
        'Check comparison files and rating format' : e.message))
    }
  })
  const passages = trials.map(t=>t.summary)
  // Check the whole set on the same read, before opening any order keys.
  if (validateRanges) validateRanges(passages,trials.map(t=>t.sourceSet),
    trials.map(t=>({trial_id:t.card.trial_id,check:t.check})))
  if (validateClips) validateClips(clipSets,trials.every(t=>t.distinctPair))
  checkRatings(trials)
  if (passages.some(p=>p.missing.length)) return { status:'pending', passages }
  if (!reveal) return { status:'ready', passages }
  let revealed
  try {
    revealed = trials.map(revealPassage)
  } catch {
    throw new Error('Check the saved order for each comparison')
  }
  checkRatings(trials)
  return { status:'revealed', passages:revealed }
}

module.exports = { blank, review, parseEvidence, orderedSources, expectSources, printDigest }
if (require.main===module) {
  const args = process.argv.slice(2)
  const reveal = args[0]==='--reveal'
  if (reveal) args.shift()
  try { console.log(JSON.stringify(review(args,reveal))) }
  catch (e) { console.error(e.message); process.exitCode = 1 }
}
