import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { licenses } from './vite.licenses.ts'

/** The parts page, on its own: it needs neither core nor a song. Not in `dist`, because all of that goes into `meek`. */
export default defineConfig({
  root: 'parts',
  base: './',
  plugins: [vue(), licenses()],
  build: { target: 'es2022', outDir: '../dist-parts', emptyOutDir: true },
  server: { fs: { allow: ['..', '../../docs/logo'] } },
})
