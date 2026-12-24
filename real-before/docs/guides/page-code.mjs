// The page's own modules, for the guides to run instead of repeating what they do.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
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

/** Some of them as plain JavaScript in a folder, to use in a guide. */
export function writeModules(names, folder) {
  mkdirSync(folder, { recursive: true })
  for (const name of names) {
    const code = stripTypeScriptTypes(read(`ui/src/${name}.ts`)).replace(/(from '\.\/\w+)'/g, "$1.js'")
    writeFileSync(join(folder, `${name}.js`), code)
  }
}
