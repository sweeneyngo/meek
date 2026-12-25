// A built site at an address of its own on this computer, and Chrome to open it in.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, resolve } from 'node:path'

const { chromium } = createRequire(new URL('../ui/package.json', import.meta.url))('playwright')
const KINDS = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
}

export async function openSite(built, options = {}) {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, 'http://here').pathname).replace(/\/$/, '/index.html')
    try {
      const file = readFileSync(join(resolve(built), path))
      response.writeHead(200, { 'Content-Type': KINDS[extname(path)] ?? 'application/octet-stream' }).end(file)
    } catch {
      response.writeHead(path === '/favicon.ico' ? 204 : 404).end()
    }
  })
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
  const { chrome, close } = await chromeAt('', options)
  return { address: `http://127.0.0.1:${server.address().port}/`, chrome, close: () => close().then(() => void server.close()) }
}

/** Chrome, for a page that someone else serves. */
export async function chromeAt(address, options = {}) {
  const chrome = await chromium.launch({ channel: 'chrome', ...options })
  return { address, chrome, close: () => chrome.close() }
}
