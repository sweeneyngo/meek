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

/** Files that ci has kept. The later the run, the higher its id. `at` is the minute they were kept, which can be later. */
let runs = 0
function kept(name, branch, commit, { from = REPO, expired = false, at = runs, site = siteAt(commit) } = {}) {
  runs += 1
  const owner = (repo) => (repo === REPO ? 1 : 2)
  const run = { id: runs, head_branch: branch, head_sha: commit, repository_id: 1, head_repository_id: owner(from) }
  return { name, expired, created_at: new Date(at * 60_000).toISOString(), workflow_run: run, site }
}
const passed = (commit, more, branch = 'master') => kept('passed', branch, commit, more)
const copy = (number, commit, more) => kept(`copy-${number}`, 'x', commit, { site: siteAt(commit, number), ...more })
const pull = (number, commit) => ({ number, head: { sha: commit } })
const byBot = (body, id = 1) => ({ id, body, user: { login: 'github-actions[bot]' } })

/** GitHub, with these files, pull requests and comments. `down` is what it answers with an error. */
function hubOf({ all = [], open = [], closed = [], comments = {}, down = /never/ }) {
  const written = []
  const answers = [
    [/^actions\/artifacts\?name=([\w-]+)&/, (name) => ({ artifacts: all.filter((one) => one.name === name) })],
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
    fetch(id, name, to) {
      const { site } = all.find((one) => one.name === name && one.workflow_run.id === id)
      mkdirSync(join(to, 'guides'), { recursive: true })
      for (const page of ['index.html', 'guides/index.html']) writeFileSync(join(to, page), site)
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
    assert.match(read(to, page), />copy of #27 at 1a2b3c4<\/a><main>/)
    assert.match(read(to, page), /<meta name="robots" content="noindex" \/><\/head>/)
  }
  assert.equal(numberOn(PAGE), 0)
  assert.throws(() => labelled('<p>meek</p>', 27, '1a2b3c4d5e'), /no room/)
})

test('the label covers nothing: it comes before the page, in a line of its own', () => {
  const page = labelled(PAGE.replace('<body>', '<body class="mk">'), 27, '1a2b3c4d5e')
  const [, style] = /<body class="mk"><a id="copy-of" [^>]*style="([^"]*)"/.exec(page)
  assert.match(style, /^display:block;/)
  assert.doesNotMatch(style, /position|z-index|margin|float/)
})

test('the newest master that passed goes to the top', () => {
  const [a, b] = [passed('a'), passed('b')]
  assert.equal(topAfter(a, b), 'b')
  assert.equal(topAfter(b, a), 'b')
})
test('an older master never comes back, also not when it is tested again', () => {
  const [a, b] = [passed('a', { at: 900 }), passed('b', { at: 5 })]
  assert.equal(topAfter(a, b), 'b')
})
test('without a master that passed, the site stays as it is', () => {
  assert.equal(topAfter(), undefined)
  assert.equal(topAfter(passed('a', { expired: true })), undefined)
  assert.equal(topAfter(kept('site', 'master', 'a')), undefined)
})
test('nothing but master itself goes to the top', () => {
  const master = passed('a')
  assert.equal(topAfter(master, passed('b', { from: 'someone/meek' })), 'a')
  assert.equal(topAfter(master, passed('b', {}, 'try-link')), 'a')
  assert.throws(() => topAfter(master, passed('b', { site: siteAt('b', 27) })), /is a copy/)
})

test('every open pull request has the copy of its newest commit, or the one before while that is built', () => {
  const to = folder()
  const all = [passed('a'), copy(27, 'b', { at: 900 }), copy(27, 'c', { at: 5 }), copy(28, 'e', { at: 6 }), copy(28, 'd', { at: 7 })]
  const open = [pull(27, 'c'), pull(28, 'f'), pull(29, 'g')]
  assert.deepEqual(gather(to, 'master', hubOf({ all, open })), [{ number: 27, commit: 'c' }, { number: 28, commit: 'd' }])
  assert.equal(numberOn(read(to, 'try/27/guides/index.html')), 27)
  assert.ok(!existsSync(join(to, 'try/29')))
})
test('a fork gets no copy, and can’t replace anyone else’s', () => {
  const to = folder()
  const all = [passed('a'), copy(27, 'b'), copy(27, 'c', { from: 'someone/meek' }), copy(31, 'd', { from: 'someone/meek' })]
  assert.deepEqual(gather(to, 'master', hubOf({ all, open: [pull(27, 'c'), pull(31, 'd')] })), [{ number: 27, commit: 'b' }])
  assert.ok(!existsSync(join(to, 'try/31')))
})
test('a copy that is wrong or can’t be had is left out, and nothing else is', () => {
  const to = folder()
  const all = [passed('a'), copy(27, 'b', { site: siteAt('b', 10) }), copy(28, 'c'), copy(29, 'd')]
  const hub = hubOf({ all, open: [pull(27, 'b'), pull(28, 'c'), pull(29, 'd')], down: /copy-28/ })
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
  const now = Date.parse('2026-12-24T12:00:00Z')
  const closed = [24, 25].map((number) => ({ number, closed_at: '2026-12-24T11:00:00Z' }))
  const hub = hubOf({ closed, comments: { 25: [byBot(linkTo(COPY), 5)] }, down: /issues\/2[46]/ })
  tell([{ ...COPY, number: 26 }, COPY], hub, now)
  assert.deepEqual(hub.written.map(({ path }) => path), ['issues/27/comments', 'issues/comments/5'])
})
