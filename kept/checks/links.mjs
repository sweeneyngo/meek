// Every link and picture in these pages: is the file there, and the heading?
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
const slug = (t) => t.trim().toLowerCase().replace(/[`*]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-')
let n = 0, bad = 0
for (const f of process.argv.slice(2)) {
  const text = readFileSync(f, 'utf8').replace(/```[\s\S]*?```/g, '')
  const all = [...text.matchAll(/\]\(([^)\s]+)\)|(?:src|href)="([^"]+)"/g)].map((m) => m[1] || m[2])
  for (const link of all) {
    if (/^https?:/.test(link)) continue
    n++
    const [path, hash] = link.split('#')
    const file = path ? resolve(dirname(f), path) : resolve(f)
    if (!existsSync(file)) { bad++; console.log(`${f}: ${link} is not there`); continue }
    if (hash && !statSync(file).isDirectory()) {
      const heads = [...readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '').matchAll(/^#+ (.+)$/gm)].map((m) => slug(m[1]))
      if (!heads.includes(hash)) { bad++; console.log(`${f}: ${link} has no such heading`) }
    }
  }
  for (const m of text.matchAll(/<img (?![^>]*alt="[^"]{8,}")[^>]*>/g)) { bad++; console.log(`${f}: a picture without a sentence: ${m[0].slice(0, 80)}`) }
}
console.log(`${n} links and pictures, ${bad} wrong`)
