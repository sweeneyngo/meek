// Read-only advice for linked Space bypass previews. Ordinary listening
// review remains available even if the editable projects have since changed.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {parseEvidence,printDigest} = require('./listen.cjs')
const {reviewPreview} = require('./preview-link.cjs')

function check(ok) {
  if (!ok) throw new Error('Unverified preview projects')
}
const digest = x=>typeof x==='string' && /^[0-9a-f]{64}$/.test(x)

// Never follow an arbitrary path from a manifest or project.
function sources(manifest) {
  check(manifest.schema===1)
  return ['vocal','instrumental'].map(role=>{
    const m=manifest[role]
    check([role+'.wav',role+'.flac'].includes(m?.file) && digest(m.sha256))
    return [role,m.file,m.sha256]
  })
}

function sealProjects(link,original,trial,manifest) {
  check([link,original,trial].every(digest) && original!==trial)
  const values=['aa-projects-v1',link,['Space',original],['Trial',trial],sources(manifest)]
  return createHash('sha256').update(JSON.stringify(values)).digest('hex')
}

function stamp(file) {
  const s=fs.lstatSync(file,{bigint:true})
  check(s.isFile() && s.size>0n && s.nlink===1n)
  return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':')
}

function verifyProjects(root) {
  const session=path.join(root,'session'), trial=path.join(root,'trial')
  for (const dir of [session,trial]) check(fs.lstatSync(dir).isDirectory())
  const versions=new Map()
  function file(dir,name) {
    const p=path.join(dir,name)
    versions.set(p,stamp(p))
    return p
  }
  function receipt(name) {
    const raw=fs.readFileSync(file(trial,name),'utf8')
    check(raw.length===65 && raw.endsWith('\n') && digest(raw.slice(0,-1)))
    return raw.slice(0,-1)
  }
  const expected=receipt('projects.sha256')
  const manifest=parseEvidence(fs.readFileSync(file(session,'manifest.json'),'utf8'),'Duplicate manifest field')
  const hash=name=>printDigest(file(session,name))
  check(expected===sealProjects(receipt('listen.sha256'),hash('Space.rpp'),hash('Trial.rpp'),manifest))
  for (const [,name,sha] of sources(manifest)) check(hash(name)===sha)
  return ()=>{ for (const [p,version] of versions) check(stamp(p)===version) }
}

function consensus(passages) {
  const choices=new Set(passages.map(p=>p.preferred_input))
  if (choices.has('unsure')) return 'unsure'
  if (choices.has(1) && choices.has(2)) return 'conflict'
  if (choices.size>1) return 'partial_tie'
  if (choices.has('tie')) return 'tie'
  return choices.has(1)?'original':'revision'
}

function verdict(passages,distinct) {
  const preference=consensus(passages)
  const damage=new Set(passages.flatMap(p=>p.damaged_inputs))
  const original=damage.has(1), revision=damage.has(2)
  // Each preference needs distinct playback, including a separate EQ control.
  // Damage to the revision alone remains independent grounds for rollback.
  let recommendation=null
  if (!original && preference!=='unsure' && preference!=='conflict') {
    if (revision || (distinct && preference==='original')) recommendation='reopen_original'
    else if (distinct && preference==='revision') recommendation='audition_revision'
  }
  return {status:'revealed',preference,damage:{original,revision},recommendation}
}

function main(args) {
  try {
    const reveal=args[0]==='--reveal'
    const root=args[reveal?1:0]
    check(args.length===(reveal?2:1) && typeof root==='string' && root && !root.startsWith('--'))
    const unchanged=verifyProjects(root)
    unchanged()
    let distinct=false
    const result=reviewPreview(root,reveal,value=>{ distinct=value })
    unchanged()
    return reveal && result.status==='revealed' ? verdict(result.passages,distinct) : {status:result.status,recommendation:null}
  } catch {
    return {status:'unverified',recommendation:null}
  }
}

module.exports={sealProjects,main}
if (require.main===module) {
  const result=main(process.argv.slice(2))
  console.log(JSON.stringify(result))
  if (result.status==='unverified') process.exitCode=1
}
