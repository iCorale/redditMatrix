import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'vite'
import { checkAssets } from './check-assets.mjs'

const [, , target, staging] = process.argv
if (!['pages', 'native'].includes(target)) throw new Error('Expected pages or native')
const native = target === 'native'
const capacitor = JSON.parse(await readFile('capacitor.config.json', 'utf8'))
const outDir = staging || (native ? capacitor.webDir : 'dist-pages')
if (existsSync(join(outDir, '.git')) || (staging && (await readdir(staging)).length)) {
  throw new Error('Refusing to overwrite ' + outDir)
}
await build({
  mode: native ? 'native' : 'production',
  build: { outDir, emptyOutDir: !staging }
})
const count = await checkAssets(outDir, native ? '/' : '/redditMatrix/')
console.log('Verified ' + count + ' ' + target + ' assets')
