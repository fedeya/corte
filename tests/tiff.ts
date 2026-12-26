/**
 * A TIFF of 32-bit floats, uncompressed, its values written as they're given: RGB or RGBA, a
 * texel's together, in either byte order. `value` gives a channel's, by its number, at a column and
 * a row, from the top left.
 */
export const floatTiff = (
  { width, height, channels }: { readonly width: number; readonly height: number; readonly channels: 3 | 4 },
  value: (channel: number, x: number, y: number) => number,
  { littleEndian = true }: { readonly littleEndian?: boolean } = {},
): Uint8Array => {
  // A tag's values: one is held in the tag itself, several are written after them all.
  const [short, long] = [3, 4]
  const each = (number: number) => Array.from({ length: channels }, () => number)
  const size = width * height * channels * 4
  const tags = (
    pixelsAt: number,
  ): ReadonlyArray<readonly [tag: number, type: number, values: ReadonlyArray<number>]> => [
    [256, long, [width]],
    [257, long, [height]],
    [258, short, each(32)], // bits a sample
    [259, short, [1]], // no compression
    [262, short, [2]], // RGB
    [273, long, [pixelsAt]],
    [277, short, [channels]],
    [278, long, [height]], // one strip holds every row
    [279, long, [size]],
    [284, short, [1]], // a texel's samples together
    ...(channels === 4 ? [[338, short, [2]] as const] : []), // an alpha that doesn't weigh the colors
    [339, short, each(3)], // floats
  ]
  const directory = 8
  const listsAt = directory + 2 + tags(0).length * 12 + 4
  const lists = tags(0).filter(([, , values]) => values.length > 1)
  const pixelsAt = listsAt + lists.length * channels * 2
  const view = new DataView(new ArrayBuffer(pixelsAt + size))
  const u16 = (at: number, number: number) => view.setUint16(at, number, littleEndian)
  const u32 = (at: number, number: number) => view.setUint32(at, number, littleEndian)
  u16(0, littleEndian ? 0x49_49 : 0x4d_4d)
  u16(2, 42)
  u32(4, directory)
  u16(directory, tags(pixelsAt).length)
  let list = listsAt
  for (const [index, [tag, type, values]] of tags(pixelsAt).entries()) {
    const at = directory + 2 + index * 12
    const [first = 0] = values
    u16(at, tag)
    u16(at + 2, type)
    u32(at + 4, values.length)
    if (values.length > 1) {
      u32(at + 8, list)
      for (const number of values) {
        u16(list, number)
        list += 2
      }
    } else if (type === short) u16(at + 8, first)
    else u32(at + 8, first)
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let channel = 0; channel < channels; channel++) {
        view.setFloat32(pixelsAt + ((y * width + x) * channels + channel) * 4, value(channel, x, y), littleEndian)
      }
    }
  }
  return new Uint8Array(view.buffer)
}
