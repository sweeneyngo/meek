// What must never go wrong with the copies, tried on a made-up GitHub: a pull request or an old master on the real site,
// a copy that nobody can tell apart, or one pull request that holds up everything else.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gather, label, labelled, linkTo, numberOn, tell } from './copies.mjs'

// GitHub would show the made-up warnings on its run.
console.log = () => {}

const REPO = 'sweeneyngo/meek'
const PAGE = '<!doctype html><html><head><title>meek</title></head><body><main></main></body></html>'
const folder = () => mkdtempSync(join(tmpdir(), 'meek-copies-'))
const read = (...path) => readFileSync(join(...path), 'utf8')
/** A site, as it is built at a commit, for the top or for a pull request. */
const siteAt = (commit, number) => (number ? labelled(PAGE, number, commit) : PAGE).replace('<main>', `<main>${commit}`)

/** A run of ci. The later it is made, the higher its number. */
let runs = 0
const run = (branch, commit, { event = 'push', went = ['success'], from = REPO, site = siteAt(commit), kept = true } = {}) => {
  runs += 1
  const latest = went.at(-1)
  return {
    id: runs * 10,
    run_number: runs,
    run_attempt: went.length,
    status: latest ? 'completed' : 'in_progress',
    conclusion: latest,
    event,
    head_branch: branch,
    head_sha: commit,
    head_repository: { full_name: from },
    went,
    site,
    kept,
  }
}
const forPull = (number, branch, commit, more) => run(branch, commit, { event: 'pull_request', site: siteAt(commit, number), ...more })
const pull = (number, ref, from = REPO) => ({ number, head: { ref, repo: { full_name: from } } })
const byBot = (body, id = 1) => ({ id, body, user: { login: 'github-actions[bot]' } })

/** GitHub, with these runs, pull requests and comments. `down` is what it answers with an error. */
function hubOf({ all = [], open = [], closed = [], comments = {}, down = /never/ }) {
  const written = []
  const byId = (id) => all.find((one) => one.id === Number(id))
  const answers = [
    // Oldest first, because GitHub doesn't promise an order.
    [/^actions\/workflows\/ci\.yml\/runs\?branch=([^&]+)/, (name) => ({ workflow_runs: all.filter(({ head_branch }) => head_branch === decodeURIComponent(name)) })],
    [/^actions\/runs\/(\d+)\/attempts\/(\d+)$/, (id, nth) => ({ conclusion: byId(id).went[nth - 1] })],
    [/^actions\/runs\/(\d+)\/artifacts\?name=site$/, (id) => ({ artifacts: byId(id).site ? [{ expired: !byId(id).kept }] : [] })],
    [/^pulls\?state=open/, () => open],
    [/^pulls\?state=closed/, () => closed],
    [/^issues\/(\d+)\/comments/, (number) => comments[number] ?? []],
  ]
  return {
    written,
    ask(path) {
      if (down.test(path)) throw new Error('502')
      const [pattern, answer] = answers.find(([pattern]) => pattern.test(path))
      return answer(...pattern.exec(path).slice(1))
    },
    write: (how, path, body) => written.push({ how, path, body }),
    fetchSite(id, to) {
      mkdirSync(join(to, 'guides'), { recursive: true })
      for (const page of ['index.html', 'guides/index.html']) writeFileSync(join(to, page), byId(id).site)
    },
  }
}
/** Which commit is at the top after this, or nothing if the site stays as it is. */
function topAfter(...all) {
  const to = folder()
  return gather(to, 'master', hubOf({ all })) && /<main>(\w+)/.exec(read(to, 'index.html'))[1]
}

test('every page of a copy says which pull request it is, and at which commit', () => {
  const to = folder()
  mkdirSync(join(to, 'guides'))
  for (const page of ['index.html', 'guides/index.html']) writeFileSync(join(to, page), PAGE)
  label(to, 27, '1a2b3c4d5e')
  for (const page of ['index.html', 'guides/index.html']) {
    assert.equal(numberOn(read(to, page)), 27)
    assert.match(read(to, page), />copy of #27 at 1a2b3c4<\/a><\/body>/)
    assert.match(read(to, page), /<meta name="robots" content="noindex" \/><\/head>/)
  }
  assert.equal(numberOn(PAGE), 0)
  assert.throws(() => labelled('<p>meek</p>', 27, '1a2b3c4d5e'), /no room/)
})

test('the newest green master goes to the top', () => {
  assert.equal(topAfter(run('master', 'a'), run('master', 'b')), 'b')
  assert.equal(topAfter(run('master', 'a'), run('master', 'b', { went: ['failure'] })), 'a')
  assert.equal(topAfter(run('master', 'a'), run('master', 'b', { went: [null] })), 'a')
})
test('an older master never takes its place, even while it is repeated or when that fails', () => {
  assert.equal(topAfter(run('master', 'a'), run('master', 'b', { went: ['success', null] })), 'b')
  assert.equal(topAfter(run('master', 'a'), run('master', 'b', { went: ['success', 'failure'] })), 'b')
  assert.equal(topAfter(run('master', 'a'), run('master', 'b', { went: ['success', null], site: null })), undefined)
  assert.throws(() => topAfter(run('master', 'a'), run('master', 'b', { kept: false })), /no green site/)
})
test('without any green master the site stays as it is', () => {
  assert.equal(topAfter(run('master', 'a', { went: [null] })), undefined)
  assert.throws(() => topAfter(run('master', 'a', { went: ['failure'] })), /no green site/)
})
test('nothing but master itself goes to the top', () => {
  const master = run('master', 'a')
  assert.equal(topAfter(master, run('master', 'b', { from: 'someone/meek' })), 'a')
  assert.equal(topAfter(master, run('master', 'b', { event: 'pull_request' })), 'a')
  assert.equal(topAfter(master, run('try-link', 'b')), 'a')
  assert.throws(() => topAfter(master, run('master', 'b', { site: siteAt('b', 27) })), /is a copy/)
})

test('every open pull request has its newest site, green or not', () => {
  const to = folder()
  const all = [run('master', 'a'), forPull(27, 'x', 'b'), forPull(27, 'x', 'c', { went: ['failure'] }), forPull(27, 'x', 'd', { went: [null], site: null })]
  assert.deepEqual(gather(to, 'master', hubOf({ all, open: [pull(27, 'x'), pull(28, 'y')] })), [{ number: 27, commit: 'c' }])
  assert.equal(numberOn(read(to, 'try/27/guides/index.html')), 27)
  assert.ok(!existsSync(join(to, 'try/28')))
})
test('a fork gets no copy, and its build is nobody else’s', () => {
  const to = folder()
  const all = [run('master', 'a'), forPull(27, 'x', 'b'), forPull(27, 'x', 'c', { from: 'someone/meek' }), forPull(31, 'z', 'd', { from: 'someone/meek' })]
  const open = [pull(27, 'x'), pull(31, 'z', 'someone/meek'), pull(32, 'x', 'someone/meek')]
  assert.deepEqual(gather(to, 'master', hubOf({ all, open })), [{ number: 27, commit: 'b' }])
  assert.ok(!existsSync(join(to, 'try/31')) && !existsSync(join(to, 'try/32')))
})
test('a copy that is wrong or can’t be had is left out, and nothing else is', () => {
  const to = folder()
  const all = [run('master', 'a'), forPull(10, 'x', 'b'), forPull(28, 'y', 'c'), forPull(29, 'z', 'd')]
  const hub = hubOf({ all, open: [pull(27, 'x'), pull(28, 'y'), pull(29, 'z')], down: /branch=y/ })
  assert.deepEqual(gather(to, 'master', hub), [{ number: 29, commit: 'd' }])
  assert.ok(!existsSync(join(to, 'try/27')) && !existsSync(join(to, 'try/28')))
  assert.match(read(to, 'index.html'), /<main>a/)
})

const COPY = { number: 27, commit: '1a2b3c4d5e' }
test('the link is said once, and changed when the copy changes', () => {
  const first = hubOf({})
  tell([COPY], first)
  assert.deepEqual(first.written, [{ how: 'POST', path: 'issues/27/comments', body: linkTo(COPY) }])
  for (const part of ['', 'guides/', 'parts/']) assert.ok(linkTo(COPY).includes(`(https://ifuxyl.dev/meek/try/27/${part})`))

  const said = { 27: [byBot('something else', 4), byBot(linkTo(COPY), 5)] }
  const same = hubOf({ comments: said })
  tell([COPY], same)
  assert.deepEqual(same.written, [])
  const pushed = { ...COPY, commit: '6f7a8b9c0d' }
  const changed = hubOf({ comments: said })
  tell([pushed], changed)
  assert.deepEqual(changed.written, [{ how: 'PATCH', path: 'issues/comments/5', body: linkTo(pushed) }])
})
test('nobody else’s comment is touched', () => {
  const hub = hubOf({ comments: { 27: [{ ...byBot(linkTo(COPY)), user: { login: 'someone' } }] } })
  tell([COPY], hub)
  assert.equal(hub.written[0].how, 'POST')
})
test('every pull request closed in the last day learns that its copy is gone, if it had one', () => {
  const now = Date.parse('2026-12-24T12:00:00Z')
  const closed = [
    { number: 27, closed_at: '2026-12-24T11:00:00Z' },
    { number: 28, closed_at: '2026-12-24T11:00:00Z' },
    { number: 20, closed_at: '2026-12-20T11:00:00Z' },
  ]
  const hub = hubOf({ closed, comments: { 27: [byBot(linkTo(COPY), 5)], 20: [byBot(linkTo(COPY), 6)] } })
  tell([], hub, now)
  assert.deepEqual(hub.written.map(({ how, path }) => `${how} ${path}`), ['PATCH issues/comments/5'])
  assert.match(hub.written[0].body, /its copy of meek is gone/)
})
test('one pull request that can’t be told doesn’t keep it from the others', () => {
  const hub = hubOf({ down: /issues\/26/ })
  tell([{ ...COPY, number: 26 }, COPY], hub)
  assert.deepEqual(hub.written.map(({ path }) => path), ['issues/27/comments'])
})
