import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
const t = await phone(b, {})
console.log('title', await t.title(), '| last', await t.last(), '| errors', t.errors)
await t.shot('first')
await b.close()
