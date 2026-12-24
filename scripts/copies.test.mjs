// What must never go wrong with the copies: a pull request at the top of the site, or a copy that nobody can tell apart.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { labelled, linkTo, numberOn, ownBuilds, topOf } from './copies.mjs'

const COMMIT = '1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d'
const PAGE = '<!doctype html><html><head><title>meek</title></head><body><main></main></body></html>'
const build = (id, { expired = false, from = 1, branch = 'master', run = id * 10 } = {}) => ({
  id,
  expired,
  workflow_run: { id: run, repository_id: 1, head_repository_id: from, head_branch: branch },
})
const idsOf = (builds) => builds.map(({ id }) => id)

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
test('the newest build counts, wherever it is in the list', () => {
  assert.deepEqual(idsOf(ownBuilds([build(2), build(9), build(4)])), [9, 4, 2])
})
test("a fork's build never counts, whatever it calls itself", () => {
  assert.deepEqual(idsOf(ownBuilds([build(9, { from: 2 }), build(8, { from: null }), build(4)])), [4])
})
test('a build that GitHub no longer keeps is passed over', () => {
  assert.deepEqual(idsOf(ownBuilds([build(9, { expired: true }), build(4)])), [4])
})
test('only a green build of the branch itself goes to the top', () => {
  const builds = [build(9), build(8, { branch: 'try-link' }), build(4), build(2)]
  assert.equal(topOf(builds, 'master', (run) => run !== 90).id, 4)
  assert.equal(topOf(builds, 'master', () => false), undefined)
})
test('the comment links to the copy, its guides and its parts, and names the commit', () => {
  const text = linkTo({ number: 27, commit: COMMIT })
  for (const part of ['', 'guides/', 'parts/']) assert.ok(text.includes(`(https://ifuxyl.dev/meek/try/27/${part})`))
  assert.ok(text.includes(COMMIT))
})
