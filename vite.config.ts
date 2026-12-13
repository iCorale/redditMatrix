import { architecturePlugin } from './scripts/check-architecture.mjs'
import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import Icons from 'unplugin-icons/vite'

export default defineConfig(({ mode }) => ({
  base: mode === 'production' ? '/redditMatrix/' : '/',
  plugins: [
    svelte(),
    architecturePlugin(),
    Icons({ compiler: 'svelte' }),
  ],
  publicDir: './assets/',
  build: {
    outDir: mode === 'native' ? 'dist-native' : 'dist-pages'
  },
  resolve: { tsconfigPaths: true }
}))
