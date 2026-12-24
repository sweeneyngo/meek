import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

const meek = 'http://127.0.0.1:7878'

export default defineConfig({
  base: './',
  plugins: [vue()],
  // The logo is outside of this folder.
  server: { fs: { allow: ['.', '../docs/logo'] }, proxy: { '/api': { target: meek, changeOrigin: true, headers: { origin: meek } } } },
  build: { target: 'es2022' },
  worker: { format: 'es' },
})
