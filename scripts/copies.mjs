// Every open pull request gets its own copy of the site, to look at and listen to: ci builds it, and pages puts it online.
//   node scripts/copies.mjs label <folder> <number> <commit>  writes on every page which pull request it is a copy of
//   node scripts/copies.mjs gather <folder> <branch>          the branch's site at the top, the copies under try/<number>
//   node scripts/copies.mjs tell                              puts the address of every copy on its pull request
// The last two run in pages.yml and need gh. `node --test scripts/copies.test.mjs` tries all three on a made-up GitHub.
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = 'sweeneyngo/meek'
const HOME = 'https://ifuxyl.dev/meek/'
const DAY = 24 * 60 * 60 * 1000

const gh = (...words) => execFileSync('gh', words, { encoding: 'utf8', maxBuffer: 2 ** 26 })
/** All that is asked of GitHub. */
const github = {
  ask: (path) => JSON.parse(gh('api', `repos/${REPO}/${path}`)),
  write: (how, path, body) => gh('api', '-X', how, `repos/${REPO}/${path}`, '-f', `body=${body}`),
  fetch: (run, name, folder) => gh('run', 'download', String(run), '--repo', REPO, '--name', name, '--dir', folder),
}
/** Does something for one pull request. If that goes wrong, the others and the real site go on without it. */
function attempt(number, doing) {
  try {
    return doing()
  } catch ({ message }) {
    console.log(`::warning::#${number}: ${message.split('\n')[0]}`)
  }
}

/* ---------- the label ---------- */
/** A line of its own above the page. In a corner it would lie over whatever a page keeps there. The ring of the keyboard is inside, as a header can cover what is below. */
const STYLE =
  'display:block;padding:2px 12px;background:#f2ede4;color:#0c0a0a;font:13px/20px ui-monospace,Menlo,Consolas,monospace;text-decoration:none;box-shadow:none;outline-color:#0c0a0a;outline-offset:-3px'

/** A page that says which pull request it is a copy of, and that search engines leave alone. */
export function labelled(page, number, commit) {
  const [body] = /<body[^>]*>/.exec(page) ?? []
  if (!page.includes('</head>') || !body) throw new Error('there is no room for the label')
  const label = `<a id="copy-of" href="https://github.com/${REPO}/pull/${number}" style="${STYLE}">copy of #${number} at ${commit.slice(0, 7)}</a>`
  return page
    .replace('</head>', '<meta name="robots" content="noindex" /></head>')
    .replace(body, () => `${body}${label}`)
}
/** Which pull request a page says it is a copy of. The real site's pages say nothing. */
export const numberOn = (page) => Number(/<a id="copy-of" href="[^"]*\/pull\/(\d+)"/.exec(page)?.[1] ?? 0)
const numberOf = (site) => numberOn(readFileSync(join(site, 'index.html'), 'utf8'))

export function label(folder, number, commit) {
  const pages = readdirSync(folder, { recursive: true }).filter((name) => name.endsWith('.html'))
  for (const name of pages) {
    const path = join(folder, name)
    writeFileSync(path, labelled(readFileSync(path, 'utf8'), number, commit))
  }
  console.log(`copy of #${number} is on ${pages.join(', ')}`)
}

/* ---------- putting the site together ---------- */
/** What ci has kept under a name, for 90 days. A fork can use any name, so only what this repository built itself counts. */
const keptAs = (hub, name) =>
  hub
    .ask(`actions/artifacts?name=${name}&per_page=100`)
    .artifacts.filter(({ expired, workflow_run: run }) => !expired && run.head_repository_id === run.repository_id)

/** ci keeps a site as `passed` when nothing was red. The newest run counts, and repeating an old one doesn't make it newer. */
function topOf(hub, branch) {
  const all = keptAs(hub, 'passed').map(({ workflow_run: run }) => run)
  return all.filter(({ head_branch: from }) => from === branch).sort((a, b) => b.id - a.id)[0]
}

/** The copy built from the newest commit, or the one before it while that is being built. */
function copyOf(hub, { number, head }, folder) {
  const [name, to] = [`copy-${number}`, join(folder, 'try', String(number))]
  const commit = attempt(number, () => {
    const all = keptAs(hub, name).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    const run = (all.find((one) => one.workflow_run.head_sha === head.sha) ?? all[0])?.workflow_run
    if (!run) return
    hub.fetch(run.id, name, to)
    if (numberOf(to) !== number) throw new Error(`what was built for it says that it is a copy of #${numberOf(to)}`)
    return run.head_sha
  })
  if (!commit) rmSync(to, { recursive: true, force: true })
  return commit ? [{ number, commit }] : []
}

/** Puts the site together and says which copies are in it, or nothing if the site has to stay as it is. */
export function gather(folder, branch, hub = github) {
  const top = topOf(hub, branch)
  if (!top) {
    console.log(`::warning::The site stays as it is: ci has kept none of ${branch} that passed. If it isn't running, start it by hand.`)
    return
  }
  hub.fetch(top.id, 'passed', folder)
  if (numberOf(folder)) throw new Error('what should go to the top is a copy')
  const copies = hub.ask('pulls?state=open&per_page=100').flatMap((pull) => copyOf(hub, pull, folder))
  console.log(`top: ${branch} at ${top.head_sha}`)
  for (const { number, commit } of copies) console.log(`try/${number}: ${commit}`)
  return copies
}

/* ---------- the link on the pull request ---------- */
const MARK = '<!-- a copy to try -->'
const GONE = `${MARK}\nThis pull request is merged or closed, so its copy of meek is gone.`
export function linkTo({ number, commit }) {
  const at = `${HOME}try/${number}/`
  return `${MARK}
**[Try it](${at})**, or go straight to [the page in its new look](${at}new.html), the [guides](${at}guides/) or the [parts page](${at}parts/).

This is a copy of meek with this pull request in it, built from ${commit}. A new push replaces it after a few minutes. It goes away when this is merged or closed.`
}

/** Says it in one comment, which is changed later. Nothing is said about a copy that was never there. */
function say(hub, number, text) {
  const isOurs = ({ body, user }) => body.startsWith(MARK) && user?.login === 'github-actions[bot]'
  const said = hub.ask(`issues/${number}/comments?per_page=100`).find(isOurs)
  if (said?.body === text || (!said && text === GONE)) return
  if (said) hub.write('PATCH', `issues/comments/${said.id}`, text)
  else hub.write('POST', `issues/${number}/comments`, text)
  console.log(`#${number}: ${text === GONE ? 'its copy is gone' : 'its copy is up'}`)
}
/** Tells every pull request with a copy, and all that were closed in the last day: a run that waits can be replaced. */
export function tell(copies, hub = github, now = Date.now()) {
  for (const copy of copies) attempt(copy.number, () => say(hub, copy.number, linkTo(copy)))
  for (const { number, closed_at: closed } of hub.ask('pulls?state=closed&sort=updated&direction=desc&per_page=50')) {
    if (now - Date.parse(closed) < DAY) attempt(number, () => say(hub, number, GONE))
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , what, ...words] = process.argv
  if (what === 'label') label(...words)
  else if (what === 'tell') tell(JSON.parse(process.env.COPIES))
  else if (what === 'gather') {
    const copies = gather(...words)
    if (copies) appendFileSync(process.env.GITHUB_OUTPUT, `copies=${JSON.stringify(copies)}\n`)
  } else throw new Error('say what to do: label, gather or tell')
}
