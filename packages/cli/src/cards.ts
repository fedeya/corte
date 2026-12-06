import * as Schema from "effect/Schema"
import * as Scene from "@corte/core/Scene"
import * as Footer from "./footer.ts"
import * as Moving from "./motion.ts"
import * as Screen from "./screen.ts"
import * as Tui from "./tui.ts"

// How each command answers a person at a terminal: the same facts as its lines for a program, laid
// out to be seen, a frame as a picture, a timeline as an editor's tracks, a mix as meters. Each
// card's facts are a Schema, since they cross to the thread that draws them.

const { palette } = Screen
const { done, wrong, warn } = Tui.marks

/** A file a command wrote: as a person reads it, as a link a terminal opens, and how big it is. */
export const Written = Schema.Struct({ shown: Schema.String, url: Schema.String, size: Schema.optional(Schema.Finite) })

/** A PNG and its size in pixels. */
export const Png = Schema.Struct({ png: Schema.Uint8Array, width: Schema.Int, height: Schema.Int })

/** Something that spans frames: a shot, an overlay, a sound or a line. */
export const Span = Schema.Struct({ startFrame: Schema.Int, endFrame: Schema.Int, label: Schema.String })
export type Span = typeof Span.Type

const Warning = Schema.Struct({ frame: Schema.Int, message: Schema.String })

/**
 * A level in decibels, infinite where silence makes it so: a silent mix is `"-Infinity"`, a voice too
 * quiet to measure stands `"-Infinity"` over what's under it, and one with nothing under it `"Infinity"`.
 */
export const Decibels = Schema.Union([Schema.Finite, Schema.Literals(["-Infinity", "Infinity"])])
export type Decibels = typeof Decibels.Type

/** A level as a number, infinities included. */
export const level = (decibels: Decibels) =>
  typeof decibels === "number" ? decibels : decibels === "Infinity" ? Infinity : -Infinity

/** `corte frame`: the frame, where it is, the file, and what the file couldn't keep. */
export const Frame = Schema.TaggedStruct("Frame", {
  file: Schema.String,
  picture: Schema.optional(Png),
  frame: Schema.Int,
  fps: Schema.Finite,
  width: Schema.Int,
  height: Schema.Int,
  shot: Schema.optional(Schema.String),
  written: Written,
  warnings: Schema.Array(Schema.String),
})
export type Frame = typeof Frame.Type

/** `corte strip`: the contact sheet, the file, and what the file couldn't keep. */
export const Strip = Schema.TaggedStruct("Strip", {
  file: Schema.String,
  picture: Schema.optional(Png),
  written: Written,
  warnings: Schema.Array(Schema.String),
})

/** `corte timeline`: the shots, the overlays, each role's sounds and lines, and the silences between lines, by frame. */
export const Timeline = Schema.TaggedStruct("Timeline", {
  file: Schema.String,
  frames: Schema.Int,
  fps: Schema.Finite,
  shots: Schema.Array(Span),
  overlays: Schema.Array(Span),
  tracks: Schema.Array(Schema.Struct({ role: Schema.String, clips: Schema.Array(Span) })),
  silences: Schema.Array(Span),
  nests: Schema.Array(Schema.String),
  warnings: Schema.Array(Warning),
})
export type Timeline = typeof Timeline.Type

/** `corte inspect`: a frame's scene, and what doesn't fit. */
export const Inspect = Schema.TaggedStruct("Inspect", {
  file: Schema.String,
  frame: Schema.Int,
  fps: Schema.Finite,
  width: Schema.Int,
  height: Schema.Int,
  version: Schema.Int,
  root: Scene.Node,
  unfit: Schema.Array(Schema.String),
})

/** `corte motion`: the frames looked at, the cuts between them, and how each view asked about moved. */
export const Motion = Schema.TaggedStruct("Motion", {
  file: Schema.String,
  fps: Schema.Finite,
  frames: Moving.Coverage,
  cuts: Schema.Array(Moving.Cut),
  views: Schema.Array(Moving.Motion),
  picture: Schema.optional(Png),
  written: Schema.optional(Written),
  warnings: Schema.Array(Schema.String),
})
export type Motion = typeof Motion.Type

/** `corte snapshot`: each approved frame saved, checked or forgotten, marked, and what it adds up to. */
export const Snapshot = Schema.TaggedStruct("Snapshot", {
  file: Schema.String,
  command: Schema.String,
  rows: Schema.Array(Schema.Struct({ mark: Schema.Literals(["done", "wrong", "warn"]), text: Schema.String })),
  summary: Schema.String,
  picture: Schema.optional(Png),
  written: Schema.optional(Written),
})

/** `corte listen`: the mix's loudness, each voice's margin over what plays under it, what was heard. */
export const Listen = Schema.TaggedStruct("Listen", {
  file: Schema.String,
  loudness: Decibels,
  truePeak: Decibels,
  platform: Schema.Finite,
  /** How far a voice must stand over what's under it to be made out, in dB. */
  clear: Schema.Finite,
  lines: Schema.Array(
    Schema.Struct({
      startFrame: Schema.Int,
      margin: Decibels,
      who: Schema.String,
      text: Schema.String,
      understood: Schema.optional(Schema.Finite),
      heard: Schema.optional(Schema.String),
    }),
  ),
  warnings: Schema.Array(Warning),
  fps: Schema.Finite,
  hint: Schema.optional(Schema.String),
})
export type Listen = typeof Listen.Type

/** `corte check`: what it found, by kind. */
export const Check = Schema.TaggedStruct("Check", {
  file: Schema.String,
  frames: Schema.Int,
  fps: Schema.Finite,
  sections: Schema.Array(
    Schema.Struct({
      title: Schema.String,
      findings: Schema.Array(
        Schema.Struct({ frame: Schema.Int, severity: Schema.Literals(["error", "warning"]), text: Schema.String }),
      ),
    }),
  ),
})
export type Check = typeof Check.Type

/** `corte captions`: each caption at its time, and the file. */
export const Captions = Schema.TaggedStruct("Captions", {
  file: Schema.String,
  fps: Schema.Finite,
  cues: Schema.Array(Schema.Struct({ startFrame: Schema.Int, endFrame: Schema.Int, text: Schema.String })),
  written: Written,
  note: Schema.optional(Schema.String),
})

/** `corte doctor`: what this machine can do, each thing ready or how to get it. */
export const Doctor = Schema.TaggedStruct("Doctor", {
  platform: Schema.String,
  checks: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      ok: Schema.Boolean,
      detail: Schema.String,
      for: Schema.String,
      next: Schema.optional(Schema.String),
    }),
  ),
  summary: Schema.String,
})

/** What went wrong: the message, and what to run or ask next. */
export const Problem = Schema.TaggedStruct("Problem", {
  message: Schema.String,
  next: Schema.optional(Schema.String),
  ask: Schema.optional(Schema.String),
})

/** `corte render`: the film's barcode, what was written, and where the time went. */
export const Rendered = Schema.TaggedStruct("Rendered", {
  count: Schema.Int,
  fps: Schema.Finite,
  width: Schema.Int,
  height: Schema.Int,
  shots: Footer.Rendering.fields.shots,
  colors: Footer.Rendering.fields.colors,
  written: Written,
  milliseconds: Schema.Finite,
  prepareMs: Schema.Finite,
  sceneMs: Schema.Finite,
  rasterMs: Schema.Finite,
  ffmpeg: Schema.optional(Schema.Struct({ cpuSeconds: Schema.Finite, wallSeconds: Schema.Finite })),
  processes: Schema.Int,
  memory: Schema.optional(Schema.Finite),
})

/** A command's card. */
export const Shown = Schema.Union([
  Frame,
  Strip,
  Timeline,
  Inspect,
  Motion,
  Snapshot,
  Listen,
  Check,
  Captions,
  Doctor,
  Problem,
  Rendered,
])
export type Shown = typeof Shown.Type

/** What a card is given: which, and the terminal's size. */
export const Props = Schema.Struct({ shown: Shown, columns: Schema.Int, rows: Schema.Int })
export type Props = typeof Props.Type

/** A command's card, drawn once. */
export const Card = Tui.component({ name: "Card", props: Props, model: Schema.Struct({}), message: Schema.Never }).make(
  {
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => {
      const { shown, columns, rows } = h.props
      const width = Math.max(24, Math.min(columns - 1, 150))
      const body = (() => {
        switch (shown._tag) {
          case "Frame":
            return frame(h, shown, width, rows)
          case "Strip":
            return strip(h, shown, width, rows)
          case "Timeline":
            return timeline(h, shown, width)
          case "Inspect":
            return inspect(h, shown, width)
          case "Motion":
            return motion(h, shown, width, rows)
          case "Snapshot":
            return snapshot(h, shown, width, rows)
          case "Listen":
            return listen(h, shown, width)
          case "Check":
            return check(h, shown, width)
          case "Captions":
            return captions(h, shown, width)
          case "Doctor":
            return doctor(h, shown, width)
          case "Problem":
            return problem(h, shown, width)
          case "Rendered":
            return rendered(h, shown, width)
        }
      })()
      return h.box.style({ flexDirection: "column", paddingLeft: 1, width: width + 1 }).children(...body)
    },
  },
)

// --- Parts every card has ----------------------------------------------------------------------

/** corte's badge, the command and what it works on, and on the right what it is. */
const header = <M>(h: Tui.H<M>, width: number, command: string, subject: string, meta = "") =>
  h.box
    .style({ flexDirection: "row", justifyContent: "space-between", width })
    .children(
      Tui.line(h).children(
        ...Tui.badge(h),
        " ",
        Tui.dim(h, command),
        " ",
        Tui.value(h, Screen.fit(subject, Math.max(8, width - meta.length - 14))),
      ),
      Tui.line(h).children(Tui.dim(h, meta)),
    )

/** What a command wrote: a file, as a link, and how big it is. */
const wrote = <M>(h: Tui.H<M>, written: typeof Written.Type, width: number) => {
  const lead = [done(h), " ", Tui.strong(h, palette.white, "wrote"), " "]
  const link = (row: string) => h.a.href(written.url).children(h.b.children(...Tui.glow(h, row)))
  const size = written.size === undefined ? "" : `  ${Screen.bytes(written.size)}`
  // A long path is broken where a row ends, rather than cut: it says where the file is.
  if (Screen.characters(`${written.shown}${size}`).length <= width - 8) {
    return [Tui.line(h).children(...lead, link(written.shown), size === "" ? null : Tui.dim(h, size))]
  }
  return [
    ...Tui.wrapped(h, width, lead, 8, written.shown, link),
    ...(size === "" ? [] : [Tui.line(h).children(" ".repeat(6), Tui.dim(h, size))]),
  ]
}

/** A PNG in a viewfinder's corner marks, as big as fits. */
const framed = <M>(h: Tui.H<M>, picture: typeof Png.Type, columns: number, rows: number) => {
  const fits = Tui.fitting(picture.width, picture.height, columns, rows)
  const marks = Tui.viewfinder(h, fits.columns)
  return h.box
    .style({ flexDirection: "column" })
    .children(
      marks.top,
      h.box
        .style({ paddingLeft: 2 })
        .children(h.picture.style({ source: picture.png, fit: "fit", width: fits.columns, height: fits.rows })),
      marks.bottom,
    )
}

// --- Pictures ----------------------------------------------------------------------------------

/** What a written picture couldn't keep, each under a warning mark. */
const losses = <M>(h: Tui.H<M>, warnings: ReadonlyArray<string>, width: number) =>
  warnings.length === 0
    ? []
    : [
        Tui.blank(h),
        ...warnings.flatMap((warning) =>
          Tui.wrapped(h, width, [warn(h), " "], 2, warning, (row) => Tui.fg(h, palette.amber, row)),
        ),
      ]

const frame = <M>(h: Tui.H<M>, facts: Frame, width: number, rows: number) => {
  const timecode = Screen.timecode(facts.frame, facts.fps)
  const meta = `${facts.width}×${facts.height} · frame ${facts.frame} · ${timecode}${facts.shot === undefined ? "" : ` · ${facts.shot}`}`
  return [
    header(h, width, "frame", facts.file, meta),
    Tui.blank(h),
    facts.picture === undefined ? null : framed(h, facts.picture, Math.min(width - 8, 120), Math.max(6, rows - 9)),
    facts.picture === undefined ? null : Tui.blank(h),
    ...wrote(h, facts.written, width),
    ...losses(h, facts.warnings, width),
  ]
}

const strip = <M>(h: Tui.H<M>, facts: typeof Strip.Type, width: number, rows: number) => [
  header(h, width, "strip", facts.file),
  Tui.blank(h),
  facts.picture === undefined ? null : framed(h, facts.picture, Math.min(width - 8, 160), Math.max(6, rows - 8)),
  facts.picture === undefined ? null : Tui.blank(h),
  ...wrote(h, facts.written, width),
  ...losses(h, facts.warnings, width),
]

// --- The timeline ------------------------------------------------------------------------------

// Each shot its own colour, around the palette.
const shotColors: ReadonlyArray<Screen.Rgb> = [0x5b_8c_ff, 0xff_7a_59, 0x3e_c9_a7, 0xc7_7d_ff, 0xff_c8_57, 0x4f_d1_ff]
const roleColors = new Map<string, Screen.Rgb>([
  ["music", palette.magenta],
  ["effects", palette.cyan],
  ["dialogue", palette.amber],
  ["ambience", palette.green],
])

/** Clips on rows, as few as don't overlap: an editor's track with its layers. */
export const stack = (clips: ReadonlyArray<Span>, rows: number) => {
  const layers: Array<Array<Span>> = []
  for (const clip of [...clips].sort((a, b) => a.startFrame - b.startFrame)) {
    const free = layers.find((layer) => (layer.at(-1)?.endFrame ?? 0) <= clip.startFrame)
    if (free !== undefined) free.push(clip)
    else if (layers.length < rows) layers.push([clip])
    else layers.at(-1)?.push(clip)
  }
  return layers
}

// One row of a track: each clip a block of its colour from its first column to its last, its label
// in it where there's room.
const track = <M>(
  h: Tui.H<M>,
  clips: ReadonlyArray<Span>,
  frames: number,
  columns: number,
  colorOf: (index: number) => Screen.Rgb,
) => {
  const cells: Array<{ character: string; color: Screen.Rgb | undefined; text: boolean }> = Array.from(
    { length: columns },
    () => ({ character: "·", color: undefined, text: false }),
  )
  const at = (frame: number) => Math.min(columns - 1, Math.max(0, Math.floor((frame / Math.max(1, frames)) * columns)))
  clips.forEach((clip, index) => {
    const from = at(clip.startFrame)
    const to = Math.max(from + 1, at(clip.endFrame - 1) + 1)
    const color = colorOf(index)
    for (let column = from; column < to; column++) cells[column] = { character: " ", color, text: false }
    if (to - from >= 3) {
      Screen.characters(Screen.fit(clip.label, to - from - 1)).forEach((character, offset) => {
        const cell = cells[from + 1 + offset]
        if (cell !== undefined) cells[from + 1 + offset] = { character, color: cell.color, text: true }
      })
    }
  })
  return cells.map(({ character, color, text }) =>
    color === undefined ? Tui.fg(h, palette.faint, "·") : Tui.on(h, text ? 0x0b_0c_0f : color, color, character),
  )
}

// A ruler: a tick at every few seconds, with the second written over it.
const ruler = (frames: number, fps: number, columns: number) => {
  const seconds = frames / fps
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]
  const step = steps.find((each) => (seconds / each) * 8 <= columns) ?? 600
  let marks = ""
  let ticks = ""
  for (let column = 0; column < columns; column++) {
    const here = (column / columns) * seconds
    const next = ((column + 1) / columns) * seconds
    const tick = Math.floor(next / step) > Math.floor(here / step) || column === 0
    ticks += tick ? "╷" : "─"
    if (marks.length <= column) {
      const at = column === 0 ? 0 : Math.ceil(here / step) * step
      marks += tick ? `${Number.isInteger(at) ? at : at.toFixed(1)}s` : " "
    }
  }
  return { marks: marks.slice(0, columns), ticks }
}

const timeline = <M>(h: Tui.H<M>, facts: Timeline, width: number) => {
  const name = 10
  const across = Math.max(16, width - name - 2)
  const row = (label: string, ...parts: ReadonlyArray<ReturnType<typeof Tui.dim<M>> | string>) =>
    Tui.line(h).children(Tui.dim(h, label.padEnd(name)), ...parts)
  const { marks, ticks } = ruler(facts.frames, facts.fps, across)
  return [
    header(
      h,
      width,
      "timeline",
      facts.file,
      `${facts.frames} frames · ${Screen.clock((facts.frames / facts.fps) * 1000)} · ${facts.fps} fps`,
    ),
    Tui.blank(h),
    row("", Tui.dim(h, marks)),
    row("", Tui.fg(h, palette.faint, ticks)),
    facts.shots.length === 0
      ? null
      : row(
          "shots",
          ...track(
            h,
            facts.shots,
            facts.frames,
            across,
            (index) => shotColors[index % shotColors.length] ?? palette.cyan,
          ),
        ),
    ...stack(facts.overlays, 2).map((layer) =>
      row("overlays", ...track(h, layer, facts.frames, across, () => palette.label)),
    ),
    ...facts.tracks.flatMap(({ role, clips }) =>
      stack(clips, 3).map((layer, index) =>
        row(
          index === 0 ? role : "",
          ...track(h, layer, facts.frames, across, () => roleColors.get(role) ?? palette.white),
        ),
      ),
    ),
    facts.silences.length === 0
      ? null
      : row("silences", ...track(h, facts.silences, facts.frames, across, () => palette.label)),
    ...(facts.nests.length === 0 ? [] : [Tui.blank(h), row("nests", Tui.value(h, facts.nests.join(" · ")))]),
    ...(facts.warnings.length === 0
      ? []
      : [
          Tui.blank(h),
          ...facts.warnings.flatMap((warning) => {
            const at = `frame ${warning.frame}`.padEnd(name - 2)
            return Tui.wrapped(h, width, [warn(h), " ", Tui.dim(h, at), " "], at.length + 3, warning.message, (row) =>
              Tui.fg(h, palette.amber, row),
            )
          }),
        ]),
  ]
}

// --- A frame's scene ---------------------------------------------------------------------------

const isNode = Schema.is(Scene.Node)
const isList = Schema.is(Schema.Array(Schema.Unknown))
// What a source of pixels draws with: its own nodes, drawn first to pixels under a name.
const isInput = Schema.is(
  Schema.Struct({
    name: Schema.String,
    width: Schema.Finite,
    height: Schema.Finite,
    children: Schema.Array(Schema.Unknown),
  }),
)

/** What a node holds: other nodes, and a source's inputs, each holding nodes of its own. */
type Held =
  | { readonly _tag: "Node"; readonly node: Scene.Node }
  | {
      readonly _tag: "Input"
      readonly name: string
      readonly width: number
      readonly height: number
      readonly held: ReadonlyArray<Held>
    }

// What a value holds: a child, or a list of children, of a mask's nodes or of a source's inputs.
const heldIn = (item: unknown): ReadonlyArray<Held> => {
  if (isNode(item)) return [{ _tag: "Node", node: item }]
  if (!isList(item)) return []
  return item.flatMap((each): ReadonlyArray<Held> => {
    if (isNode(each)) return [{ _tag: "Node", node: each }]
    if (isInput(each)) {
      const { name, width, height } = each
      return [{ _tag: "Input", name, width, height, held: each.children.flatMap(heldIn) }]
    }
    return []
  })
}

const hexColor = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

// A value of a node, short: a number to a tenth, a colour with a swatch, text quoted.
const shortly = <M>(h: Tui.H<M>, key: string, item: unknown) => {
  if (typeof item === "number") return [Tui.dim(h, `${key} `), Tui.value(h, String(Math.round(item * 10) / 10))]
  if (typeof item === "string" && hexColor.test(item)) {
    const full = item.length === 4 ? item.replaceAll(/[0-9a-f]/gi, "$&$&") : item
    return [Tui.dim(h, `${key} `), h.span.style({ fg: full }).children("■"), Tui.value(h, item)]
  }
  if (typeof item === "string") {
    return key === "text"
      ? [Tui.fg(h, palette.amber, JSON.stringify(Screen.fit(item, 40)))]
      : [Tui.dim(h, `${key} `), Tui.value(h, Screen.fit(item, 30))]
  }
  if (typeof item === "boolean") return [Tui.dim(h, `${key} `), Tui.value(h, String(item))]
  return [Tui.dim(h, `${key} `), Tui.fg(h, palette.faint, "…")]
}

/** A scene as a tree, each node with its own values, as `corte inspect` shows it. */
const tree = <M>(h: Tui.H<M>, root: Scene.Node) => {
  const lines: Array<ReturnType<typeof Tui.line<M>>> = []
  const walk = (held: Held, prefix: string, last: boolean, top: boolean) => {
    const branch = Tui.fg(h, palette.faint, prefix + (top ? "" : last ? "└─ " : "├─ "))
    const inner = top ? "" : prefix + (last ? "   " : "│  ")
    const under = held._tag === "Input" ? held.held : Object.values(held.node).flatMap((item: unknown) => heldIn(item))
    if (held._tag === "Input") {
      lines.push(
        Tui.line(h).children(
          branch,
          Tui.dim(h, "input "),
          Tui.value(h, held.name),
          Tui.dim(h, `  ${held.width}×${held.height}`),
        ),
      )
    } else {
      const own = Object.entries(held.node).flatMap(([key, item]: readonly [string, unknown]) =>
        key === "_tag" || heldIn(item).length > 0 ? [] : ["  ", ...shortly(h, key, item)],
      )
      lines.push(Tui.line(h).children(branch, Tui.strong(h, palette.cyan, held.node._tag), ...own))
    }
    under.forEach((each, index) => walk(each, inner, index === under.length - 1, false))
  }
  walk({ _tag: "Node", node: root }, "", true, true)
  return lines
}

const inspect = <M>(h: Tui.H<M>, facts: typeof Inspect.Type, width: number) => [
  header(
    h,
    width,
    "inspect",
    facts.file,
    `frame ${facts.frame} · ${Screen.timecode(facts.frame, facts.fps)} · ${facts.width}×${facts.height} · scene IR v${facts.version}`,
  ),
  Tui.blank(h),
  ...tree(h, facts.root),
  ...(facts.unfit.length === 0
    ? []
    : [
        Tui.blank(h),
        ...facts.unfit.flatMap((each) =>
          Tui.wrapped(h, width, [warn(h), " "], 2, each, (row) => Tui.fg(h, palette.amber, row)),
        ),
      ]),
]

// --- Motion ------------------------------------------------------------------------------------

/** How each view moved: its paths, a line each, and what happened on them, jumps marked. */
const motion = <M>(h: Tui.H<M>, facts: Motion, width: number, rows: number) => {
  const { startFrame, endFrame, every, sampled } = facts.frames
  const meta = `frames ${startFrame}–${endFrame - 1}${every > 1 ? ` · every ${every}` : ""} · ${sampled} looked at`
  const cuts = facts.cuts.map((cut) =>
    Tui.line(h).children(
      Tui.dim(h, `frame ${cut.frame}`.padEnd(11)),
      Tui.fg(
        h,
        palette.white,
        `cut${cut.from === undefined ? "" : ` ${cut.from}`}${cut.to === undefined ? "" : ` → ${cut.to}`}`,
      ),
    ),
  )
  return [
    header(h, width, "motion", facts.file, meta),
    ...(cuts.length === 0 ? [] : [Tui.blank(h), ...cuts]),
    ...facts.views.flatMap((view) => {
      const [title = "", ...rest] = Moving.describe(view)
      return [
        Tui.blank(h),
        Tui.line(h).children(Tui.strong(h, palette.white, title)),
        ...rest.flatMap((line) => {
          const jump = / jumps /.test(line)
          return Tui.wrapped(h, width, [jump ? warn(h) : " ", " "], 4, line.trim(), (row) =>
            jump ? Tui.fg(h, palette.amber, row) : Tui.dim(h, row),
          )
        }),
      ]
    }),
    ...(facts.picture === undefined
      ? []
      : [Tui.blank(h), framed(h, facts.picture, Math.min(width - 8, 120), Math.max(6, Math.floor(rows / 2)))]),
    ...(facts.written === undefined ? [] : [Tui.blank(h), ...wrote(h, facts.written, width)]),
    ...losses(h, facts.warnings, width),
  ]
}

// --- Snapshots ---------------------------------------------------------------------------------

/** Each approved frame a line under its mark, the first change side by side, and the sum. */
const snapshot = <M>(h: Tui.H<M>, facts: typeof Snapshot.Type, width: number, rows: number) => {
  const marks = { done, wrong, warn }
  const colors = { done: palette.white, wrong: palette.rec, warn: palette.amber }
  return [
    header(h, width, facts.command, facts.file),
    Tui.blank(h),
    ...facts.rows.flatMap((row) =>
      Tui.wrapped(h, width, [marks[row.mark](h), " "], 2, row.text, (text) => Tui.fg(h, colors[row.mark], text)),
    ),
    ...(facts.picture === undefined
      ? []
      : [Tui.blank(h), framed(h, facts.picture, Math.min(width - 8, 150), Math.max(6, Math.floor(rows / 2)))]),
    Tui.blank(h),
    Tui.line(h).children(Tui.strong(h, palette.white, facts.summary)),
    ...(facts.written === undefined ? [] : [...wrote(h, facts.written, width)]),
  ]
}

// --- The mix -----------------------------------------------------------------------------------

const decibels = (level: number) =>
  Number.isFinite(level) ? `${level >= 0 ? "+" : ""}${level.toFixed(1)}` : level > 0 ? "+∞" : "−∞"

const listen = <M>(h: Tui.H<M>, facts: Listen, width: number) => {
  const span = Math.max(16, Math.min(48, width - 40))
  const loudness = level(facts.loudness)
  const truePeak = level(facts.truePeak)
  const close = Math.abs(loudness - facts.platform) <= 4
  const voice = Math.max(8, Math.min(20, Math.floor(span / 2)))
  return [
    header(h, width, "listen", facts.file),
    Tui.blank(h),
    Tui.line(h).children(
      Tui.dim(h, "loudness  "),
      ...Tui.meter(h, loudness, -36, -6, facts.platform, span),
      "  ",
      Tui.strong(h, palette.white, `${decibels(loudness)} LUFS`),
      "  ",
      close ? done(h) : warn(h),
      " ",
      Tui.dim(h, `platforms play at ${facts.platform}`),
    ),
    Tui.line(h).children(
      Tui.dim(h, "true peak "),
      ...Tui.meter(h, truePeak, -24, 0, -1, span),
      "  ",
      Tui.strong(h, palette.white, `${decibels(truePeak)} dBTP`),
      "  ",
      truePeak > -1 ? warn(h) : done(h),
      " ",
      Tui.dim(h, "under −1 keeps AAC from clipping"),
    ),
    ...(facts.lines.length === 0
      ? []
      : [
          Tui.blank(h),
          Tui.line(h).children(Tui.dim(h, "voices, in dB over what plays under them")),
          ...facts.lines.flatMap((each) => {
            const margin = level(each.margin)
            const clear = margin >= facts.clear
            const mark =
              each.understood === undefined
                ? clear
                  ? done(h)
                  : warn(h)
                : each.understood >= 0.75 && clear
                  ? done(h)
                  : wrong(h)
            // What's said, and what was heard instead, wrap under the meter's end.
            const indent = 11 + 1 + voice + 1 + 5 + 3
            const lead = [
              Tui.dim(h, Screen.timecode(each.startFrame, facts.fps)),
              " ",
              ...Tui.meter(h, margin, 0, 24, facts.clear, voice),
              " ",
              Tui.value(h, decibels(margin).padStart(5)),
              " ",
              mark,
              " ",
            ]
            const said = `${each.who}${each.text.replaceAll("\n", " / ")}`
            const heard = each.heard === undefined ? undefined : `heard “${each.heard}”`
            const together =
              Screen.characters(heard === undefined ? said : `${said}  ${heard}`).length <= width - indent
            if (together) {
              return [
                Tui.line(h).children(
                  ...lead,
                  Tui.value(h, said),
                  heard === undefined ? null : Tui.fg(h, palette.rec, `  ${heard}`),
                ),
              ]
            }
            return [
              ...Tui.wrapped(h, width, lead, indent, said, (row) => Tui.value(h, row)),
              ...(heard === undefined
                ? []
                : Tui.wrapped(h, width, [" ".repeat(indent)], indent, heard, (row) => Tui.fg(h, palette.rec, row))),
            ]
          }),
        ]),
    ...(facts.warnings.length === 0
      ? []
      : [
          Tui.blank(h),
          ...facts.warnings.flatMap((warning) =>
            Tui.wrapped(
              h,
              width,
              [warn(h), " ", Tui.dim(h, `${(warning.frame / facts.fps).toFixed(1)}s`.padEnd(7))],
              9,
              warning.message,
              (row) => Tui.fg(h, palette.amber, row),
            ),
          ),
        ]),
    ...(facts.hint === undefined
      ? []
      : [Tui.blank(h), ...Tui.wrapped(h, width, [], 0, facts.hint, (row) => Tui.dim(h, row))]),
  ]
}

// --- Checks ------------------------------------------------------------------------------------

const check = <M>(h: Tui.H<M>, facts: Check, width: number) => {
  const all = facts.sections.flatMap(({ findings }) => findings)
  const errors = all.filter(({ severity }) => severity === "error").length
  const warnings = all.length - errors
  return [
    header(h, width, "check", facts.file, `${facts.frames} frames · ${facts.fps} fps`),
    Tui.blank(h),
    errors === 0
      ? Tui.line(h).children(
          done(h),
          " ",
          Tui.strong(h, palette.white, `${facts.frames} frames build`),
          Tui.dim(h, ", and draw only what the composition declares"),
        )
      : Tui.line(h).children(
          wrong(h),
          " ",
          Tui.strong(h, palette.rec, `${errors} ${errors === 1 ? "thing" : "things"} to fix`),
          Tui.dim(h, ` in ${facts.frames} frames`),
        ),
    warnings === 0 ? null : Tui.line(h).children(warn(h), " ", Tui.fg(h, palette.amber, `${warnings} to look at`)),
    ...facts.sections.flatMap((section) =>
      section.findings.length === 0
        ? []
        : [
            Tui.blank(h),
            Tui.line(h).children(Tui.strong(h, palette.white, section.title)),
            ...section.findings.flatMap((finding) =>
              Tui.wrapped(
                h,
                width,
                [
                  finding.severity === "error" ? wrong(h) : warn(h),
                  " ",
                  Tui.dim(h, Screen.timecode(finding.frame, facts.fps)),
                  "  ",
                ],
                15,
                finding.text,
                (row) => Tui.value(h, row),
              ),
            ),
          ],
    ),
  ]
}

// --- Captions, doctor, errors ------------------------------------------------------------------

const captions = <M>(h: Tui.H<M>, facts: typeof Captions.Type, width: number) => [
  header(h, width, "captions", facts.file, `${facts.cues.length} captions`),
  Tui.blank(h),
  ...facts.cues.flatMap((cue) =>
    Tui.wrapped(
      h,
      width,
      [Tui.dim(h, `${Screen.timecode(cue.startFrame, facts.fps)} → ${Screen.timecode(cue.endFrame, facts.fps)}`), "  "],
      27,
      cue.text.replaceAll("\n", " / "),
      (row) => Tui.value(h, row),
    ),
  ),
  ...(facts.note === undefined
    ? []
    : Tui.wrapped(h, width, [warn(h), " "], 2, facts.note, (row) => Tui.fg(h, palette.amber, row))),
  facts.cues.length === 0 && facts.note === undefined ? null : Tui.blank(h),
  ...wrote(h, facts.written, width),
]

const doctor = <M>(h: Tui.H<M>, facts: typeof Doctor.Type, width: number) => {
  const name = Math.max(...facts.checks.map(({ id }) => id.length)) + 2
  const ready = facts.checks.filter(({ ok }) => ok).length
  return [
    header(h, width, "doctor", facts.platform, `${ready} of ${facts.checks.length} ready`),
    Tui.blank(h),
    ...facts.checks.flatMap((item) => {
      // What it is and what it's for, on one row when they fit; how to get it, read whole.
      const lead = [
        item.ok ? done(h) : wrong(h),
        " ",
        Tui.strong(h, item.ok ? palette.white : palette.label, item.id.padEnd(name)),
      ]
      const indent = name + 2
      const room = width - indent
      const together = Screen.characters(`${item.detail} · ${item.for}`).length <= room
      return [
        ...(together
          ? [Tui.line(h).children(...lead, Tui.value(h, item.detail), Tui.dim(h, ` · ${item.for}`))]
          : [
              ...Tui.wrapped(h, width, lead, indent, item.detail, (row) => Tui.value(h, row)),
              ...Tui.wrapped(h, width, [" ".repeat(indent)], indent, `· ${item.for}`, (row) => Tui.dim(h, row)),
            ]),
        ...(item.next === undefined
          ? []
          : Tui.wrapped(h, width, [" ".repeat(indent), Tui.fg(h, palette.cyan, "→ ")], indent + 2, item.next, (row) =>
              Tui.fg(h, palette.cyan, row),
            )),
      ]
    }),
    Tui.blank(h),
    ...Tui.wrapped(h, width, [], 0, facts.summary, (row) => Tui.dim(h, row)),
  ]
}

const problem = <M>(h: Tui.H<M>, facts: typeof Problem.Type, width: number) => {
  const [first = "", ...rest] = facts.message.split("\n")
  // What went wrong and what to do next are read whole: they wrap between words, under an indent.
  const rows = (text: string, indent: number) => Screen.wrap(text, width - indent)
  const [head = "", ...tail] = rows(first, 10)
  const under = (text: string) => Tui.line(h).children(" ".repeat(10), Tui.strong(h, palette.white, text))
  const hint = (mark: string, color: Screen.Rgb, text: string) =>
    rows(text, 4).map((each, index) =>
      Tui.line(h).children(index === 0 ? `  ${mark} ` : "    ", Tui.fg(h, color, each)),
    )
  return [
    Tui.line(h).children(
      h.b.style({ fg: Screen.hex(0x0b_0c_0f), bg: Screen.hex(palette.rec) }).children(" ✗ error "),
      " ",
      Tui.strong(h, palette.white, head),
    ),
    ...tail.map(under),
    ...rest.flatMap((each) => rows(each, 2).map((row) => Tui.line(h).children("  ", Tui.dim(h, row)))),
    ...(facts.next === undefined ? [] : hint("→", palette.cyan, facts.next)),
    ...(facts.ask === undefined ? [] : hint("?", palette.amber, facts.ask)),
  ]
}

// --- What a render made ------------------------------------------------------------------------

const rendered = <M>(h: Tui.H<M>, facts: typeof Rendered.Type, width: number) => {
  const across = width - 2
  const filmMs = (facts.count / facts.fps) * 1000
  const strip = Tui.line(h).children(
    ...Footer.barcodeColors(facts.colors, facts.count, across).map((color) =>
      color >= 0 ? Tui.fg(h, color, "█") : Tui.fg(h, palette.ghost, "░"),
    ),
  )
  // Where the time went: preparing, then drawing and encoding, side by side in one bar.
  const span = Math.max(12, Math.min(48, width - 40))
  const preparing = Math.round((facts.prepareMs / Math.max(1, facts.milliseconds)) * span)
  const work = facts.sceneMs + facts.rasterMs
  const building = work > 0 ? Math.round((facts.sceneMs / work) * span) : 0
  return [
    ...wrote(h, facts.written, width),
    Tui.blank(h),
    Footer.shotNames(h, { shots: facts.shots, count: facts.count }, across),
    strip,
    strip,
    Tui.blank(h),
    Tui.line(h).children(
      Tui.dim(h, "film    "),
      Tui.value(h, Screen.clock(filmMs)),
      Tui.dim(
        h,
        ` · ${facts.count} frames · ${facts.width}×${facts.height} · ${Screen.formatFps(facts.fps)}${facts.shots.length > 1 ? ` · ${facts.shots.length} shots` : ""}`,
      ),
    ),
    Tui.line(h).children(
      Tui.dim(h, "took    "),
      Tui.value(h, Screen.clock(facts.milliseconds)),
      Tui.dim(
        h,
        ` · ${(filmMs / Math.max(1, facts.milliseconds)).toFixed(2)}× realtime · ${((facts.count / Math.max(1, facts.milliseconds)) * 1000).toFixed(1)} fps${facts.processes > 1 ? ` · ${facts.processes} processes` : ""}`,
      ),
    ),
    Tui.blank(h),
    Tui.line(h).children(
      Tui.dim(h, "time    "),
      Tui.fg(h, palette.amber, "█".repeat(preparing)),
      Tui.fg(h, palette.cyan, "█".repeat(Math.max(0, span - preparing))),
      " ",
      Tui.fg(h, palette.amber, "prepare"),
      " ",
      Tui.value(h, Screen.clock(facts.prepareMs)),
      Tui.dim(h, " · "),
      Tui.fg(h, palette.cyan, "draw"),
      " ",
      Tui.value(h, Screen.clock(facts.milliseconds - facts.prepareMs)),
    ),
    // What each frame cost, building its scene and rasterizing it, on one thread.
    work === 0
      ? null
      : Tui.line(h).children(
          Tui.dim(h, "a frame "),
          Tui.fg(h, palette.magenta, "█".repeat(building)),
          Tui.fg(h, palette.cyan, "█".repeat(Math.max(0, span - building))),
          " ",
          Tui.fg(h, palette.magenta, "scene"),
          " ",
          Tui.value(h, Screen.perFrame(facts.sceneMs, facts.count)),
          Tui.dim(h, " · "),
          Tui.fg(h, palette.cyan, "raster"),
          " ",
          Tui.value(h, Screen.perFrame(facts.rasterMs, facts.count)),
        ),
    facts.ffmpeg === undefined
      ? null
      : Tui.line(h).children(
          Tui.dim(h, "ffmpeg  "),
          Tui.value(h, Screen.clock(facts.ffmpeg.cpuSeconds * 1000)),
          Tui.dim(h, ` cpu · ${Screen.clock(facts.ffmpeg.wallSeconds * 1000)} wall`),
        ),
    facts.memory === undefined
      ? null
      : Tui.line(h).children(Tui.dim(h, "memory  "), Tui.value(h, Screen.mebibytes(facts.memory)), Tui.dim(h, " peak")),
  ]
}
