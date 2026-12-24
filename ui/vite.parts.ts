import { readFileSync } from 'node:fs'
import vue from '@vitejs/plugin-vue'
import { type Plugin, defineConfig } from 'vite'

/** Puts the license of every typeface in fonts.css beside the page. */
function licenses(): Plugin {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  return {
    name: 'typeface-licenses',
    generateBundle() {
      const packages = new Set([...read('src/parts/fonts.css').matchAll(/url\('(@[\w-]+\/[\w-]+)/g)].map(([, name = '']) => name))
      const source = [...packages].map((name) => `${name}\n\n${read(`node_modules/${name}/LICENSE`)}`).join(`\n\n${'-'.repeat(60)}\n\n`)
      this.emitFile({ type: 'asset', fileName: 'typefaces.txt', source })
    },
  }
}

/** The parts page, on its own: it needs neither core nor a song. Not in `dist`, because all of that goes into `meek`. */
export default defineConfig({
  root: 'parts',
  base: './',
  plugins: [vue(), licenses()],
  build: { target: 'es2022', outDir: '../dist-parts', emptyOutDir: true },
  server: { fs: { allow: ['..', '../../docs/logo'] } },
})
