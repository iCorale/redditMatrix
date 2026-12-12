import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../extension/background.js', import.meta.url), 'utf8')
const icon = 'https://styles.redditmedia.com/t5_2qh87/styles/communityIcon_earth.png?width=128&s=test'
const oldIcon = 'https://b.thumbs.redditmedia.com/earth.png'

test('community icon lookup is scoped to the intended public subreddit and returns no other metadata', async () => {
  let data = { display_name: 'Space', community_icon: icon.replace('&', '&amp;'), icon_img: oldIcon }
  const context = vm.createContext({
    importScripts() {},
    chrome: { runtime: { onMessage: { addListener() {} } } },
    async fetch(url) {
      assert.equal(url, 'https://www.reddit.com/r/space/about.json?raw_json=1')
      return Response.json({ data })
    }
  })
  vm.runInContext(source, context)
  const run = async () => JSON.parse(JSON.stringify(await context.relatedFor('https://www.reddit.com/r/space/related.json?fields=icon')))
  assert.deepEqual(await run(), { icons: [icon, oldIcon] })
  data.community_icon = 'https://www.redditstatic.com/avatars/defaults/default.png'
  assert.deepEqual(await run(), { icons: [oldIcon] })
  data.icon_img = 'https://images.example/photo.png'
  assert.deepEqual(await run(), { icons: [] })
  data = { ...data, community_icon: icon, over18: true }
  assert.deepEqual(await run(), { icons: [icon] })
  data = { ...data, display_name: 'other' }
  assert.equal(await run(), null)
})
