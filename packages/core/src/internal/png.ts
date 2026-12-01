// A PNG writer for pixels that live for one frame, such as a layer drawn on its own. The pixels
// go in stored, uncompressed: the file is decoded once, right away, so packing it would only cost.

const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
// Deflate's stored blocks hold at most this many bytes each.
const storedBlock = 0xff_ff

// CRC-32 eight bytes at a time ("slicing by 8"): table k advances the CRC by a byte followed by
// k zero bytes, so eight lookups replace eight rounds. A layer's pixels are megabytes a frame.
const [t0, t1, t2, t3, t4, t5, t6, t7] = (() => {
  const tables = Array.from({ length: 8 }, () => new Uint32Array(256))
  const [first = new Uint32Array(256)] = tables
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1
    first[n] = c >>> 0
  }
  for (let n = 0; n < 256; n++) {
    let c = first[n] ?? 0
    for (const table of tables.slice(1)) {
      c = (first[c & 0xff] ?? 0) ^ (c >>> 8)
      table[n] = c >>> 0
    }
  }
  return tables
})()
const tableAt = (table: Uint32Array | undefined, index: number) => table?.[index] ?? 0

const crc32 = (bytes: Uint8Array, start: number, end: number): number => {
  let c = 0xff_ff_ff_ff
  let index = start
  const byte = (at: number) => bytes[at] ?? 0
  for (; index + 8 <= end; index += 8) {
    const low = (c ^ (byte(index) | (byte(index + 1) << 8) | (byte(index + 2) << 16) | (byte(index + 3) << 24))) >>> 0
    const high = (byte(index + 4) | (byte(index + 5) << 8) | (byte(index + 6) << 16) | (byte(index + 7) << 24)) >>> 0
    c =
      tableAt(t7, low & 0xff) ^
      tableAt(t6, (low >>> 8) & 0xff) ^
      tableAt(t5, (low >>> 16) & 0xff) ^
      tableAt(t4, low >>> 24) ^
      tableAt(t3, high & 0xff) ^
      tableAt(t2, (high >>> 8) & 0xff) ^
      tableAt(t1, (high >>> 16) & 0xff) ^
      tableAt(t0, high >>> 24)
  }
  for (; index < end; index++) c = tableAt(t0, (c ^ byte(index)) & 0xff) ^ (c >>> 8)
  return (c ^ 0xff_ff_ff_ff) >>> 0
}

const adler32 = (bytes: Uint8Array): number => {
  let a = 1
  let b = 0
  // 5552 bytes is the most that can be summed before the modulo without overflowing.
  for (let start = 0; start < bytes.length; start += 5552) {
    const end = Math.min(bytes.length, start + 5552)
    for (let index = start; index < end; index++) {
      a += bytes[index] ?? 0
      b += a
    }
    a %= 65_521
    b %= 65_521
  }
  return ((b << 16) | a) >>> 0
}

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
  const blocks = Math.max(1, Math.ceil(raw.length / storedBlock))
  const zlib = 2 + blocks * 5 + raw.length + 4
  const png = new Uint8Array(signature.length + (12 + 13) + (12 + zlib) + 12)
  const view = new DataView(png.buffer)
  png.set(signature)
  let at = signature.length
  const chunk = (type: string, length: number, write: (start: number) => void) => {
    view.setUint32(at, length)
    for (let index = 0; index < 4; index++) png[at + 4 + index] = type.charCodeAt(index)
    write(at + 8)
    view.setUint32(at + 8 + length, crc32(png, at + 4, at + 8 + length))
    at += 12 + length
  }
  chunk("IHDR", 13, (start) => {
    view.setUint32(start, width)
    view.setUint32(start + 4, height)
    // 8 bits a channel, RGBA, deflate, no filter method beyond the per-row byte, not interlaced.
    png.set([8, 6, 0, 0, 0], start + 8)
  })
  chunk("IDAT", zlib, (start) => {
    // A zlib header for deflate with a 32 KiB window and no preset dictionary.
    png[start] = 0x78
    png[start + 1] = 0x01
    let out = start + 2
    for (let block = 0; block < blocks; block++) {
      const from = block * storedBlock
      const length = Math.min(storedBlock, raw.length - from)
      png[out] = block === blocks - 1 ? 1 : 0
      view.setUint16(out + 1, length, true)
      view.setUint16(out + 3, ~length & 0xff_ff, true)
      png.set(raw.subarray(from, from + length), out + 5)
      out += 5 + length
    }
    view.setUint32(out, adler32(raw))
  })
  chunk("IEND", 0, () => {})
  return png
}
