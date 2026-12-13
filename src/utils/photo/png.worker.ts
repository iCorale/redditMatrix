import { pngPixels, type PngRequest } from './png'

self.onmessage = async ({ data }: MessageEvent<PngRequest>) => {
  try {
    const { width, height, pixels } = await pngPixels(data)
    const canvas = new OffscreenCanvas(width, height)
    canvas.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0)
    const result = data.region ? canvas.transferToImageBitmap() : await canvas.convertToBlob()
    self.postMessage(result, { transfer: result instanceof Blob ? [] : [result] })
  } catch { self.postMessage(null) }
}
