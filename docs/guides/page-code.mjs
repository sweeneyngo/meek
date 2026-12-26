// The page's own modules, for the guides to run instead of repeating what they do.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { read } from './words.mjs'

/** Vite finds `./desk` as `./desk.ts`. Node has to be told. */
registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('.') && context.parentURL && !/\.\w+$/.test(name)) {
      const file = new URL(`${name}.ts`, context.parentURL)
      if (existsSync(fileURLToPath(file))) return next(file.href, context)
    }
    return next(name, context)
  },
})

/** One of the page's modules, to use here. */
export const pageModule = (name) => import(new URL(`../../ui/src/${name}.ts`, import.meta.url))

/** Some of them as plain JavaScript in a folder, to use in a guide, with every module that they use themselves. */
export function writeModules(names, folder) {
  const all = new Set(names)
  // What is added on the way gets its turn too.
  for (const name of all) {
    const code = stripTypeScriptTypes(read(`ui/src/${name}.ts`)).replace(/(from '\.[^']+)'/g, "$1.js'")
    for (const [, used] of code.matchAll(/from '(\.[^']+)\.js'/g)) all.add(posix.join(posix.dirname(name), used))
    const file = join(folder, `${name}.js`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, code)
  }
}
