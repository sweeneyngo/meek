import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { licenses } from './vite.licenses.ts'

const meek = 'http://127.0.0.1:7878'

export default defineConfig({
  base: './',
  plugins: [vue(), licenses()],
  // The logo is outside of this folder.
  server: { fs: { allow: ['.', '../docs/logo'] }, proxy: { '/api': { target: meek, changeOrigin: true, headers: { origin: meek } } } },
  // The page as it is, and the one it is being rebuilt to.
  build: { target: 'es2022', rolldownOptions: { input: ['index.html', 'new.html'] } },
  worker: { format: 'es' },
})
