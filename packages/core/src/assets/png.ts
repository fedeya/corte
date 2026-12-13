import { crc32, deflateSync } from "node:zlib"

// A PNG writer for pixels that live for one frame, such as a layer drawn on its own. The pixels
// go in stored, uncompressed: the file is decoded once, right away, so packing it would only cost.
// A layer's pixels are megabytes a frame, so zlib sums them, natively, not a loop in TypeScript.

const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Straight RGBA, 8 bits a channel, as a PNG. */
export const encode = ({
  width,
  height,
  rgba,
}: {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}): Uint8Array => {
  const stride = width * 4
  // Each row starts with its filter type, 0: the bytes as they are.
  const raw = new Uint8Array(height * (stride + 1))
  for (let row = 0; row < height; row++) {
    raw.set(rgba.subarray(row * stride, (row + 1) * stride), row * (stride + 1) + 1)
  }
  // Level 0 writes stored blocks, with zlib's header and Adler-32.
  const zlib = deflateSync(raw, { level: 0 })
  const png = new Uint8Array(signature.length + (12 + 13) + (12 + zlib.length) + 12)
  const view = new DataView(png.buffer)
  png.set(signature)
  let at = signature.length
  const chunk = (type: string, length: number, write: (start: number) => void) => {
    view.setUint32(at, length)
    for (let index = 0; index < 4; index++) png[at + 4 + index] = type.charCodeAt(index)
    write(at + 8)
    view.setUint32(at + 8 + length, crc32(png.subarray(at + 4, at + 8 + length)))
    at += 12 + length
  }
  chunk("IHDR", 13, (start) => {
    view.setUint32(start, width)
    view.setUint32(start + 4, height)
    // 8 bits a channel, RGBA, deflate, no filter method beyond the per-row byte, not interlaced.
    png.set([8, 6, 0, 0, 0], start + 8)
  })
  chunk("IDAT", zlib.length, (start) => png.set(zlib, start))
  chunk("IEND", 0, () => {})
  return png
}
