// What `corte render` shows a person at a terminal while it works: a camera's viewfinder with the
// frame just drawn in it, the film's colours filling in as a barcode, its speed and what's left,
// and once it's written, a card of what it made. Pure: lines of text with ANSI colour, from a
// model and a clock, for `monitor.ts` to put on the screen.

/** A colour as `0xRRGGBB`. */
export type Rgb = number

export const rgb = (r: number, g: number, b: number): Rgb =>
  (Math.round(clamp(r)) << 16) | (Math.round(clamp(g)) << 8) | Math.round(clamp(b))
const clamp = (value: number) => Math.max(0, Math.min(255, value))
const red = (color: Rgb) => (color >> 16) & 255
const green = (color: Rgb) => (color >> 8) & 255
const blue = (color: Rgb) => color & 255

/** From `a` to `b`, `t` of the way. */
export const mix = (a: Rgb, b: Rgb, t: number): Rgb =>
  rgb(red(a) + (red(b) - red(a)) * t, green(a) + (green(b) - green(a)) * t, blue(a) + (blue(b) - blue(a)) * t)

const hex = (color: Rgb) => color.toString(16).padStart(6, "0")

// The palette: a darkroom's safelight red, film-stock amber, and the cyan of a scope's trace.
export const palette = {
  rec: 0xff_3b_47,
  amber: 0xff_b5_47,
  cyan: 0x3e_e6_ff,
  magenta: 0xff_3f_a4,
  white: 0xf4_f1_ea,
  label: 0x7d_85_90,
  faint: 0x3a_3f_47,
  ghost: 0x22_26_2c,
  green: 0x5c_ff_8f,
} as const

const ramp: ReadonlyArray<Rgb> = [palette.magenta, palette.amber, palette.cyan]
/** Along the palette's ramp, from magenta through amber to cyan. */
export const gradient = (t: number): Rgb => {
  const at = Math.max(0, Math.min(1, t)) * (ramp.length - 1)
  const index = Math.min(ramp.length - 2, Math.floor(at))
  return mix(ramp[index] ?? palette.magenta, ramp[index + 1] ?? palette.cyan, at - index)
}

/**
 * How many colours a terminal shows: any of 24-bit colour, or the 256 of xterm's palette, which
 * every colour terminal has.
 */
export type Depth = "truecolor" | "256"

/** How text is coloured: not at all when colour is off, else in as many colours as the terminal shows. */
export type Ink = { readonly color: false } | { readonly color: true; readonly depth: Depth }

// xterm's 256 colours past the first 16: a 6×6×6 cube from 16, then 24 greys from 232.
const cubeLevels = [0, 95, 135, 175, 215, 255]
const step = (value: number) => (value < 48 ? 0 : value < 115 ? 1 : Math.min(5, Math.floor((value - 35) / 40)))
const distance = (a: Rgb, b: Rgb) => (red(a) - red(b)) ** 2 + (green(a) - green(b)) ** 2 + (blue(a) - blue(b)) ** 2
const nearest = new Map<Rgb, number>()

/** The colour of xterm's 256 nearest to `color`: in its cube, or among its greys. */
export const xterm256 = (color: Rgb) => {
  const known = nearest.get(color)
  if (known !== undefined) return known
  const [r, g, b] = [step(red(color)), step(green(color)), step(blue(color))]
  const cube = rgb(cubeLevels[r] ?? 0, cubeLevels[g] ?? 0, cubeLevels[b] ?? 0)
  const grey = Math.max(0, Math.min(23, Math.round(((red(color) + green(color) + blue(color)) / 3 - 8) / 10)))
  const greyColor = rgb(8 + grey * 10, 8 + grey * 10, 8 + grey * 10)
  const index = distance(color, greyColor) < distance(color, cube) ? 232 + grey : 16 + 36 * r + 6 * g + b
  if (nearest.size < 65_536) nearest.set(color, index)
  return index
}

const ESC = "\u001b["
// The parameters that set a colour, in front (38) or behind (48), at the terminal's depth.
const sgr = (depth: Depth, layer: 38 | 48, color: Rgb) =>
  depth === "truecolor" ? `${layer};2;${red(color)};${green(color)};${blue(color)}` : `${layer};5;${xterm256(color)}`

export const fg = (ink: Ink, color: Rgb, text: string) =>
  ink.color && text.length > 0 ? `${ESC}${sgr(ink.depth, 38, color)}m${text}${ESC}39m` : text
/** Text in one colour on another. */
export const fgBg = (ink: Ink, front: Rgb, back: Rgb, text: string) =>
  ink.color ? `${ESC}${sgr(ink.depth, 38, front)};${sgr(ink.depth, 48, back)}m${text}${ESC}39;49m` : text
export const bold = (ink: Ink, text: string) => (ink.color ? `${ESC}1m${text}${ESC}22m` : text)
/** A link the terminal opens on a click, where it can; plain text where it can't. */
export const link = (ink: Ink, url: string, text: string) =>
  ink.color ? `\u001b]8;;${url}\u001b\\${text}\u001b]8;;\u001b\\` : text

const segmenter = new Intl.Segmenter()
/** A text's characters as a terminal shows them, an emoji with its modifiers as one. */
export const characters = (text: string) => Array.from(segmenter.segment(text), (part) => part.segment)

// Escape sequences: CSI ones, OSC ones such as links, and APC ones, the parts that move with time.
// oxlint-disable-next-line no-control-regex -- ANSI escapes are control characters
const escapes = /\u001b\[[0-9;?]*[A-Za-z]|\u001b[\]_][^\u001b]*\u001b\\/g
/** A line without its escapes: what a terminal shows of it. */
export const strip = (line: string) => line.replaceAll(escapes, "")

/** How many columns a line takes: its characters, without its escapes. */
export const width = (line: string) => characters(strip(line)).length

/** `text` cut to `columns`, with an ellipsis when it's cut. */
export const fit = (text: string, columns: number) => {
  const letters = characters(text)
  if (letters.length <= columns) return text
  return columns <= 0 ? "" : `${letters.slice(0, columns - 1).join("")}…`
}

const pad = (line: string, columns: number) => line + " ".repeat(Math.max(0, columns - width(line)))

/** corte's name as a badge: dark letters on the gradient, shifting with `shift`. */
export const badge = (ink: Ink, shift = 0) => {
  if (!ink.color) return "[corte]"
  const letters = characters(" corte ")
  return letters
    .map((letter, index) => fgBg(ink, 0x0b_0c_0f, gradient((index / (letters.length - 1) + shift) % 1), letter))
    .map((cell) => `${ESC}1m${cell}${ESC}22m`)
    .join("")
}

/** Text in the palette's gradient, letter by letter. */
export const glow = (ink: Ink, text: string, shift = 0) => {
  const letters = characters(text)
  return letters
    .map((letter, index) => fg(ink, gradient((index / Math.max(1, letters.length - 1) + shift) % 1), letter))
    .join("")
}

const glyphs = String.raw`▓▒░<>/\|=+*#%01`
/**
 * Text as it decodes on a hacker's screen: each character is noise until its moment comes,
 * `stagger` milliseconds after the one before it.
 */
export const decode = (text: string, elapsed: number, stagger = 12) =>
  characters(text)
    .map((character, index) =>
      character === " " || elapsed >= index * stagger + 160
        ? character
        : (glyphs[(index * 7 + Math.floor(elapsed / 45)) % glyphs.length] ?? character),
    )
    .join("")

// --- Pictures ----------------------------------------------------------------------------------

/** A frame's pixels, RGBA, `width × height × 4` bytes. */
export interface Picture {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
  readonly transparent: boolean
}

// What shows through a transparent frame: a dark checkerboard, as an editor shows it.
const checker = (x: number, y: number) => (((x >> 3) + (y >> 3)) & 1 ? 0x2a_2d_33 : 0x1c_1f_24)

const pixel = (picture: Picture, x: number, y: number): Rgb => {
  const px = Math.max(0, Math.min(picture.width - 1, Math.floor(x)))
  const py = Math.max(0, Math.min(picture.height - 1, Math.floor(y)))
  const at = (py * picture.width + px) * 4
  const r = picture.rgba[at] ?? 0
  const g = picture.rgba[at + 1] ?? 0
  const b = picture.rgba[at + 2] ?? 0
  if (!picture.transparent) return rgb(r, g, b)
  const alpha = (picture.rgba[at + 3] ?? 0) / 255
  const under = checker(px, py)
  return rgb(
    r * alpha + red(under) * (1 - alpha),
    g * alpha + green(under) * (1 - alpha),
    b * alpha + blue(under) * (1 - alpha),
  )
}

/** The average colour of a region, from a grid of `samples × samples` points in it. */
const area = (picture: Picture, x0: number, y0: number, x1: number, y1: number, samples: number): Rgb => {
  let r = 0
  let g = 0
  let b = 0
  for (let j = 0; j < samples; j++) {
    for (let i = 0; i < samples; i++) {
      const color = pixel(picture, x0 + ((x1 - x0) * (i + 0.5)) / samples, y0 + ((y1 - y0) * (j + 0.5)) / samples)
      r += red(color)
      g += green(color)
      b += blue(color)
    }
  }
  const n = samples * samples
  return rgb(r / n, g / n, b / n)
}

/** A picture's average colour: what its column of the barcode shows. */
export const average = (picture: Picture): Rgb => area(picture, 0, 0, picture.width, picture.height, 12)

/**
 * A picture scaled to `columns × rows * 2` pixels, two to a character cell, top and bottom, for
 * `▀` to draw with its foreground over its background.
 */
export const cells = (picture: Picture, columns: number, rows: number): ReadonlyArray<Rgb> => {
  const out: Array<Rgb> = []
  const sx = picture.width / columns
  const sy = picture.height / (rows * 2)
  for (let y = 0; y < rows * 2; y++) {
    for (let x = 0; x < columns; x++) out.push(area(picture, x * sx, y * sy, (x + 1) * sx, (y + 1) * sy, 2))
  }
  return out
}

/** A picture shrunk to `width × height`, opaque, as a child process sends it to its parent. */
export const shrink = (picture: Picture, width: number, height: number): Picture => {
  const rgba = new Uint8Array(width * height * 4)
  const sx = picture.width / width
  const sy = picture.height / height
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = area(picture, x * sx, y * sy, (x + 1) * sx, (y + 1) * sy, 2)
      const at = (y * width + x) * 4
      rgba[at] = red(color)
      rgba[at + 1] = green(color)
      rgba[at + 2] = blue(color)
      rgba[at + 3] = 255
    }
  }
  return { width, height, rgba, transparent: false }
}

/** Text over a picture, at a cell: `column` from the left, or from the right when negative. */
export interface Overlay {
  readonly row: number
  readonly column: number
  readonly text: string
  readonly color: Rgb
  /** On half the time, as a REC light. */
  readonly blinking?: boolean
}

/** A picture drawn in half blocks, `columns × rows` cells, with text laid over it. */
export const viewport = (
  ink: Ink,
  picture: Picture | undefined,
  columns: number,
  rows: number,
  overlays: ReadonlyArray<Overlay> = [],
  now = 0,
): ReadonlyArray<string> => {
  const colours = picture === undefined ? undefined : cells(picture, columns, rows)
  const lines: Array<string> = []
  for (let row = 0; row < rows; row++) {
    const texts = new Map<number, { readonly character: string; readonly color: Rgb }>()
    for (const overlay of overlays) {
      if (overlay.row !== row) continue
      const letters = characters(overlay.text)
      const start = overlay.column < 0 ? columns + overlay.column - letters.length + 1 : overlay.column
      letters.forEach((character, index) =>
        texts.set(start + index, {
          character: overlay.blinking === true ? ticking.blink(character, now) : character,
          color: overlay.color,
        }),
      )
    }
    // Each cell's colours, written only where they change from the cell before.
    let line = ""
    let front = -1
    let back = -1
    for (let column = 0; column < columns; column++) {
      const top = colours?.[row * 2 * columns + column] ?? (((column + row) & 1) === 0 ? 0x15_17_1b : 0x10_12_15)
      const bottom = colours?.[(row * 2 + 1) * columns + column] ?? top
      const text = texts.get(column)
      if (!ink.color) {
        line += text?.character ?? (picture === undefined ? "·" : shade(mix(top, bottom, 0.5)))
        continue
      }
      const [character, wantFront, wantBack] =
        text === undefined
          ? ["▀", top, bottom]
          : [text.character, text.color, mix(mix(top, bottom, 0.5), 0x00_00_00, 0.55)]
      if (wantFront !== front) line += `${ESC}${sgr(ink.depth, 38, wantFront)}m`
      if (wantBack !== back) line += `${ESC}${sgr(ink.depth, 48, wantBack)}m`
      front = wantFront
      back = wantBack
      line += character
    }
    lines.push(ink.color ? `${line}${ESC}39;49m` : line)
  }
  return lines
}

// Without colour, a picture as ASCII art by how bright each cell is.
const shades = " .:-=+*#%@"
const shade = (color: Rgb) => {
  const light = (0.2126 * red(color) + 0.7152 * green(color) + 0.0722 * blue(color)) / 255
  return shades[Math.min(shades.length - 1, Math.floor(light * shades.length))] ?? " "
}

// --- Measures ----------------------------------------------------------------------------------

const eighths = " ▏▎▍▌▋▊▉█"
/** A bar `columns` wide, filled to `fraction` in the gradient, to the eighth of a cell. */
export const bar = (ink: Ink, fraction: number, columns: number, colorAt: (t: number) => Rgb = gradient) => {
  const filled = Math.max(0, Math.min(1, fraction)) * columns
  let line = ""
  for (let column = 0; column < columns; column++) {
    const amount = Math.max(0, Math.min(1, filled - column))
    const color = colorAt(column / Math.max(1, columns - 1))
    if (amount >= 1) line += fg(ink, color, "█")
    else if (amount > 0) line += fg(ink, color, eighths[Math.round(amount * 8)] ?? "▌")
    else line += fg(ink, palette.ghost, ink.color ? "━" : "·")
  }
  return line
}

const levels = "▁▂▃▄▅▆▇█"
/** The last `columns` values as a sparkline, scaled to the largest. */
export const sparkline = (ink: Ink, values: ReadonlyArray<number>, columns: number) => {
  const shown = values.slice(-columns)
  const top = Math.max(1e-9, ...shown) * 1.1
  const line = shown
    .map((value, index) =>
      fg(
        ink,
        gradient(index / Math.max(1, shown.length - 1)),
        levels[Math.min(levels.length - 1, Math.floor((value / top) * levels.length))] ?? "▁",
      ),
    )
    .join("")
  return fg(ink, palette.ghost, "▁".repeat(Math.max(0, columns - shown.length))) + line
}

const spinner = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
export const spin = (now: number) => spinner[Math.floor(now / 80) % spinner.length] ?? "⠋"

// A part of a line that moves with time, for the painter to fill in as it writes the line, even
// while the render's thread is too busy to draw it again: an APC sequence a terminal ignores, then
// what it shows now. See `Painter.core`.
const moving = (kind: string, argument: string | number, shown: string) =>
  `\u001b_corte;${kind};${argument};${shown.length}\u001b\\${shown}`

/** Parts of a line that move with time, as they are `now`. */
export const ticking = {
  /** The spinner. */
  spin: (now: number) => moving("spin", 0, spin(now)),
  /** `text`, on half the time. */
  blink: (text: string, now: number) =>
    moving("blink", text, Math.floor(now / 530) % 2 === 0 ? text : " ".repeat(text.length)),
  /** The time since `start`, `columns` wide. */
  since: (start: number, now: number, columns = 7) => moving("since", start, clock(now - start).padEnd(columns)),
  /** The time left until `end`, `columns` wide. */
  until: (end: number, now: number, columns = 7) => moving("until", end, clock(Math.max(0, end - now)).padEnd(columns)),
}

/** Seconds as a person reads them: `0.8s`, `12.4s`, `3m 05s`. */
export const clock = (milliseconds: number) => {
  if (!Number.isFinite(milliseconds)) return "–"
  const s = Math.max(0, milliseconds) / 1000
  if (s < 60) return `${s.toFixed(s < 10 ? 2 : 1)}s`
  const minutes = Math.floor(s / 60)
  return `${minutes}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`
}

/** A frame as a timecode, `HH:MM:SS:FF`, at the film's rate. */
export const timecode = (frame: number, fps: number) => {
  const nominal = Math.max(1, Math.round(fps))
  const whole = Math.floor(frame / nominal)
  const two = (value: number) => String(value).padStart(2, "0")
  return `${two(Math.floor(whole / 3600))}:${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}:${two(frame % nominal)}`
}

export const mebibytes = (value: number) => `${value.toFixed(0)} MiB`
export const bytes = (value: number) =>
  value >= 1e9
    ? `${(value / 1e9).toFixed(2)} GB`
    : value >= 1e6
      ? `${(value / 1e6).toFixed(1)} MB`
      : value >= 1e3
        ? `${(value / 1e3).toFixed(0)} kB`
        : `${value} B`

// --- The render monitor ------------------------------------------------------------------------

/** A shot of the film, by the frames of the render it covers. */
export interface Shot {
  readonly name: string
  /** Its first frame, among the frames drawn. */
  readonly from: number
  readonly to: number
}

/** One process drawing a share of the frames, or the one drawing them all. */
export interface Lane {
  /** Its frames, among the frames drawn: from `from` up to `to`. */
  readonly from: number
  readonly to: number
  /** How many of them it has drawn. */
  done: number
  /** The last one it drew, and what it showed. */
  head: number
  picture: Picture | undefined
}

/** Everything the monitor shows, as it stands. */
export interface Render {
  readonly file: string
  readonly scene: string | undefined
  readonly width: number
  readonly height: number
  readonly fps: number
  /** How the frames are drawn: the backend and how many at once. */
  readonly how: string
  /** The composition's frame the first one drawn is. */
  readonly offset: number
  readonly count: number
  readonly shots: ReadonlyArray<Shot>
  readonly lanes: ReadonlyArray<Lane>
  /** Each frame's average colour, `-1` until it's drawn. */
  readonly colors: Int32Array
  readonly startedAt: number
  /** When each of the last frames was done, for the speed now. */
  readonly stamps: Array<number>
  /** Frames a second, sampled as it goes, for the sparkline. */
  readonly speeds: Array<number>
  sceneMs: number
  rasterMs: number
  /** What it's doing once the frames are drawn: FFmpeg finishing, the parts being joined. */
  phase: string | undefined
  memory: number
}

export const done = (render: Render) => render.lanes.reduce((sum, lane) => sum + lane.done, 0)

/** Frames a second over the last second and a half. */
export const speed = (render: Render, now: number) => {
  const recent = render.stamps.filter((stamp) => now - stamp <= 1500)
  if (recent.length < 2) return recent.length === 0 ? 0 : recent.length / 1.5
  const span = Math.max(250, now - (recent[0] ?? now))
  return (recent.length / span) * 1000
}

const label = (ink: Ink, text: string, elapsed: number) => fg(ink, palette.label, decode(text, elapsed).padEnd(9))

/** The lines the monitor shows at `now`, at most `columns` wide and `rows` tall. */
export const monitor = (ink: Ink, render: Render, now: number, columns: number, rows: number) => {
  const elapsed = now - render.startedAt
  const total = Math.max(16, Math.min(columns - 1, 150))
  const finished = done(render)
  const fraction = render.count === 0 ? 1 : finished / render.count
  const fps = speed(render, now)
  const overall = elapsed > 0 ? (finished / elapsed) * 1000 : 0
  const rate = fps > 0 ? fps : overall
  const remaining = rate > 0 ? ((render.count - finished) / rate) * 1000 : Number.POSITIVE_INFINITY
  const filmMs = (finished / render.fps) * 1000
  const lines: Array<string> = []

  // The header: corte's name in its gradient, what's drawn, and how.
  const title = `${render.file}${render.scene === undefined ? "" : ` · ${render.scene}`}`
  const right = `${render.width}×${render.height} · ${formatFps(render.fps)} · ${render.how}`
  const left = `${badge(ink, elapsed / 6000)} ${fg(ink, palette.label, "render")} ${fg(ink, palette.white, decode(fit(title, total - 30), elapsed, 6))}`
  const gap = total - width(left) - right.length - 2
  lines.push(gap >= 2 ? ` ${left}${" ".repeat(gap)}${fg(ink, palette.label, right)}` : ` ${left}`, "")

  // The viewfinder, and beside it the numbers, when there's room for both.
  const panel = total >= 78 ? 36 : 0
  const fixed = 12 + (render.lanes.length > 1 ? render.lanes.length : 0)
  const roomRows = Math.max(4, rows - fixed)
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
  const view = viewfinder(ink, render, now, viewColumns, viewRows)
  const stats = panel === 0 ? [] : numbers(ink, render, now, { finished, fps, remaining, filmMs, elapsed })
  const height = Math.max(view.length, stats.length)
  for (let index = 0; index < height; index++) {
    const viewLine = view[index] ?? " ".repeat(viewColumns + 4)
    lines.push(` ${viewLine}${panel === 0 ? "" : `   ${stats[index] ?? ""}`}`)
  }
  if (panel === 0) {
    lines.push(
      ` ${label(ink, "speed", elapsed)}${fg(ink, palette.white, `${rate.toFixed(1)} fps`)}  ${label(ink, "left", elapsed)}${fg(ink, palette.white, clock(remaining))}`,
    )
  }

  // A scan line: the frame's pixels, as the bytes they are.
  lines.push(` ${scan(ink, render, total - 2)}`, "")

  // The film's barcode, a column a few frames, coloured as they're drawn, under the shots' names.
  const stripColumns = total - 2
  lines.push(` ${shotNames(ink, render, stripColumns)}`)
  const strip = barcode(ink, render, stripColumns, now)
  lines.push(` ${strip}`, ` ${strip}`, ` ${heads(ink, render, stripColumns)}`)

  // One bar for each process, when there are several.
  if (render.lanes.length > 1) {
    render.lanes.forEach((lane, index) => {
      const size = lane.to - lane.from
      const count = `${String(lane.done).padStart(String(size).length)}/${size}`
      const name = fg(ink, palette.label, `proc ${index + 1}`.padEnd(8))
      lines.push(
        ` ${name}${bar(ink, size === 0 ? 1 : lane.done / size, Math.max(8, total - 30))} ${fg(ink, palette.white, count)}`,
      )
    })
  }

  // The whole of it: how far, and what it's doing.
  const percent = `${(fraction * 100).toFixed(1).padStart(5)}%`
  const counted = `${finished}/${render.count}`
  lines.push(
    ` ${bar(ink, fraction, Math.max(8, total - 4 - percent.length - counted.length - 4))}  ${bold(ink, fg(ink, palette.white, percent))}  ${fg(ink, palette.label, counted)}`,
  )
  const doing =
    render.phase ??
    (render.lanes.length > 1 ? `drawing in ${render.lanes.length} processes` : `drawing ${render.count} frames`)
  lines.push(
    ` ${fg(ink, palette.cyan, ticking.spin(now))} ${fg(ink, palette.white, doing)}${fg(ink, palette.faint, "  ·  ctrl-c stops")}`,
  )
  return lines.slice(0, Math.max(1, rows - 1)).map((line) => clip(line, columns - 1))
}

const formatFps = (fps: number) => (Number.isInteger(fps) ? `${fps} fps` : `${fps.toFixed(3)} fps`)

/** A line cut to `columns`, escapes kept, so nothing ever wraps. */
export const clip = (line: string, columns: number) => {
  if (width(line) <= columns) return line
  let out = ""
  let shown = 0
  let at = 0
  while (at < line.length && shown < columns) {
    escapes.lastIndex = at
    const escape = escapes.exec(line)
    if (escape !== null && escape.index === at) {
      out += escape[0]
      at += escape[0].length
      continue
    }
    const point = line.codePointAt(at) ?? 0
    const character = String.fromCodePoint(point)
    out += character
    at += character.length
    shown++
  }
  return `${out}\u001b[0m`
}

// The viewfinder: corner marks round the picture, REC and the timecode over it.
const viewfinder = (ink: Ink, render: Render, now: number, columns: number, rows: number) => {
  const mark = (text: string) => fg(ink, palette.label, text)
  const top = `${mark("┌─")}${" ".repeat(columns)}${mark("─┐")}`
  const bottom = `${mark("└─")}${" ".repeat(columns)}${mark("─┘")}`
  const lanes = render.lanes
  const layout =
    lanes.length > 1 ? grid(lanes.length, columns, rows, render.height / Math.max(1, render.width)) : undefined
  const tiled = layout !== undefined && layout.width >= 12
  const tile = tiled ? layout : { perRow: 1, width: columns, height: rows }
  const shown = tiled ? lanes : [latest(lanes)]
  const pictures = shown.map((lane, index) => {
    const frame = render.offset + (lane?.head ?? 0)
    const finished = lane !== undefined && lane.done >= lane.to - lane.from
    const overlays: Array<Overlay> = [
      finished
        ? { row: 0, column: 1, text: tile.width < 26 ? "✓" : "✓ DONE", color: palette.green }
        : { row: 0, column: 1, text: "●", color: palette.rec, blinking: true },
      ...(finished || tile.width < 26 ? [] : [{ row: 0, column: 3, text: "REC", color: palette.rec }]),
      { row: 0, column: -2, text: timecode(frame, render.fps), color: palette.white },
    ]
    if (tile.height >= 4) {
      const shot = shotAt(render, lane?.head ?? 0)
      if (shot !== undefined && tile.width >= 30) {
        overlays.push({ row: tile.height - 1, column: 2, text: fit(shot, tile.width - 12), color: palette.amber })
      }
      overlays.push({
        row: tile.height - 1,
        column: -2,
        text: tiled ? `P${index + 1}` : `${render.width}×${render.height}`,
        color: tiled ? palette.cyan : palette.label,
      })
    }
    return viewport(ink, lane?.picture, tile.width, tile.height, overlays, now)
  })
  const lines = [top]
  for (let first = 0; first < pictures.length; first += tile.perRow) {
    if (first > 0) lines.push(" ".repeat(columns + 4))
    const row = pictures.slice(first, first + tile.perRow)
    for (let line = 0; line < tile.height; line++) {
      lines.push(`  ${pad(row.map((picture) => picture[line] ?? "").join(" "), columns)}  `)
    }
  }
  lines.push(bottom)
  return lines
}

/** How `count` pictures of an `aspect` tile `columns × rows` cells, as large as they can be. */
export const grid = (count: number, columns: number, rows: number, aspect: number) => {
  let best = { perRow: count, width: 0, height: 0 }
  for (let perRow = 1; perRow <= count; perRow++) {
    const lines = Math.ceil(count / perRow)
    let width = Math.floor((columns - (perRow - 1)) / perRow)
    let height = Math.max(1, Math.round((width * aspect) / 2))
    if (lines * height + (lines - 1) > rows) {
      height = Math.max(1, Math.floor((rows - (lines - 1)) / lines))
      width = Math.min(width, Math.round((height * 2) / aspect))
    }
    if (width > best.width) best = { perRow, width, height }
  }
  return best
}

// The lane that drew last, for the one picture shown when there's no room for each.
const latest = (lanes: ReadonlyArray<Lane>) =>
  lanes.reduce<Lane | undefined>(
    (best, lane) => (lane.picture !== undefined && (best === undefined || lane.done > 0) ? lane : best),
    lanes[0],
  )

const shotAt = (render: Render, index: number) =>
  render.shots.find((shot) => index >= shot.from && index < shot.to)?.name

// The panel of numbers beside the viewfinder.
const numbers = (
  ink: Ink,
  render: Render,
  now: number,
  measured: {
    readonly finished: number
    readonly fps: number
    readonly remaining: number
    readonly filmMs: number
    readonly elapsed: number
  },
) => {
  const { finished, fps, remaining, filmMs, elapsed } = measured
  const value = (text: string) => fg(ink, palette.white, text)
  const dim = (text: string) => fg(ink, palette.label, text)
  const row = (name: string, text: string) => `${label(ink, name, elapsed)}${text}`
  const digits = String(render.count).length
  const stages = render.sceneMs + render.rasterMs
  const realtime = elapsed > 0 ? filmMs / elapsed : 0
  const lane = latest(render.lanes)
  const shot = shotAt(render, lane?.head ?? 0)
  const shotIndex = render.shots.findIndex((each) => each.name === shot)
  return [
    "",
    row(
      "frame",
      `${bold(ink, value(String(finished).padStart(digits, "0")))}${dim(` / ${String(render.count).padStart(digits, "0")}`)}`,
    ),
    row("film", `${value(clock(filmMs))}${dim(` of ${clock((render.count / render.fps) * 1000)}`)}`),
    row(
      "shot",
      shot === undefined
        ? dim("–")
        : `${fg(ink, palette.amber, fit(shot, 16))}${dim(` ${shotIndex + 1}/${render.shots.length}`)}`,
    ),
    "",
    row("speed", `${value(`${fps.toFixed(1).padStart(5)} fps`)} ${sparkline(ink, render.speeds, 12)}`),
    row("realtime", value(`${realtime.toFixed(2)}×`)),
    row("elapsed", value(ticking.since(render.startedAt, now))),
    row(
      "left",
      value(
        finished === render.count
          ? "0s"
          : Number.isFinite(remaining)
            ? ticking.until(now + remaining, now)
            : clock(remaining),
      ),
    ),
    "",
    row(
      "raster",
      `${bar(ink, stages === 0 ? 0 : render.rasterMs / stages, 10, () => palette.cyan)} ${dim(percentOf(render.rasterMs, stages))}`,
    ),
    row(
      "scene",
      `${bar(ink, stages === 0 ? 0 : render.sceneMs / stages, 10, () => palette.magenta)} ${dim(percentOf(render.sceneMs, stages))}`,
    ),
    row("memory", value(mebibytes(render.memory))),
  ].map((line) => (now < 0 ? "" : line))
}

const percentOf = (part: number, whole: number) => `${whole === 0 ? 0 : Math.round((part / whole) * 100)}%`

// The middle row of the latest picture, sampled across, each pixel as its hex in its own colour.
const scan = (ink: Ink, render: Render, columns: number) => {
  const lane = latest(render.lanes)
  const picture = lane?.picture
  const address = `0x${(((render.offset + (lane?.head ?? 0)) * render.width * render.height * 4) >>> 0).toString(16).padStart(8, "0")}`
  const head = `${fg(ink, palette.faint, address)} `
  const room = columns - address.length - 1
  const count = Math.max(0, Math.floor((room + 1) / 7))
  if (picture === undefined) return head + fg(ink, palette.ghost, "·".repeat(Math.max(0, room)))
  const y = Math.floor(picture.height / 2)
  const words: Array<string> = []
  for (let index = 0; index < count; index++) {
    const color = pixel(picture, ((index + 0.5) * picture.width) / count, y)
    words.push(fg(ink, mix(color, palette.white, 0.25), hex(color)))
  }
  return head + words.join(" ")
}

// The barcode: each column the average colour of the frames under it, as far as they're drawn.
const barcode = (ink: Ink, render: Render, columns: number, now: number) => {
  let line = ""
  for (let column = 0; column < columns; column++) {
    const from = Math.floor((column * render.count) / columns)
    const to = Math.max(from + 1, Math.floor(((column + 1) * render.count) / columns))
    let r = 0
    let g = 0
    let b = 0
    let n = 0
    for (let index = from; index < to && index < render.count; index++) {
      const color = render.colors[index] ?? -1
      if (color < 0) continue
      r += red(color)
      g += green(color)
      b += blue(color)
      n++
    }
    if (n === 0) {
      const head = render.lanes.some(
        (lane) => lane.done < lane.to - lane.from && lane.from + lane.done >= from && lane.from + lane.done < to,
      )
      line += head
        ? fg(ink, Math.floor(now / 120) % 2 === 0 ? palette.white : palette.cyan, "▒")
        : fg(ink, palette.ghost, ink.color ? "░" : ".")
    } else line += ink.color ? fg(ink, rgb(r / n, g / n, b / n), "█") : shade(rgb(r / n, g / n, b / n))
  }
  return line
}

const columnOf = (render: Render, index: number, columns: number) =>
  Math.min(columns - 1, Math.floor((index * columns) / Math.max(1, render.count)))

// The shots' names over the barcode, each at its first column, as far as the next one.
const shotNames = (ink: Ink, render: Render, columns: number) => {
  const slots: Array<string> = Array.from({ length: columns }, () => " ")
  const starts = render.shots.map((shot) => columnOf(render, shot.from, columns))
  const colored: Array<boolean> = Array.from({ length: columns }, () => false)
  render.shots.forEach((shot, index) => {
    const start = starts[index] ?? 0
    const end = starts[index + 1] ?? columns
    const text = characters(fit(`▏${shot.name}`, Math.max(0, end - start - 1)))
    text.forEach((character, offset) => {
      slots[start + offset] = character
      colored[start + offset] = offset > 0
    })
  })
  return slots
    .map((character, index) => fg(ink, colored[index] === true ? palette.amber : palette.faint, character))
    .join("")
}

// Under the barcode, an arrow at each process's place.
const heads = (ink: Ink, render: Render, columns: number) => {
  const characters: Array<string> = Array.from({ length: columns }, () => " ")
  for (const lane of render.lanes) {
    if (lane.done >= lane.to - lane.from) continue
    characters[columnOf(render, lane.from + lane.done, columns)] = "▲"
  }
  return fg(ink, palette.cyan, characters.join("").trimEnd())
}

// --- The card it leaves ------------------------------------------------------------------------

/** What a render made, for the card it leaves behind. */
export interface Written {
  readonly output: string
  /** The output as the card shows it: near the working directory, relative to it. */
  readonly shown: string
  readonly url: string
  readonly size: number | undefined
  readonly milliseconds: number
  readonly prepareMs: number
  readonly sceneMs: number
  readonly rasterMs: number
  readonly ffmpeg: { readonly cpuSeconds: number; readonly wallSeconds: number } | undefined
  readonly processes: number
  readonly memory: number | undefined
}

const perFrame = (milliseconds: number, count: number) => {
  const each = milliseconds / Math.max(1, count)
  return each >= 1000 ? clock(each) : `${each.toFixed(each < 10 ? 1 : 0)}ms`
}

/** The card a render leaves: the film's barcode, what was written, and where the time went. */
export const card = (ink: Ink, render: Render, written: Written, columns: number) => {
  const total = Math.max(16, Math.min(columns - 1, 150))
  const value = (text: string) => fg(ink, palette.white, text)
  const dim = (text: string) => fg(ink, palette.label, text)
  const filmMs = (render.count / render.fps) * 1000
  const strip = barcode(ink, render, total - 2, 0)
  const lines = [
    "",
    ` ${fg(ink, palette.green, "✓")} ${bold(ink, value("wrote"))} ${link(ink, written.url, bold(ink, glow(ink, written.shown)))}${written.size === undefined ? "" : dim(`  ${bytes(written.size)}`)}`,
    "",
    ` ${shotNames(ink, render, total - 2)}`,
    ` ${strip}`,
    ` ${strip}`,
    "",
    ` ${dim("film    ")}${value(clock(filmMs))}${dim(` · ${render.count} frames · ${render.width}×${render.height} · ${formatFps(render.fps)}${render.shots.length > 1 ? ` · ${render.shots.length} shots` : ""}`)}`,
    ` ${dim("took    ")}${value(clock(written.milliseconds))}${dim(` · ${(filmMs / Math.max(1, written.milliseconds)).toFixed(2)}× realtime · ${((render.count / Math.max(1, written.milliseconds)) * 1000).toFixed(1)} fps${written.processes > 1 ? ` · ${written.processes} processes` : ""}`)}`,
  ]
  // Where the time went: preparing, then drawing and encoding, side by side in one bar.
  const span = Math.max(12, Math.min(48, total - 40))
  const preparing = Math.round((written.prepareMs / Math.max(1, written.milliseconds)) * span)
  lines.push(
    "",
    ` ${dim("time    ")}${fg(ink, palette.amber, "█".repeat(preparing))}${fg(ink, palette.cyan, "█".repeat(Math.max(0, span - preparing)))} ${fg(ink, palette.amber, "prepare")} ${value(clock(written.prepareMs))}${dim(" · ")}${fg(ink, palette.cyan, "draw")} ${value(clock(written.milliseconds - written.prepareMs))}`,
  )
  // What each frame cost, building its scene and rasterizing it, on one thread.
  const work = written.sceneMs + written.rasterMs
  if (work > 0) {
    const building = Math.round((written.sceneMs / work) * span)
    lines.push(
      ` ${dim("a frame ")}${fg(ink, palette.magenta, "█".repeat(building))}${fg(ink, palette.cyan, "█".repeat(Math.max(0, span - building)))} ${fg(ink, palette.magenta, "scene")} ${value(perFrame(written.sceneMs, render.count))}${dim(" · ")}${fg(ink, palette.cyan, "raster")} ${value(perFrame(written.rasterMs, render.count))}`,
    )
  }
  if (written.ffmpeg !== undefined) {
    lines.push(
      ` ${dim("ffmpeg  ")}${value(clock(written.ffmpeg.cpuSeconds * 1000))}${dim(` cpu · ${clock(written.ffmpeg.wallSeconds * 1000)} wall`)}`,
    )
  }
  if (written.memory !== undefined) lines.push(` ${dim("memory  ")}${value(mebibytes(written.memory))}${dim(" peak")}`)
  lines.push("")
  return lines.map((line) => clip(line, columns - 1))
}
