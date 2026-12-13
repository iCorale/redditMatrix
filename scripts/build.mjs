import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'vite'
import { checkAssets } from './check-assets.mjs'

const [, , target, staging] = process.argv
if (target !== 'pages') throw new Error('Expected pages')
const outDir = staging || 'dist-pages'
if (existsSync(join(outDir, '.git')) || (staging && (await readdir(staging)).length)) {
  throw new Error('Refusing to overwrite ' + outDir)
}
await build({ build: { outDir, emptyOutDir: !staging } })
const count = await checkAssets(outDir, '/redditMatrix/')
console.log('Verified ' + count + ' pages assets')
