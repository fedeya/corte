import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Output from "@corte/core/internal/output"

// Contact sheets of pictures, to see many in one look: each under its number and name, and one
// with transparency shown twice, on light and on dark, where a halo can't hide. Pictures come in
// and the sheet goes out through FFmpeg; laying them out is a pure function of their pixels, its
// labels drawn in a pixel font of its own, since a sheet has no fonts to load.

export class SheetFailed extends Schema.TaggedError<SheetFailed>()("SheetFailed", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const isSheetFailed = Schema.is(SheetFailed)

/** A picture scaled to its tile, as straight RGBA, and its label. */
export interface Tile {
  readonly label: string
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

/** Pixels, straight RGBA, row by row. */
export interface Picture {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

const gutter = 12
const columns = 4
const labelHeight = 26
const sheet = [42, 42, 48]
const light = [238, 238, 238]
const dark = [18, 18, 22]
const ink = [236, 232, 220]

// Five by seven: each glyph's rows from the top, a bit a column, the leftmost first.
const glyphs = new Map<string, ReadonlyArray<number>>([
  ["0", [14, 17, 19, 21, 25, 17, 14]],
  ["1", [4, 12, 4, 4, 4, 4, 14]],
  ["2", [14, 17, 1, 2, 4, 8, 31]],
  ["3", [31, 2, 4, 2, 1, 17, 14]],
  ["4", [2, 6, 10, 18, 31, 2, 2]],
  ["5", [31, 16, 30, 1, 1, 17, 14]],
  ["6", [6, 8, 16, 30, 17, 17, 14]],
  ["7", [31, 1, 2, 4, 8, 8, 8]],
  ["8", [14, 17, 17, 14, 17, 17, 14]],
  ["9", [14, 17, 17, 15, 1, 2, 12]],
  ["a", [14, 17, 17, 31, 17, 17, 17]],
  ["b", [30, 17, 17, 30, 17, 17, 30]],
  ["c", [14, 17, 16, 16, 16, 17, 14]],
  ["d", [28, 18, 17, 17, 17, 18, 28]],
  ["e", [31, 16, 16, 30, 16, 16, 31]],
  ["f", [31, 16, 16, 30, 16, 16, 16]],
  ["g", [14, 17, 16, 23, 17, 17, 15]],
  ["h", [17, 17, 17, 31, 17, 17, 17]],
  ["i", [14, 4, 4, 4, 4, 4, 14]],
  ["j", [7, 2, 2, 2, 2, 18, 12]],
  ["k", [17, 18, 20, 24, 20, 18, 17]],
  ["l", [16, 16, 16, 16, 16, 16, 31]],
  ["m", [17, 27, 21, 21, 17, 17, 17]],
  ["n", [17, 17, 25, 21, 19, 17, 17]],
  ["o", [14, 17, 17, 17, 17, 17, 14]],
  ["p", [30, 17, 17, 30, 16, 16, 16]],
  ["q", [14, 17, 17, 17, 21, 18, 13]],
  ["r", [30, 17, 17, 30, 20, 18, 17]],
  ["s", [15, 16, 16, 14, 1, 1, 30]],
  ["t", [31, 4, 4, 4, 4, 4, 4]],
  ["u", [17, 17, 17, 17, 17, 17, 14]],
  ["v", [17, 17, 17, 17, 17, 10, 4]],
  ["w", [17, 17, 17, 21, 21, 21, 10]],
  ["x", [17, 17, 10, 4, 10, 17, 17]],
  ["y", [17, 17, 17, 10, 4, 4, 4]],
  ["z", [31, 1, 2, 4, 8, 16, 31]],
  ["-", [0, 0, 0, 31, 0, 0, 0]],
  [".", [0, 0, 0, 0, 0, 12, 12]],
  ["/", [0, 1, 2, 4, 8, 16, 0]],
  [":", [0, 12, 12, 0, 12, 12, 0]],
  ["·", [0, 0, 0, 4, 0, 0, 0]],
])
const unknown: ReadonlyArray<number> = [31, 17, 17, 17, 17, 17, 31]
const scale = 2
const advance = 6 * scale

/** Whether any pixel lets what's behind it show. */
export const transparent = (rgba: Uint8Array) => {
  for (let index = 3; index < rgba.length; index += 4) if ((rgba[index] ?? 255) < 255) return true
  return false
}

/** Lays tiles out in rows of four, each labeled, the transparent ones on light and on dark side by side. */
export const compose = (tiles: ReadonlyArray<Tile>): Picture => {
  const cells = tiles.map((tile) => {
    const clear = transparent(tile.rgba)
    return { tile, clear, width: Math.max(tile.width * (clear ? 2 : 1) + (clear ? gutter : 0), 0) }
  })
  const rows = Array.from({ length: Math.ceil(cells.length / columns) }, (_, row) =>
    cells.slice(row * columns, (row + 1) * columns),
  )
  const rowHeights = rows.map((row) => Math.max(...row.map(({ tile }) => tile.height)) + labelHeight)
  const width = Math.max(1, ...rows.map((row) => row.reduce((total, cell) => total + cell.width + gutter, gutter)))
  const height = rowHeights.reduce((total, rowHeight) => total + rowHeight + gutter, gutter)
  const rgba = new Uint8Array(width * height * 4)
  const fill = (x: number, y: number, w: number, h: number, [r = 0, g = 0, b = 0]: ReadonlyArray<number>) => {
    for (let row = Math.max(0, y); row < Math.min(height, y + h); row++) {
      for (let column = Math.max(0, x); column < Math.min(width, x + w); column++) {
        rgba.set([r, g, b, 255], (row * width + column) * 4)
      }
    }
  }
  const paint = (tile: Tile, x: number, y: number, behind: ReadonlyArray<number>) => {
    for (let row = 0; row < tile.height; row++) {
      for (let column = 0; column < tile.width; column++) {
        const from = (row * tile.width + column) * 4
        const to = ((y + row) * width + x + column) * 4
        const alpha = (tile.rgba[from + 3] ?? 255) / 255
        for (let channel = 0; channel < 3; channel++) {
          rgba[to + channel] = Math.round(
            (tile.rgba[from + channel] ?? 0) * alpha + (behind[channel] ?? 0) * (1 - alpha),
          )
        }
        rgba[to + 3] = 255
      }
    }
  }
  const write = (text: string, x: number, y: number, room: number) => {
    const fits = Math.max(0, Math.floor(room / advance))
    const shown = text.length > fits ? `${text.slice(0, Math.max(0, fits - 1))}·` : text
    const lower = shown.toLowerCase()
    Array.from({ length: lower.length }, (_, index) => lower.charAt(index)).forEach((character, index) => {
      const rows = glyphs.get(character) ?? (character === " " ? [] : unknown)
      rows.forEach((bits, row) => {
        for (let column = 0; column < 5; column++) {
          if ((bits >> (4 - column)) & 1) fill(x + index * advance + column * scale, y + row * scale, scale, scale, ink)
        }
      })
    })
  }
  fill(0, 0, width, height, sheet)
  let top = gutter
  rows.forEach((row, index) => {
    let left = gutter
    for (const { tile, clear, width: cellWidth } of row) {
      if (clear) {
        fill(left, top, tile.width, tile.height, light)
        paint(tile, left, top, light)
        fill(left + tile.width + gutter, top, tile.width, tile.height, dark)
        paint(tile, left + tile.width + gutter, top, dark)
      } else {
        paint(tile, left, top, sheet)
      }
      write(tile.label, left, top + tile.height + 7, cellWidth)
      left += cellWidth + gutter
    }
    top += (rowHeights[index] ?? 0) + gutter
  })
  return { width, height, rgba }
}

/** Writes a sheet of the PNGs at `pictures`, each `label`ed and scaled to fit 480 by 320. */
export const write = Effect.fn("Sheet.write")(
  function* (pictures: ReadonlyArray<{ readonly file: string; readonly label: string }>, output: string) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const tiles = yield* Effect.forEach(
      pictures,
      Effect.fnUntraced(function* ({ file, label }) {
        const bytes = yield* fs.readFile(file)
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        const [width, height] = [view.getUint32(16), view.getUint32(20)]
        const fit = Math.min(1, 480 / width, 320 / height)
        const [w, h] = [Math.max(1, Math.round(width * fit)), Math.max(1, Math.round(height * fit))]
        const child = yield* spawner.spawn(
          ChildProcess.make(
            "ffmpeg",
            [
              "-v",
              "error",
              "-nostdin",
              "-i",
              file,
              "-vf",
              `scale=${w}:${h}:flags=area`,
              "-f",
              "rawvideo",
              "-pix_fmt",
              "rgba",
              "-",
            ],
            { stdin: "ignore", stderr: "ignore" },
          ),
        )
        const chunks = yield* Stream.runCollect(child.stdout)
        const rgba = new Uint8Array(w * h * 4)
        let offset = 0
        for (const chunk of chunks) {
          rgba.set(chunk.subarray(0, Math.max(0, rgba.length - offset)), offset)
          offset += chunk.length
        }
        if (offset < rgba.length) return yield* new SheetFailed({ message: `FFmpeg couldn't read ${file}` })
        const tile: Tile = { label, width: w, height: h, rgba }
        return tile
      }, Effect.scoped),
      { concurrency: 4 },
    )
    const picture = compose(tiles)
    yield* fs.makeDirectory(path.dirname(path.resolve(output)), { recursive: true })
    yield* Output.publish(output, (temporary) =>
      spawner
        .exitCode(
          ChildProcess.make(
            "ffmpeg",
            [
              "-v",
              "error",
              "-y",
              "-f",
              "rawvideo",
              "-pix_fmt",
              "rgba",
              "-s",
              `${picture.width}x${picture.height}`,
              "-i",
              "-",
              "-frames:v",
              "1",
              "-pix_fmt",
              "rgb24",
              "-f",
              "image2",
              "-c:v",
              "png",
              temporary,
            ],
            { stdin: Stream.make(picture.rgba) },
          ),
        )
        .pipe(
          Effect.flatMap((code) =>
            code === 0
              ? Effect.void
              : Effect.fail(new SheetFailed({ message: `FFmpeg couldn't write the sheet ${output}` })),
          ),
        ),
    )
    return output
  },
  (effect) =>
    Effect.mapError(effect, (cause) =>
      isSheetFailed(cause) ? cause : new SheetFailed({ message: "Cannot make the sheet", cause }),
    ),
)
