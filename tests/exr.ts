/** The channels an EXR holds, in the order its file keeps them, by name. */
type Channel = "A" | "B" | "G" | "R" | "Y"

/**
 * An OpenEXR file of one uncompressed part, its values written as they're given: 16 or 32 bits a
 * float. `value` gives a channel's at a column and a row, from the top left.
 */
export const openExr = (
  { width, height, bits }: { readonly width: number; readonly height: number; readonly bits: 16 | 32 },
  channels: ReadonlyArray<Channel>,
  value: (channel: Channel, x: number, y: number) => number,
): Uint8Array => {
  const bytes: Array<number> = []
  const int = (n: number) => bytes.push(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255)
  const text = (name: string) => bytes.push(...new TextEncoder().encode(name), 0)
  const float = (n: number, size: 16 | 32) => {
    const view = new DataView(new ArrayBuffer(size / 8))
    if (size === 16) view.setFloat16(0, n, true)
    else view.setFloat32(0, n, true)
    bytes.push(...new Uint8Array(view.buffer))
  }
  const attribute = (name: string, type: string, size: number, write: () => void) => {
    text(name)
    text(type)
    int(size)
    write()
  }
  const sorted = [...channels].sort()
  const window = () => [0, 0, width - 1, height - 1].forEach(int)
  int(20_000_630)
  int(2)
  attribute("channels", "chlist", sorted.length * 18 + 1, () => {
    for (const channel of sorted) {
      text(channel)
      int(bits === 16 ? 1 : 2)
      int(0)
      int(1)
      int(1)
    }
    bytes.push(0)
  })
  attribute("compression", "compression", 1, () => bytes.push(0))
  attribute("dataWindow", "box2i", 16, window)
  attribute("displayWindow", "box2i", 16, window)
  attribute("lineOrder", "lineOrder", 1, () => bytes.push(0))
  attribute("pixelAspectRatio", "float", 4, () => float(1, 32))
  attribute("screenWindowCenter", "v2f", 8, () => [0, 0].forEach((n) => float(n, 32)))
  attribute("screenWindowWidth", "float", 4, () => float(1, 32))
  bytes.push(0)
  // Where each row starts, then the rows: a number, a length and each channel's values in turn.
  const row = (width * sorted.length * bits) / 8
  const rows = bytes.length + height * 8
  for (let y = 0; y < height; y++) {
    int(rows + y * (row + 8))
    int(0)
  }
  for (let y = 0; y < height; y++) {
    int(y)
    int(row)
    for (const channel of sorted) for (let x = 0; x < width; x++) float(value(channel, x, y), bits)
  }
  return new Uint8Array(bytes)
}
