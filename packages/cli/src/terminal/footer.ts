import * as Clock from "effect/Clock"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Subscription from "effect/ui/Subscription"
import * as UiSchema from "effect/ui/UiSchema"
import * as Screen from "./screen.ts"
import * as Tui from "./tui.ts"

// What a command shows at the foot of the terminal while it works: a spinner, a bar, or for a
// render a camera's viewfinder with the frame just drawn in it, the film's colours filling in as a
// barcode, its speed and what's left. It ticks on its own clock, so it keeps moving while the
// command's thread is busy and sends it nothing new.

const { palette } = Screen

/** A frame's pixels, RGBA. */
export const Picture = Schema.Struct({
  width: Schema.Int,
  height: Schema.Int,
  rgba: Schema.Uint8Array,
  transparent: Schema.Boolean,
})

/** A spinner and what it's for. */
export const Spinning = Schema.TaggedStruct("Spinning", { label: Schema.String, startedAt: Schema.Finite })

/** A bar through `total` steps. */
export const Progress = Schema.TaggedStruct("Progress", {
  label: Schema.String,
  startedAt: Schema.Finite,
  done: Schema.Int,
  total: Schema.Int,
})

/** A render as it stood at `at`. */
export const Rendering = Schema.TaggedStruct("Rendering", {
  file: Schema.String,
  scene: Schema.optional(Schema.String),
  width: Schema.Int,
  height: Schema.Int,
  fps: Schema.Finite,
  /** How the frames are drawn: the backend and how many at once. */
  how: Schema.String,
  /** The composition's frame the first one drawn is. */
  offset: Schema.Int,
  count: Schema.Int,
  shots: Schema.Array(Schema.Struct({ name: Schema.String, from: Schema.Int, to: Schema.Int })),
  /** Each process drawing a share of the frames: which, how many it has drawn, the last and its picture. */
  lanes: Schema.Array(
    Schema.Struct({
      from: Schema.Int,
      to: Schema.Int,
      done: Schema.Int,
      head: Schema.Int,
      picture: Schema.optional(Picture),
    }),
  ),
  /** Each frame's average colour, `-1` until it's drawn. */
  colors: Schema.Array(Schema.Int),
  startedAt: Schema.Finite,
  at: Schema.Finite,
  /** Frames a second at `at`, and as it went, for the sparkline. */
  speed: Schema.Finite,
  speeds: Schema.Array(Schema.Finite),
  sceneMs: Schema.Finite,
  rasterMs: Schema.Finite,
  /** What it's doing once the frames are drawn: FFmpeg finishing, the parts being joined. */
  phase: Schema.optional(Schema.String),
  memory: Schema.Finite,
})

/** What the footer shows. */
export const Shows = Schema.Union([Spinning, Progress, Rendering])
export type Shows = typeof Shows.Type
export type Rendering = typeof Rendering.Type

/** What the footer is given: what it shows, and the terminal's size. */
export const Props = Schema.Struct({ shows: Shows, columns: Schema.Int, rows: Schema.Int })
export type Props = typeof Props.Type

const FooterMessage = UiSchema.TaggedEnum({ Ticked: { now: Schema.Finite } })

/** The footer: what it shows as of now, on a clock of its own. */
export const Footer = Tui.component({
  name: "Footer",
  props: Props,
  model: Schema.Struct({ now: Schema.Finite }),
  message: FooterMessage,
}).make({
  init: ($) => ({ now: $.props.shows._tag === "Rendering" ? $.props.shows.at : $.props.shows.startedAt }),
  update: { Ticked: ($, { now }) => $.evolve({ now }) },
  subscriptions: () => [
    Subscription.make(
      "clock",
      Stream.fromSchedule(Schedule.spaced("80 millis")).pipe(
        Stream.mapEffect(() => Clock.currentTimeMillis),
        Stream.map((now) => FooterMessage.Ticked({ now })),
      ),
    ),
  ],
  view: (h, { now }) => {
    const { shows, columns, rows } = h.props
    switch (shows._tag) {
      case "Spinning":
        return Tui.line(h).children(" ", ...working(h, shows.label, now), " ", since(h, shows.startedAt, now))
      case "Progress": {
        const share = shows.total === 0 ? 1 : Math.min(1, shows.done / shows.total)
        const count = `${shows.done}/${shows.total}`
        const room = Math.max(8, Math.min(48, columns - shows.label.length - count.length - 24))
        return Tui.line(h).children(
          " ",
          ...working(h, shows.label, now),
          " ",
          ...Tui.bar(h, share, room),
          " ",
          Tui.value(h, count),
          " ",
          since(h, shows.startedAt, now),
        )
      }
      case "Rendering":
        return Monitor(h, shows, now, columns, rows)
    }
  },
})

/** How many rows the footer takes for what it shows, at most the terminal's less one. */
export const height = ({ shows, columns, rows }: Props) =>
  shows._tag === "Rendering" ? layout(shows, columns, rows).height : 1

// The spinner, the badge and what's going on.
const working = <M>(h: Tui.H<M>, label: string, now: number) => [
  Tui.fg(h, palette.cyan, Screen.spin(now)),
  " ",
  ...Tui.badge(h),
  " ",
  Tui.value(h, label),
]

const since = <M>(h: Tui.H<M>, start: number, now: number) => Tui.fg(h, palette.faint, Screen.clock(now - start))

// --- The render monitor ------------------------------------------------------------------------

type Lane = Rendering["lanes"][number]

const done = (render: Rendering) => render.lanes.reduce((sum, lane) => sum + lane.done, 0)

// The lane that drew last, for the one picture shown when there's no room for each.
const latest = (lanes: ReadonlyArray<Lane>) =>
  lanes.reduce<Lane | undefined>(
    (best, lane) => (lane.picture !== undefined && (best === undefined || lane.done > 0) ? lane : best),
    lanes[0],
  )

const shotAt = (render: Rendering, index: number) =>
  render.shots.find((shot) => index >= shot.from && index < shot.to)?.name

// How the monitor fits the terminal: how wide, whether the numbers go beside the viewfinder, how
// big a picture is and how the pictures tile, and how many rows it all takes.
const layout = (render: Rendering, columns: number, rows: number) => {
  const total = Math.max(16, Math.min(columns - 1, 150))
  const several = render.lanes.length > 1
  const panel = total >= 78 ? 36 : 0
  const roomRows = Math.max(4, rows - 12 - (several ? render.lanes.length : 0))
  const aspect = render.height / Math.max(1, render.width)
  let viewColumns = Math.max(16, total - panel - 6)
  let viewRows = Math.max(3, Math.round((viewColumns * aspect) / 2))
  if (viewRows > roomRows) {
    viewRows = roomRows
    viewColumns = Math.max(16, Math.round((viewRows * 2) / aspect))
  }
  if (viewRows > 22) {
    viewRows = 22
    viewColumns = Math.round((viewRows * 2) / aspect)
  }
  const grid = several ? Screen.grid(render.lanes.length, viewColumns, viewRows, aspect) : undefined
  const tiled = grid !== undefined && grid.width >= 12
  const tile = tiled ? grid : { perRow: 1, width: viewColumns, height: viewRows }
  const lines = Math.ceil((tiled ? render.lanes.length : 1) / tile.perRow)
  const view = 2 + lines * tile.height + (lines - 1)
  const numbers = panel === 0 ? 0 : 13
  const lanes = several ? render.lanes.length : 0
  const height = 2 + Math.max(view, numbers) + (panel === 0 ? 1 : 0) + 2 + 4 + lanes + 2
  return { total, panel, viewColumns, tile, tiled, height: Math.max(1, Math.min(height, rows - 1)) }
}

// What a render shows: a header, the viewfinder and its numbers, a scan line, the barcode, and
// how far it's got.
const Monitor = <M>(h: Tui.H<M>, render: Rendering, now: number, columns: number, rows: number) => {
  const { total, panel, viewColumns, tile, tiled } = layout(render, columns, rows)
  const elapsed = now - render.startedAt
  const finished = done(render)
  const fraction = render.count === 0 ? 1 : finished / render.count
  const overall = render.at > render.startedAt ? (finished / (render.at - render.startedAt)) * 1000 : 0
  const rate = render.speed > 0 ? render.speed : overall
  const remaining =
    rate > 0 ? Math.max(0, ((render.count - finished) / rate) * 1000 - (now - render.at)) : Number.POSITIVE_INFINITY
  const label = (text: string) => Tui.dim(h, Screen.decode(text, elapsed).padEnd(9))
  const blank = Tui.blank(h)
  const across = total - 2

  // The header: corte's name in its gradient, what's drawn, and how.
  const title = `${render.file}${render.scene === undefined ? "" : ` · ${render.scene}`}`
  const header = h.box
    .style({ flexDirection: "row", justifyContent: "space-between", width: total })
    .children(
      Tui.line(h).children(
        ...Tui.badge(h, elapsed / 6000),
        " ",
        Tui.dim(h, "render"),
        " ",
        Tui.value(h, Screen.decode(Screen.fit(title, total - 30), elapsed, 6)),
      ),
      Tui.line(h).children(
        Tui.dim(h, `${render.width}×${render.height} · ${Screen.formatFps(render.fps)} · ${render.how}`),
      ),
    )

  // The viewfinder: each process's picture, or the latest, with REC and the timecode over it.
  const shown = tiled ? render.lanes : [latest(render.lanes)]
  const tiles = shown.map((lane, index) => {
    const head = lane?.head ?? 0
    const ended = lane !== undefined && lane.done >= lane.to - lane.from
    const wide = tile.width >= 26
    const top = Tui.line(h)
      .style({ position: "absolute", top: 0, left: 1 })
      .children(
        ended
          ? Tui.fg(h, palette.green, wide ? "✓ DONE" : "✓")
          : Tui.fg(h, palette.rec, Math.floor(now / 530) % 2 === 0 ? "●" : " "),
        ended || !wide ? null : Tui.fg(h, palette.rec, " REC"),
      )
    const timecode = Tui.line(h)
      .style({ position: "absolute", top: 0, right: 1 })
      .children(Tui.value(h, Screen.timecode(render.offset + head, render.fps)))
    const shot = shotAt(render, head)
    const foot =
      tile.height >= 4
        ? [
            shot !== undefined && tile.width >= 30
              ? Tui.line(h)
                  .style({ position: "absolute", bottom: 0, left: 2 })
                  .children(Tui.fg(h, palette.amber, Screen.fit(shot, tile.width - 12)))
              : null,
            Tui.line(h)
              .style({ position: "absolute", bottom: 0, right: 1 })
              .children(
                tiled ? Tui.fg(h, palette.cyan, `P${index + 1}`) : Tui.dim(h, `${render.width}×${render.height}`),
              ),
          ]
        : []
    return h.box
      .style({ width: tile.width, height: tile.height, position: "relative" })
      .children(
        h.pixels.style({ width: tile.width, height: tile.height, picture: lane?.picture }),
        top,
        timecode,
        ...foot,
      )
  })
  const tileRows: Array<typeof tiles> = []
  for (let first = 0; first < tiles.length; first += tile.perRow) tileRows.push(tiles.slice(first, first + tile.perRow))
  const marks = Tui.viewfinder(h, viewColumns)
  const viewfinder = h.box
    .style({ flexDirection: "column" })
    .children(
      marks.top,
      ...tileRows.map((row, index) =>
        h.box.style({ flexDirection: "row", gap: 1, paddingLeft: 2, marginTop: index === 0 ? 0 : 1 }).children(...row),
      ),
      marks.bottom,
    )

  return h.box.style({ flexDirection: "column", paddingLeft: 1 }).children(
    header,
    blank,
    h.box
      .style({ flexDirection: "row" })
      .children(
        viewfinder,
        panel === 0
          ? null
          : h.box
              .style({ flexDirection: "column", marginLeft: 3 })
              .children(...numbers(h, render, now, { finished, remaining, elapsed, label })),
      ),
    panel === 0
      ? Tui.line(h).children(
          label("speed"),
          Tui.value(h, `${rate.toFixed(1)} fps`),
          "  ",
          label("left"),
          Tui.value(h, Screen.clock(remaining)),
        )
      : null,
    // A scan line: the frame's pixels, as the bytes they are.
    scan(h, render, across),
    blank,
    // The film's barcode, a column a few frames, coloured as they're drawn, under the shots' names.
    shotNames(h, render, across),
    barcode(h, render, across, now),
    barcode(h, render, across, now),
    heads(h, render, across),
    // One bar for each process, when there are several.
    ...(render.lanes.length > 1
      ? render.lanes.map((lane, index) => {
          const size = lane.to - lane.from
          return Tui.line(h).children(
            Tui.dim(h, `proc ${index + 1}`.padEnd(8)),
            ...Tui.bar(h, size === 0 ? 1 : lane.done / size, Math.max(8, total - 30)),
            " ",
            Tui.value(h, `${String(lane.done).padStart(String(size).length)}/${size}`),
          )
        })
      : []),
    // The whole of it: how far, and what it's doing.
    overallLine(h, render, fraction, finished, total),
    Tui.line(h).children(
      Tui.fg(h, palette.cyan, Screen.spin(now)),
      " ",
      Tui.value(
        h,
        render.phase ??
          (render.lanes.length > 1 ? `drawing in ${render.lanes.length} processes` : `drawing ${render.count} frames`),
      ),
      Tui.fg(h, palette.faint, "  ·  ctrl-c stops"),
    ),
  )
}

const overallLine = <M>(h: Tui.H<M>, render: Rendering, fraction: number, finished: number, total: number) => {
  const percent = `${(fraction * 100).toFixed(1).padStart(5)}%`
  const counted = `${finished}/${render.count}`
  return Tui.line(h).children(
    ...Tui.bar(h, fraction, Math.max(8, total - 4 - percent.length - counted.length - 4)),
    "  ",
    Tui.strong(h, palette.white, percent),
    "  ",
    Tui.dim(h, counted),
  )
}

// The numbers beside the viewfinder.
const numbers = <M>(
  h: Tui.H<M>,
  render: Rendering,
  now: number,
  measured: {
    readonly finished: number
    readonly remaining: number
    readonly elapsed: number
    readonly label: (text: string) => ReturnType<typeof Tui.dim<M>>
  },
) => {
  const { finished, remaining, elapsed, label } = measured
  const row = (
    name: string,
    ...parts: ReadonlyArray<ReturnType<typeof Tui.dim<M>> | ReturnType<typeof Tui.strong<M>> | string>
  ) => Tui.line(h).children(label(name), ...parts)
  const blank = Tui.blank(h)
  const digits = String(render.count).length
  const stages = render.sceneMs + render.rasterMs
  const filmMs = (finished / render.fps) * 1000
  const realtime = elapsed > 0 ? filmMs / elapsed : 0
  const lane = latest(render.lanes)
  const shot = shotAt(render, lane?.head ?? 0)
  const shotIndex = render.shots.findIndex((each) => each.name === shot)
  const share = (part: number, color: Screen.Rgb) => [
    ...Tui.bar(h, stages === 0 ? 0 : part / stages, 10, () => color),
    " ",
    Tui.dim(h, `${stages === 0 ? 0 : Math.round((part / stages) * 100)}%`),
  ]
  return [
    blank,
    row(
      "frame",
      Tui.strong(h, palette.white, String(finished).padStart(digits, "0")),
      Tui.dim(h, ` / ${String(render.count).padStart(digits, "0")}`),
    ),
    row(
      "film",
      Tui.value(h, Screen.clock(filmMs)),
      Tui.dim(h, ` of ${Screen.clock((render.count / render.fps) * 1000)}`),
    ),
    shot === undefined
      ? row("shot", Tui.dim(h, "–"))
      : row(
          "shot",
          Tui.fg(h, palette.amber, Screen.fit(shot, 16)),
          Tui.dim(h, ` ${shotIndex + 1}/${render.shots.length}`),
        ),
    blank,
    Tui.line(h).children(
      label("speed"),
      Tui.value(h, `${render.speed.toFixed(1).padStart(5)} fps`),
      " ",
      ...Tui.sparkline(h, render.speeds, 12),
    ),
    row("realtime", Tui.value(h, `${realtime.toFixed(2)}×`)),
    row("elapsed", Tui.value(h, Screen.clock(now - render.startedAt))),
    row("left", Tui.value(h, finished === render.count ? "0s" : Screen.clock(remaining))),
    blank,
    Tui.line(h).children(label("raster"), ...share(render.rasterMs, palette.cyan)),
    Tui.line(h).children(label("scene"), ...share(render.sceneMs, palette.magenta)),
    row("memory", Tui.value(h, Screen.mebibytes(render.memory))),
  ]
}

// The middle row of the latest picture, sampled across, each pixel as its hex in its own colour.
const scan = <M>(h: Tui.H<M>, render: Rendering, columns: number) => {
  const lane = latest(render.lanes)
  const picture = lane?.picture
  const address = `0x${(((render.offset + (lane?.head ?? 0)) * render.width * render.height * 4) >>> 0).toString(16).padStart(8, "0")}`
  const room = columns - address.length - 1
  if (picture === undefined) {
    return Tui.line(h).children(
      Tui.fg(h, palette.faint, address),
      " ",
      Tui.fg(h, palette.ghost, "·".repeat(Math.max(0, room))),
    )
  }
  const count = Math.max(0, Math.floor((room + 1) / 7))
  const y = Math.floor(picture.height / 2)
  return Tui.line(h).children(
    Tui.fg(h, palette.faint, address),
    ...Array.from({ length: count }, (_, index) => {
      const color = Screen.pixel(picture, ((index + 0.5) * picture.width) / count, y)
      return Tui.fg(h, Screen.mix(color, palette.white, 0.25), ` ${Screen.hex(color).slice(1)}`)
    }),
  )
}

/** Each column of a barcode `columns` wide: the average colour of the frames under it, `-1` if none is drawn. */
export const barcodeColors = (colors: ReadonlyArray<number>, count: number, columns: number) =>
  Array.from({ length: columns }, (_, column) => {
    const from = Math.floor((column * count) / columns)
    const to = Math.max(from + 1, Math.floor(((column + 1) * count) / columns))
    let r = 0
    let g = 0
    let b = 0
    let n = 0
    for (let index = from; index < to && index < count; index++) {
      const color = colors[index] ?? -1
      if (color < 0) continue
      r += Screen.red(color)
      g += Screen.green(color)
      b += Screen.blue(color)
      n++
    }
    return n === 0 ? -1 : Screen.rgb(r / n, g / n, b / n)
  })

// The barcode: each column the frames under it, as far as they're drawn, and where a process is
// drawing, a cell that flickers.
const barcode = <M>(h: Tui.H<M>, render: Rendering, columns: number, now: number) =>
  Tui.line(h).children(
    ...barcodeColors(render.colors, render.count, columns).map((color, column) => {
      if (color >= 0) return Tui.fg(h, color, "█")
      const from = Math.floor((column * render.count) / columns)
      const to = Math.max(from + 1, Math.floor(((column + 1) * render.count) / columns))
      const head = render.lanes.some(
        (lane) => lane.done < lane.to - lane.from && lane.from + lane.done >= from && lane.from + lane.done < to,
      )
      return head
        ? Tui.fg(h, Math.floor(now / 120) % 2 === 0 ? palette.white : palette.cyan, "▒")
        : Tui.fg(h, palette.ghost, "░")
    }),
  )

const columnOf = (render: Rendering, index: number, columns: number) =>
  Math.min(columns - 1, Math.floor((index * columns) / Math.max(1, render.count)))

/** The shots' names over a barcode `columns` wide, each at its first column, as far as the next one. */
export const shotNames = <M>(h: Tui.H<M>, render: Pick<Rendering, "shots" | "count">, columns: number) => {
  const slots: Array<string> = Array.from({ length: columns }, () => " ")
  const colored: Array<boolean> = Array.from({ length: columns }, () => false)
  const at = (index: number) => Math.min(columns - 1, Math.floor((index * columns) / Math.max(1, render.count)))
  const starts = render.shots.map((shot) => at(shot.from))
  render.shots.forEach((shot, index) => {
    const start = starts[index] ?? 0
    const end = starts[index + 1] ?? columns
    Screen.characters(Screen.fit(`▏${shot.name}`, Math.max(0, end - start - 1))).forEach((character, offset) => {
      slots[start + offset] = character
      colored[start + offset] = offset > 0
    })
  })
  return Tui.line(h).children(
    ...slots.map((character, index) => Tui.fg(h, colored[index] === true ? palette.amber : palette.faint, character)),
  )
}

// Under the barcode, an arrow at each process's place.
const heads = <M>(h: Tui.H<M>, render: Rendering, columns: number) => {
  const characters: Array<string> = Array.from({ length: columns }, () => " ")
  for (const lane of render.lanes) {
    if (lane.done >= lane.to - lane.from) continue
    characters[columnOf(render, lane.from + lane.done, columns)] = "▲"
  }
  return Tui.line(h).children(Tui.fg(h, palette.cyan, characters.join("").trimEnd() || " "))
}
