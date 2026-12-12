import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'

// Use the same TypeScript and Sass setup for svelte-check and the Vite build.
export default {
  preprocess: vitePreprocess(),
  compilerOptions: { runes: true }
}
