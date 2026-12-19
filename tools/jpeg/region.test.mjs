import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { WASI } from 'node:wasi'

// 37 x 31 greyscale gradient. Odd edges exercise MCU alignment and rounding.
const source = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/wAALCAAfACUBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn34eeFP9V+79O1fWHw88Kf6r936dqs/tL/ABYm+E/wvtfBXhW7uLXxj4kiPlXlnOiS6Zaq6iSYjl1aQb442AXkSMrq0QB+WPh54U/1X7v07V9QeF/Cn/EmH7v07V578PPCn+q/d+navpC1uND+Hnw41Xxt4kfydM0i0a6mwyK8m0fLHHvZVMjttRFJG5mUd6+CdZ8TeIvjD8XNR8c+IpLhmupStnZyyiRbC1DExWyEKo2oGxkKNzFnI3MxPvHw88Kf6r936dq+oPC/hT/iTD936dq89+HnhT/Vfu/TtXgH7XXxKt/GHjuy+D3h4b9M8NXf2jU7lXikjub4xhVRCoLL5CvKjfMMu7qyDy1Y4Hw88Kf6r936dq+sPh54U/1X7v07V8ofH79oXxf4v+LE+m/C7xj4g8P+GdC36fFLo+qGBNTmV2El1vtyN8bYURgs42oHG0yMo+nPjb471H4J/s4z+JPDyKuv6hdxaTplw0KzR200iu7SurMB8sUUpXhhv2blZd1fEHw88MJ+6+Ve1fWHw88MJ+6+Ve1aP7TXxN1H4RfBrT/D3hhr6z8R+K/Nt7TVbSRY/sEMJiM7hjlvMZZVRdoBXezh1ZFDfIHhfwwn9jD5V7V//9k=', 'base64')

async function codec(patch_phase = () => {}) {
  const wasi = new WASI({ version: 'preview1' })
  const binary = await readFile(new URL('../../src/utils/photo/jpeg.wasm', import.meta.url))
  const { instance } = await WebAssembly.instantiate(binary, {
    ...wasi.getImportObject(),
    env: { emscripten_notify_memory_growth() {}, patch_phase }
  })
  wasi.initialize(instance)
  return instance.exports
}

test('a viewport crop agrees with the same pixels in a scaled JPEG decode', async () => {
  const { memory, malloc, decode_region } = await codec()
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

test('a resized viewport samples the centres of the corresponding source pixels', async () => {
  const { memory, malloc, decode_region, decode_patch } = await codec()
  const input = malloc(source.length)
  new Uint8Array(memory.buffer, input, source.length).set(source)
  const full = decode_region(input, source.length, 37, 31, 1, 0, 0, 37, 31, 1)
  const patch = decode_patch(input, source.length, 37, 31, 1, 0, 0, 36, 30, 18, 15)
  const bytes = new Uint8Array(memory.buffer)
  for (let y = 0; y < 15; y++) {
    for (let x = 0; x < 18; x++) {
      const top = full + (y * 37 + x) * 8
      const bottom = top + 37 * 4
      const sum = bytes[top] + bytes[top + 4] + bytes[bottom] + bytes[bottom + 4]
      assert.equal(bytes[patch + (y * 18 + x) * 4], Math.round(sum / 4))
    }
  }
})

// The same 37 × 51 colour gradient, 4:2:0, before and after lossless
// jpegtran -progressive -restart 3B. Scans redefine their Huffman tables.
test('progressive crops preserve sequential pixels through refinement and restart markers', async () => {
  const sequential = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAzACUDASIAAhEBAxEB/8QAGAABAQEBAQAAAAAAAAAAAAAABQAEBgf/xAAeEAACAgIDAQEAAAAAAAAAAAAAAwRhAjEBIlEhEv/EABoBAAIDAQEAAAAAAAAAAAAAAAAFAwYHBAH/xAAaEQEBAQADAQAAAAAAAAAAAAAABBIBAiEx/9oADAMBAAIRAxEAPwDxFMWhBMWjSmLQimLr4R7SR0sqYuvgimLRpTFoQTFo82tEdLIuL10Q0uL10QbPutPjmUxaEExaNKYtCCYtHNtjMdLMmLQgmLRpTFoRTFoNrRHSyLi9dEMri9dEGz7rT45lMXXwRTFo0pi0IJi0c22Mx0syYtCCYtGlMWhBMWg2tEdLKuL10QyuL10QbPutPjk048eCCcePCIhZJJz8Ipxx8EE44+EQLRHy3Lx4/OiIgPuvPj//2Q==', 'base64')
  const progressive = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wgARCAAzACUDASIAAhEBAxEB/8QAGAABAQEBAQAAAAAAAAAAAAAABAMABQb/xAAaAQADAQADAAAAAAAAAAAAAAAABAUCAQMG/90ABAAD/9oADAMBAAIQAxAAAAHxCKJzqSKo4qRzcP8A/9DgoqjoRkiqCpLMw/8A/9GSaITgzRRBUlm4f//S6SNkPLIRsVL7Yf8A/8QAFhABAQEAAAAAAAAAAAAAAAAAAAEC/9oACAEBAAEFAplMpl//0JlMpl//0ZlMpl//0plMpl//05lMpl//1JlMpl//1ZlMpl//1plMpl//15lMpl//0JlMpl//0YiP/9KI/8QAFhEBAQEAAAAAAAAAAAAAAAAAAwAB/9oACAEDAQE/ARSFLEv/0BSFLEv/0RSFLEv/0ihsv//EABYRAQEBAAAAAAAAAAAAAAAAAAAREP/aAAgBAgEBPwGqr//Qqq//0aqv/9Lf/8QAFBABAAAAAAAAAAAAAAAAAAAAEP/aAAgBAQAGPwJ//9B//9F//9J//9N//9R//9V//9Z//9d//9B//9F//9I//8QAFxAAAwEAAAAAAAAAAAAAAAAAAAEQIf/aAAgBAQABPyG//wD/0Dxn/9G//wD/0sb/AP/Tn4n/1L//AP/VPGf/1r//AP/Xxv8A/9Cfif/RUUVH/9JUJh//2gAMAwEAAgADAAAAECEvv//Qw0M//9G47L//0g//AP8A/8QAGBEAAwEBAAAAAAAAAAAAAAAAAAEhEDH/2gAIAQMBAT8QxYn/0MWJ/9HFif/Sfgw0P//EABQRAQAAAAAAAAAAAAAAAAAAABD/2gAIAQIBAT8Qf//Qf//Rf//Sf//EABoQAQEBAAMBAAAAAAAAAAAAAABhUQEhMUH/2gAIAQEAAT8Qgg8On//QgwIP/9Hw6QQf/9LAgg//04IMD//Uggg//9WDA8On/9aCCD//18CCD//QggwP/9HgxwYwP//SwOD4f//Z', 'base64')
  const { memory, malloc, decode_region } = await codec()
  function crop(bytes, d) {
    const input = malloc(bytes.length)
    new Uint8Array(memory.buffer, input, bytes.length).set(bytes)
    const w = Math.ceil(37 / d) - 3, h = Math.ceil(51 / d) - 4
    const result = decode_region(input, bytes.length, 37, 51, d, 3, 4, w, h, 1)
    return new Uint8Array(memory.buffer, result, w * h * 4).slice()
  }
  for (const d of [1, 2, 4, 8]) assert.deepEqual(crop(progressive, d), crop(sequential, d))

  // Pan back and forth, changing zoom levels while reusing the same row index.
  for (const bytes of [sequential, progressive]) {
    const events = []
    const worker = await codec((phase, value) => events.push([phase, value]))
    const input = worker.malloc(bytes.length)
    new Uint8Array(worker.memory.buffer, input, bytes.length).set(bytes)
    // A strip must match a full decode even when its new boundary bisects
    // a chroma sample or lands exactly on an MCU column.
    const full = worker.decode_patch(input, bytes.length, 37, 51, 1, 0, 0, 37, 51, 37, 51)
    for (const x of [0, 1, 14, 15, 16, 17, 31, 32, 35]) {
      for (const w of [1, 2, 37 - x]) for (const y of [0, 15, 16, 17, 31, 32, 33, 49, 50]) {
        const h = Math.min(23, 51 - y)
        const tile = worker.decode_patch(input, bytes.length, 37, 51, 1, x, y, w, h, w, h)
        for (let row = 0; row < h; row++) {
          const pixels = start => new Uint8Array(worker.memory.buffer, start, w * 4)
          assert.deepEqual(pixels(tile + row * w * 4), pixels(full + ((y + row) * 37 + x) * 4), JSON.stringify({ x, y, w, row }))
        }
        worker.free(tile)
      }
    }
    worker.free(full)
    // The checkpoint is shared across sampling levels. Seek backwards to
    // every sampled row, including the rows needing upsampler context.
    for (const d of [4, 2, 1]) {
      const w = Math.ceil(37 / d), h = Math.ceil(51 / d)
      const reference = worker.decode_region(input, bytes.length, 37, 51, d, 0, 0, w, h, 1)
      const row = ptr => new Uint8Array(worker.memory.buffer, ptr, w * 4)
      for (let y = h - 1; y >= 0; y--) {
        const strip = worker.decode_patch(input, bytes.length, 37, 51, d, 0, y, w, 1, w, 1)
        assert.deepEqual(row(strip), row(reference + y * w * 4), JSON.stringify({ d, y }))
        worker.free(strip)
      }
      worker.free(reference)
    }
    for (const [d, y] of [[2, 0], [1, 36], [4, 4], [1, 17], [2, 20], [1, 45]]) {
      const args = [input, bytes.length, 37, 51, d, 2, y, 7, 6]
      const expected = worker.decode_region(...args, 1)
      const actual = worker.decode_patch(...args, 7, 6)
      const pixels = ptr => new Uint8Array(worker.memory.buffer, ptr, 7 * 6 * 4)
      assert.deepEqual(pixels(actual), pixels(expected))
      worker.free(actual)
      worker.free(expected)
    }
    assert.deepEqual(events, [])
    // A fresh decoder, a horizontal pan at the same row, then a return to the top.
    const fresh = await codec((phase, value) => events.push([phase, value]))
    const ptr = fresh.malloc(bytes.length)
    new Uint8Array(fresh.memory.buffer, ptr, bytes.length).set(bytes)
    for (const [x, y] of [[2, 40], [12, 40], [12, 0]]) {
      fresh.free(fresh.decode_patch(ptr, bytes.length, 37, 51, 1, x, y, 7, 6, 7, 6, 1))
    }
    assert.deepEqual(events.slice(0, 3), [[0, 40], [1, 0], [2, 0]])
    assert.deepEqual(events.slice(3, 5), [[0, 40], [1, 0]])
    assert.deepEqual(events[5], [2, 32])
    assert.deepEqual(events.slice(6), [[0, 0], [1, 0], [2, 0]])
    fresh.free(fresh.decode_patch(ptr, bytes.length, 37, 51, 8, 0, 2, 3, 3, 3, 3, 1))
    assert.deepEqual(events.at(-1), [2, -1])
  }
})
