import { defineConfig } from 'vite'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import Icons from 'unplugin-icons/vite'

const __dirname = dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ mode }) => ({
  base: mode === 'production' ? '/redditMatrix/' : '/',
  plugins: [
    svelte({
      onwarn: (warning, handler) => {
        if (warning.code.startsWith('a11y-')) return
        handler(warning)
      }
    }),
    Icons({ compiler: 'svelte' }),
  ],
  css: {
    preprocessorOptions: {
      scss: {
        api: 'modern-compiler'
      }
    }
  },
  publicDir: './assets/',
  build: {
    outDir: mode === 'native' ? 'dist-native' : 'dist-pages'
  },
  resolve: {
    alias: {
      '@components': resolve(__dirname, 'src/components'),
      '@store': resolve(__dirname, 'src/store'),
      '@utils': resolve(__dirname, 'src/utils')
    }
  },
  assetsInclude: ['**/*.svg'],
  optimizeDeps: {
    exclude: ['@roxi/routify', 'fsevents']
  }
}))
