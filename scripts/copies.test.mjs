// What must never go wrong with the copies: a pull request at the top of the site, or a copy that nobody can tell apart.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { labelled, linkTo, newestOf, numberOn, ownBuilds } from './copies.mjs'

const COMMIT = '1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d'
const PAGE = '<!doctype html><html><head><title>meek</title></head><body><main></main></body></html>'
const build = (commit, { expired = false, from = 1 } = {}) => ({
  expired,
  workflow_run: { repository_id: 1, head_repository_id: from, head_sha: commit },
})
const commitsOf = (builds) => builds.map(({ workflow_run: run }) => run.head_sha)

test('a copy says which pull request it is of, and at which commit', () => {
  const page = labelled(PAGE, 27, COMMIT)
  assert.equal(numberOn(page), 27)
  assert.match(page, />copy of #27 at 1a2b3c4<\/a><\/body>/)
  assert.match(page, /<meta name="robots" content="noindex" \/><\/head>/)
})
test('the real site says nothing', () => assert.equal(numberOn(PAGE), 0))
test('a page without room for the label is refused', () => {
  assert.throws(() => labelled('<p>meek</p>', 27, COMMIT), /no room/)
})
test("a fork's build never counts, whatever it calls itself", () => {
  assert.deepEqual(commitsOf(ownBuilds([build('c', { from: 2 }), build('b', { from: null }), build('a')])), ['a'])
})
test('a build that GitHub no longer keeps is passed over', () => {
  assert.deepEqual(commitsOf(ownBuilds([build('b', { expired: true }), build('a')])), ['a'])
})
test('an old commit that was built again last does not come back', () => {
  assert.deepEqual(commitsOf([newestOf(['c', 'b', 'a'], [build('a'), build('b')])]), ['b'])
})
test('a build that is not good makes way for the one before it, or for none', () => {
  const builds = [build('a'), build('b'), build('c')]
  assert.deepEqual(commitsOf([newestOf(['c', 'b', 'a'], builds, (run) => run.head_sha !== 'c')]), ['b'])
  assert.equal(newestOf(['c', 'b', 'a'], builds, () => false), undefined)
})
test('the build of a commit that is no longer in the branch is not used', () => {
  assert.equal(newestOf(['c'], [build('a')]), undefined)
})
test('the comment links to the copy, its guides and its parts, and names the commit', () => {
  const text = linkTo({ number: 27, commit: COMMIT })
  for (const part of ['', 'guides/', 'parts/']) assert.ok(text.includes(`(https://ifuxyl.dev/meek/try/27/${part})`))
  assert.ok(text.includes(COMMIT))
})
