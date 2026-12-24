// Every open pull request gets its own copy of the site, to look at and listen to: ci builds it, and pages puts it online.
//   node scripts/copies.mjs label <folder> <number> <commit>  writes on every page which pull request it is a copy of
//   node scripts/copies.mjs gather <folder> <branch>          the branch's site at the top, the copies under try/<number>
//   node scripts/copies.mjs tell                              puts the address of every copy on its pull request
// The last two run in pages.yml and need gh. `node --test scripts/copies.test.mjs` tests what they go by.
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = process.env.GITHUB_REPOSITORY ?? 'sweeneyngo/meek'
const HOME = 'https://ifuxyl.dev/meek/'

const gh = (...words) => execFileSync('gh', words, { encoding: 'utf8', maxBuffer: 2 ** 26 })
const ask = (path) => JSON.parse(gh('api', `repos/${REPO}/${path}`))

/* ---------- the label ---------- */
const STYLE =
  'position:fixed;right:0;bottom:0;z-index:99;padding:2px 8px;background:#f2ede4;color:#0c0a0a;font:13px/20px ui-monospace,Menlo,Consolas,monospace;text-decoration:none'

/** A page that says which pull request it is a copy of, and that search engines leave alone. */
export function labelled(page, number, commit) {
  if (!page.includes('</head>') || !page.includes('</body>')) throw new Error('there is no room for the label')
  const label = `<a id="copy-of" href="https://github.com/${REPO}/pull/${number}" style="${STYLE}">copy of #${number} at ${commit.slice(0, 7)}</a>`
  return page
    .replace('</head>', '<meta name="robots" content="noindex" /></head>')
    .replace('</body>', () => `${label}</body>`)
}
/** Which pull request a page says it is a copy of. The real site's pages say nothing. */
export const numberOn = (page) => Number(/<a id="copy-of" href="[^"]*\/pull\/(\d+)"/.exec(page)?.[1] ?? 0)

function label(folder, number, commit) {
  const pages = readdirSync(folder, { recursive: true }).filter((name) => name.endsWith('.html'))
  for (const name of pages) {
    const path = join(folder, name)
    writeFileSync(path, labelled(readFileSync(path, 'utf8'), number, commit))
  }
  console.log(`copy of #${number} is on ${pages.join(', ')}`)
}

/* ---------- putting the site together ---------- */
/** What this repository has built itself and GitHub still keeps. A fork can give its files any name it likes. */
export const ownBuilds = (artifacts) =>
  artifacts.filter(({ expired, workflow_run: run }) => !expired && run.head_repository_id === run.repository_id)

/**
 * The build of the newest commit that has a good one. `commits` starts with the newest, and that order counts: an old
 * commit that is built again later has a newer build.
 */
export function newestOf(commits, builds, isGood = () => true) {
  for (const commit of commits) {
    const build = builds.find(({ workflow_run: run }) => run.head_sha === commit && isGood(run))
    if (build) return build
  }
}

const builtAs = (name) => ownBuilds(ask(`actions/artifacts?name=${name}&per_page=100`).artifacts)
/** Fetches a build into a folder, and says which pull request it is a copy of. */
function fetchInto(folder, { name, workflow_run: run }) {
  gh('run', 'download', String(run.id), '--repo', REPO, '--name', name, '--dir', folder)
  return numberOn(readFileSync(join(folder, 'index.html'), 'utf8'))
}

/** A copy that can't be had is left out, so that it never keeps the real site from going up. */
function copyOf({ number, head }, folder) {
  const commits = ask(`pulls/${number}/commits?per_page=100`).map(({ sha }) => sha)
  const build = newestOf([head.sha, ...commits.reverse()], builtAs(`site-${number}`))
  if (!build) return []
  const to = join(folder, 'try', String(number))
  try {
    const says = fetchInto(to, build)
    if (says !== number) throw new Error(`it says that it is a copy of #${says}`)
    return [{ number, commit: build.workflow_run.head_sha }]
  } catch (problem) {
    rmSync(to, { recursive: true, force: true })
    console.log(`::warning::#${number} gets no copy: ${problem.message}`)
    return []
  }
}

function gather(folder, branch) {
  const commits = ask(`commits?sha=${branch}&per_page=100`).map(({ sha }) => sha)
  const isGreen = (run) => run.head_branch === branch && ask(`actions/runs/${run.id}`).conclusion === 'success'
  const top = newestOf(commits, builtAs(`site-${branch}`), isGreen)
  if (!top) throw new Error(`ci has no green site of ${branch}. Run ci on it, and this starts again by itself.`)
  if (fetchInto(folder, top)) throw new Error('what should go to the top is a copy')
  const copies = ask('pulls?state=open&per_page=100').flatMap((pull) => copyOf(pull, folder))
  console.log(`top: ${branch} at ${top.workflow_run.head_sha}`)
  for (const { number, commit } of copies) console.log(`try/${number}: ${commit}`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `copies=${JSON.stringify(copies)}\n`)
}

/* ---------- the link on the pull request ---------- */
const MARK = '<!-- a copy to try -->'
const GONE = `${MARK}\nThis pull request is merged or closed, so its copy of meek is gone.`
export function linkTo({ number, commit }) {
  const at = `${HOME}try/${number}/`
  return `${MARK}
**[Try it](${at})**, or go straight to its [guides](${at}guides/) or [parts page](${at}parts/).

This is a copy of meek with this pull request in it, built from ${commit}. A new push replaces it after a few minutes. It goes away when this is merged or closed.`
}

/** Says it in one comment, which is changed later. Nothing is said about a copy that was never there. */
function say(number, text) {
  const isOurs = ({ body, user }) => body.startsWith(MARK) && user?.login === 'github-actions[bot]'
  const said = ask(`issues/${number}/comments?per_page=100`).find(isOurs)
  if (said?.body === text || (!said && text === GONE)) return
  const [how, path] = said ? ['PATCH', `issues/comments/${said.id}`] : ['POST', `issues/${number}/comments`]
  gh('api', '-X', how, `repos/${REPO}/${path}`, '-f', `body=${text}`)
  console.log(`#${number}: ${text === GONE ? 'its copy is gone' : 'its copy is up'}`)
}
function tell() {
  const { COPIES, CLOSED } = process.env
  for (const copy of JSON.parse(COPIES)) say(copy.number, linkTo(copy))
  if (CLOSED) say(CLOSED, GONE)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , what, ...words] = process.argv
  const doing = { label, gather, tell }[what]
  if (!doing) throw new Error('say what to do: label, gather or tell')
  doing(...words)
}
