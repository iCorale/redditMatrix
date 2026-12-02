import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { WASI } from 'node:wasi'

// 37 x 31 greyscale gradient. Odd edges exercise MCU alignment and rounding.
const source = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/wAALCAAfACUBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn34eeFP9V+79O1fWHw88Kf6r936dqs/tL/ABYm+E/wvtfBXhW7uLXxj4kiPlXlnOiS6Zaq6iSYjl1aQb442AXkSMrq0QB+WPh54U/1X7v07V9QeF/Cn/EmH7v07V578PPCn+q/d+navpC1uND+Hnw41Xxt4kfydM0i0a6mwyK8m0fLHHvZVMjttRFJG5mUd6+CdZ8TeIvjD8XNR8c+IpLhmupStnZyyiRbC1DExWyEKo2oGxkKNzFnI3MxPvHw88Kf6r936dq+oPC/hT/iTD936dq89+HnhT/Vfu/TtXgH7XXxKt/GHjuy+D3h4b9M8NXf2jU7lXikjub4xhVRCoLL5CvKjfMMu7qyDy1Y4Hw88Kf6r936dq+sPh54U/1X7v07V8ofH79oXxf4v+LE+m/C7xj4g8P+GdC36fFLo+qGBNTmV2El1vtyN8bYURgs42oHG0yMo+nPjb471H4J/s4z+JPDyKuv6hdxaTplw0KzR200iu7SurMB8sUUpXhhv2blZd1fEHw88MJ+6+Ve1fWHw88MJ+6+Ve1aP7TXxN1H4RfBrT/D3hhr6z8R+K/Nt7TVbSRY/sEMJiM7hjlvMZZVRdoBXezh1ZFDfIHhfwwn9jD5V7V//9k=', 'base64')

test('a viewport crop agrees with the same pixels in a scaled JPEG decode', async () => {
  const wasi = new WASI({ version: 'preview1' })
  const binary = await readFile(new URL('../../src/utils/photo/jpeg.wasm', import.meta.url))
  const { instance } = await WebAssembly.instantiate(binary, {
    ...wasi.getImportObject(),
    env: { emscripten_notify_memory_growth() {} }
  })
  wasi.initialize(instance)
  const { memory, malloc, decode_region } = instance.exports
  const input = malloc(source.length)
  new Uint8Array(memory.buffer, input, source.length).set(source)

  for (const d of [1, 2, 4, 8]) {
    const width = Math.ceil(37 / d), height = Math.ceil(31 / d)
    const full = decode_region(input, source.length, 37, 31, d, 0, 0, width, height, 1)
    for (const step of [1, 2]) {
      const x = 3, y = 1, w = width - x, h = height - y
      const crop = decode_region(input, source.length, 37, 31, d, x, y, w, h, step)
      const rgba = new Uint32Array(memory.buffer)
      for (let row = 0; row < h; row += step) {
        for (let col = 0; col < w; col += step) {
          const offset = (row / step) * Math.ceil(w / step) + col / step
          assert.equal(rgba[crop / 4 + offset], rgba[full / 4 + (y + row) * width + x + col])
        }
      }
    }
  }
})
