import * as Schema from "effect/Schema"
import * as Scene from "@corte/core/Scene"
import * as Screen from "./screen.ts"
import * as Terminal from "./terminal.ts"

// How each command answers a person at a terminal: the same facts as its lines for a program, laid
// out to be seen, a frame as a picture, a timeline as an editor's tracks, a mix as meters. Pure:
// lines of text with ANSI colour, `columns` wide at most.

const { palette, fg, bold } = Screen
type Ink = Screen.Ink

const total = (columns: number) => Math.max(24, Math.min(columns - 1, 150))
const dim = (ink: Ink, text: string) => fg(ink, palette.label, text)
const value = (ink: Ink, text: string) => fg(ink, palette.white, text)
const faint = (ink: Ink, text: string) => fg(ink, palette.faint, text)
const done = (ink: Ink) => fg(ink, palette.green, "✓")
const wrong = (ink: Ink) => fg(ink, palette.rec, "✗")
const warn = (ink: Ink) => fg(ink, palette.amber, "▲")
const finish = (lines: ReadonlyArray<string>, columns: number) => lines.map((line) => Screen.clip(line, columns - 1))

/** corte's badge, the command and what it works on, and on the right what it is. */
export const header = (ink: Ink, columns: number, command: string, subject: string, meta = "") => {
  const width = total(columns)
  const left = `${Screen.badge(ink)} ${dim(ink, command)} ${value(ink, Screen.fit(subject, Math.max(8, width - 30)))}`
  const gap = width - Screen.width(left) - Screen.width(meta) - 2
  return gap >= 2 ? ` ${left}${" ".repeat(gap)}${dim(ink, meta)}` : ` ${left}`
}

/** What a command wrote: a file, as a link, and how big it is. */
export const wrote = (ink: Ink, written: { readonly shown: string; readonly url: string; readonly size?: number }) =>
  ` ${done(ink)} ${bold(ink, value(ink, "wrote"))} ${Screen.link(ink, written.url, bold(ink, Screen.glow(ink, written.shown)))}${written.size === undefined ? "" : dim(ink, `  ${Screen.bytes(written.size)}`)}`

// --- Pictures ----------------------------------------------------------------------------------

/**
 * A picture and the cells it's shown in: drawn in half blocks of text, or a PNG the terminal draws
 * itself, at its own resolution, by kitty's protocol or iTerm2's.
 */
export type Shown =
  | { readonly _tag: "Blocks"; readonly picture: Screen.Picture; readonly columns: number; readonly rows: number }
  | {
      readonly _tag: "Image"
      readonly protocol: "kitty" | "iterm"
      readonly png: Uint8Array
      readonly columns: number
      readonly rows: number
    }

// A PNG as the terminal's protocol draws it, at the start of the lines that make room for it:
// kitty's leaves the cursor where it was, so every row it covers follows; iTerm2's ends on the
// picture's last row, so the line after it is below.
const image = (shown: Extract<Shown, { readonly _tag: "Image" }>) =>
  shown.protocol === "kitty"
    ? [
        `   ${Terminal.kitty(shown.png, shown.columns, shown.rows)}`,
        ...Array.from({ length: shown.rows - 1 }, () => ""),
      ]
    : [`   ${Terminal.iterm(shown.png, shown.columns, shown.rows)}`]

/** The cells a picture of `width × height` fills, at most `columns × rows`, keeping its shape. */
export const fitting = (width: number, height: number, columns: number, rows: number) => {
  const aspect = height / Math.max(1, width)
  let across = Math.max(8, columns)
  let down = Math.max(2, Math.round((across * aspect) / 2))
  if (down > rows) {
    down = Math.max(2, rows)
    across = Math.max(8, Math.round((down * 2) / aspect))
  }
  return { columns: across, rows: down }
}

/** A picture in a viewfinder's corner marks, with text laid over it. */
export const framed = (ink: Ink, shown: Shown, overlays: ReadonlyArray<Screen.Overlay> = []) => {
  const mark = (text: string) => fg(ink, palette.label, text)
  return [
    ` ${mark("┌─")}${" ".repeat(shown.columns)}${mark("─┐")}`,
    ...(shown._tag === "Image"
      ? image(shown)
      : Screen.viewport(ink, shown.picture, shown.columns, shown.rows, overlays).map((line) => `   ${line}`)),
    ` ${mark("└─")}${" ".repeat(shown.columns)}${mark("─┘")}`,
  ]
}

/** `corte frame`: the frame itself, its timecode and shot over it, and the file. */
export const frame = (
  ink: Ink,
  columns: number,
  facts: {
    readonly file: string
    readonly shown: Shown | undefined
    readonly frame: number
    readonly fps: number
    readonly width: number
    readonly height: number
    readonly shot: string | undefined
    readonly written: { readonly shown: string; readonly url: string; readonly size?: number }
  },
) => {
  const timecode = Screen.timecode(facts.frame, facts.fps)
  const meta = `${facts.width}×${facts.height} · frame ${facts.frame} · ${timecode}${facts.shot === undefined ? "" : ` · ${facts.shot}`}`
  const overlays: Array<Screen.Overlay> = [{ row: 0, column: -2, text: timecode, color: palette.white }]
  if (facts.shot !== undefined && facts.shown !== undefined && facts.shown.rows > 2) {
    overlays.push({ row: facts.shown.rows - 1, column: 2, text: facts.shot, color: palette.amber })
  }
  return finish(
    [
      header(ink, columns, "frame", facts.file, meta),
      "",
      ...(facts.shown === undefined ? [] : [...framed(ink, facts.shown, overlays), ""]),
      wrote(ink, facts.written),
      "",
    ],
    columns,
  )
}

/** `corte strip`: the contact sheet itself, and the file. */
export const strip = (
  ink: Ink,
  columns: number,
  facts: {
    readonly file: string
    readonly shown: Shown | undefined
    readonly written: { readonly shown: string; readonly url: string; readonly size?: number }
  },
) =>
  finish(
    [
      header(ink, columns, "strip", facts.file),
      "",
      ...(facts.shown === undefined ? [] : [...framed(ink, facts.shown), ""]),
      wrote(ink, facts.written),
      "",
    ],
    columns,
  )

// --- The timeline ------------------------------------------------------------------------------

/** Something that spans frames: a shot, an overlay, a sound or a line. */
export interface Span {
  readonly startFrame: number
  readonly endFrame: number
  readonly label: string
}

/** What `corte timeline` lays out. */
export interface Timeline {
  readonly file: string
  readonly frames: number
  readonly fps: number
  readonly shots: ReadonlyArray<Span & { readonly transition?: { readonly from: number; readonly to: number } }>
  readonly overlays: ReadonlyArray<Span>
  /** Sounds and lines, by the role they're mixed in. */
  readonly tracks: ReadonlyArray<{ readonly role: string; readonly clips: ReadonlyArray<Span> }>
  readonly nests: ReadonlyArray<string>
  readonly warnings: ReadonlyArray<{ readonly frame: number; readonly message: string }>
}

// Each shot its own colour, around the palette.
const shotColors: ReadonlyArray<Screen.Rgb> = [0x5b_8c_ff, 0xff_7a_59, 0x3e_c9_a7, 0xc7_7d_ff, 0xff_c8_57, 0x4f_d1_ff]
const roleColors = new Map<string, Screen.Rgb>([
  ["music", palette.magenta],
  ["effects", palette.cyan],
  ["dialogue", palette.amber],
  ["ambience", palette.green],
])

// Clips on rows, as few as don't overlap: an editor's track with its layers.
const stack = (clips: ReadonlyArray<Span>, rows: number) => {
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
const track = (
  ink: Ink,
  clips: ReadonlyArray<Span>,
  frames: number,
  columns: number,
  colorOf: (clip: Span, index: number) => Screen.Rgb,
) => {
  const cells: Array<{ character: string; color: Screen.Rgb | undefined; text: boolean }> = Array.from(
    { length: columns },
    () => ({ character: "·", color: undefined, text: false }),
  )
  const at = (frame: number) => Math.min(columns - 1, Math.max(0, Math.floor((frame / Math.max(1, frames)) * columns)))
  clips.forEach((clip, index) => {
    const from = at(clip.startFrame)
    const to = Math.max(from + 1, at(clip.endFrame - 1) + 1)
    const color = colorOf(clip, index)
    for (let column = from; column < to; column++) cells[column] = { character: " ", color, text: false }
    const label = Screen.characters(Screen.fit(clip.label, to - from - 1))
    if (to - from >= 3) {
      label.forEach((character, offset) => {
        const cell = cells[from + 1 + offset]
        if (cell !== undefined) cells[from + 1 + offset] = { character, color: cell.color, text: true }
      })
    }
  })
  return cells
    .map(({ character, color, text }) =>
      color === undefined
        ? faint(ink, ink.color ? "·" : character)
        : ink.color
          ? Screen.fgBg(ink, text ? 0x0b_0c_0f : color, color, character)
          : text
            ? character
            : "█",
    )
    .join("")
}

// A ruler: a tick at every few seconds, with the second written over it.
const ruler = (ink: Ink, frames: number, fps: number, columns: number) => {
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
      marks += tick ? `${Number.isInteger(at) ? at : at.toFixed(1)}s`.padEnd(1) : " "
    }
  }
  return [dim(ink, marks.slice(0, columns)), faint(ink, ticks)]
}

/** `corte timeline`: a ruler, the shots, the overlays, and a track for each role, as an editor shows them. */
export const timeline = (ink: Ink, columns: number, facts: Timeline) => {
  const width = total(columns)
  const name = 10
  const across = Math.max(16, width - name - 2)
  const seconds = facts.frames / facts.fps
  const row = (label: string, content: string) => ` ${dim(ink, label.padEnd(name))}${content}`
  const lines = [
    header(
      ink,
      columns,
      "timeline",
      facts.file,
      `${facts.frames} frames · ${Screen.clock(seconds * 1000)} · ${facts.fps} fps`,
    ),
    "",
  ]
  const [marks = "", ticks = ""] = ruler(ink, facts.frames, facts.fps, across)
  lines.push(row("", marks), row("", ticks))
  if (facts.shots.length > 0) {
    lines.push(
      row(
        "shots",
        track(
          ink,
          facts.shots,
          facts.frames,
          across,
          (_, index) => shotColors[index % shotColors.length] ?? palette.cyan,
        ),
      ),
    )
  }
  for (const layer of stack(facts.overlays, 2)) {
    lines.push(
      row(
        "overlays",
        track(ink, layer, facts.frames, across, () => palette.label),
      ),
    )
  }
  for (const { role, clips } of facts.tracks) {
    stack(clips, 3).forEach((layer, index) => {
      lines.push(
        row(
          index === 0 ? role : "",
          track(ink, layer, facts.frames, across, () => roleColors.get(role) ?? palette.white),
        ),
      )
    })
  }
  if (facts.nests.length > 0) lines.push("", row("nests", value(ink, facts.nests.join(" · "))))
  if (facts.warnings.length > 0) {
    lines.push("")
    for (const warning of facts.warnings) {
      lines.push(
        ` ${warn(ink)} ${dim(ink, `frame ${warning.frame}`.padEnd(name - 2))} ${fg(ink, palette.amber, warning.message)}`,
      )
    }
  }
  lines.push("")
  return finish(lines, columns)
}

// --- A frame's scene ---------------------------------------------------------------------------

// A node of a scene: what the tree draws a line for.
const isNode = Schema.is(Scene.Node)

const hexColor = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const swatch = (ink: Ink, color: string) => {
  const full = color.length === 4 ? color.replaceAll(/[0-9a-f]/gi, "$&$&") : color
  return ink.color ? fg(ink, Number.parseInt(full.slice(1), 16), "■") : ""
}

// A value of a node, short: a number to a tenth, a colour with a swatch, text quoted.
const shortly = (ink: Ink, key: string, item: unknown) => {
  if (typeof item === "number") return `${dim(ink, key)} ${value(ink, String(Math.round(item * 10) / 10))}`
  if (typeof item === "string" && hexColor.test(item)) {
    return `${dim(ink, key)} ${swatch(ink, item)}${value(ink, item)}`
  }
  if (typeof item === "string") {
    return key === "text"
      ? fg(ink, palette.amber, JSON.stringify(Screen.fit(item, 40)))
      : `${dim(ink, key)} ${value(ink, Screen.fit(item, 30))}`
  }
  if (typeof item === "boolean") return `${dim(ink, key)} ${value(ink, String(item))}`
  return `${dim(ink, key)} ${faint(ink, "…")}`
}

// The nodes a value is, or holds: a child, or a list of children or of a mask's nodes.
const isList = Schema.is(Schema.Array(Schema.Unknown))
const nodesIn = (item: unknown): ReadonlyArray<Scene.Node> =>
  isNode(item) ? [item] : isList(item) ? item.filter(isNode) : []

/** A scene as a tree, each node with its own values, as `corte inspect` shows it. */
export const tree = (ink: Ink, root: Scene.Node, columns: number) => {
  const lines: Array<string> = []
  const walk = (node: Scene.Node, prefix: string, last: boolean, top: boolean) => {
    const branch = top ? "" : last ? "└─ " : "├─ "
    const own = Object.entries(node).flatMap(([key, item]: readonly [string, unknown]) =>
      key === "_tag" || nodesIn(item).length > 0 ? [] : [shortly(ink, key, item)],
    )
    lines.push(` ${faint(ink, prefix + branch)}${bold(ink, fg(ink, palette.cyan, node._tag))} ${own.join("  ")}`)
    const held = Object.values(node).flatMap((item: unknown) => nodesIn(item))
    const inner = top ? "" : prefix + (last ? "   " : "│  ")
    held.forEach((child, index) => walk(child, inner, index === held.length - 1, false))
  }
  walk(root, "", true, true)
  return finish(lines, columns)
}

/** `corte inspect`: where the frame is, its scene as a tree, and what doesn't fit. */
export const inspect = (
  ink: Ink,
  columns: number,
  facts: {
    readonly file: string
    readonly frame: number
    readonly fps: number
    readonly width: number
    readonly height: number
    readonly version: number
    readonly root: Scene.Node
    readonly unfit: ReadonlyArray<string>
  },
) =>
  finish(
    [
      header(
        ink,
        columns,
        "inspect",
        facts.file,
        `frame ${facts.frame} · ${Screen.timecode(facts.frame, facts.fps)} · ${facts.width}×${facts.height} · scene IR v${facts.version}`,
      ),
      "",
      ...tree(ink, facts.root, columns),
      ...(facts.unfit.length === 0
        ? []
        : ["", ...facts.unfit.map((line) => ` ${warn(ink)} ${fg(ink, palette.amber, line)}`)]),
      "",
    ],
    columns,
  )

// --- The mix -----------------------------------------------------------------------------------

/** A meter from `low` to `high`, filled to `level`, with a mark at `target`. */
const meter = (ink: Ink, level: number, low: number, high: number, target: number, columns: number) => {
  const at = (value: number) =>
    Math.round(((Math.min(high, Math.max(low, value)) - low) / (high - low)) * (columns - 1))
  const filled = Number.isFinite(level) ? at(level) : -1
  const mark = at(target)
  let line = ""
  for (let column = 0; column < columns; column++) {
    const color = Screen.gradient(column / Math.max(1, columns - 1))
    if (column === mark) line += fg(ink, palette.white, "┃")
    else if (column <= filled) line += fg(ink, color, "█")
    else line += fg(ink, palette.ghost, ink.color ? "━" : "·")
  }
  return line
}

/** What `corte listen` heard. */
export interface Listened {
  readonly file: string
  readonly loudness: number
  readonly truePeak: number
  readonly platform: number
  /** How far a voice must stand over what's under it to be made out, in dB. */
  readonly clear: number
  readonly lines: ReadonlyArray<{
    readonly startFrame: number
    readonly margin: number
    readonly who: string
    readonly text: string
    readonly understood: number | undefined
    readonly heard: string | undefined
  }>
  readonly warnings: ReadonlyArray<{ readonly frame: number; readonly message: string }>
  readonly fps: number
  readonly hint: string | undefined
}

const decibels = (value: number) => (Number.isFinite(value) ? `${value >= 0 ? "+" : ""}${value.toFixed(1)}` : "−∞")

/** `corte listen`: the mix's loudness on a meter, each voice's margin over the music, what was heard. */
export const listen = (ink: Ink, columns: number, facts: Listened) => {
  const width = total(columns)
  const span = Math.max(16, Math.min(48, width - 40))
  const close = Math.abs(facts.loudness - facts.platform) <= 4
  const lines = [
    header(ink, columns, "listen", facts.file),
    "",
    ` ${dim(ink, "loudness  ")}${meter(ink, facts.loudness, -36, -6, facts.platform, span)}  ${bold(ink, value(ink, `${decibels(facts.loudness)} LUFS`))}  ${close ? done(ink) : warn(ink)} ${dim(ink, `platforms play at ${facts.platform}`)}`,
    ` ${dim(ink, "true peak ")}${meter(ink, facts.truePeak, -24, 0, -1, span)}  ${bold(ink, value(ink, `${decibels(facts.truePeak)} dBTP`))}  ${facts.truePeak > -1 ? warn(ink) : done(ink)} ${dim(ink, "under −1 keeps AAC from clipping")}`,
  ]
  if (facts.lines.length > 0) {
    lines.push("", ` ${dim(ink, "voices, in dB over what plays under them")}`)
    const voice = Math.max(8, Math.min(20, Math.floor(span / 2)))
    for (const line of facts.lines) {
      const clear = line.margin >= facts.clear
      const mark =
        line.understood === undefined
          ? clear
            ? done(ink)
            : warn(ink)
          : line.understood >= 0.75 && clear
            ? done(ink)
            : wrong(ink)
      const said = `${line.who}${line.text.replaceAll("\n", " / ")}`
      lines.push(
        ` ${dim(ink, Screen.timecode(line.startFrame, facts.fps))} ${meter(ink, line.margin, 0, 24, facts.clear, voice)} ${value(ink, decibels(line.margin).padStart(5))} ${mark} ${value(ink, said)}${line.heard === undefined ? "" : fg(ink, palette.rec, `  heard “${line.heard}”`)}`,
      )
    }
  }
  if (facts.warnings.length > 0) {
    lines.push("")
    for (const warning of facts.warnings) {
      lines.push(
        ` ${warn(ink)} ${dim(ink, `${(warning.frame / facts.fps).toFixed(1)}s`.padEnd(7))}${fg(ink, palette.amber, warning.message)}`,
      )
    }
  }
  if (facts.hint !== undefined) lines.push("", ` ${dim(ink, facts.hint)}`)
  lines.push("")
  return finish(lines, columns)
}

// --- Checks ------------------------------------------------------------------------------------

/** What `corte check` found, by kind. */
export interface Checked {
  readonly file: string
  readonly frames: number
  readonly fps: number
  readonly sections: ReadonlyArray<{
    readonly title: string
    readonly findings: ReadonlyArray<{
      readonly frame: number
      readonly severity: "error" | "warning"
      readonly text: string
    }>
  }>
}

/** `corte check`: a verdict, then each thing to fix at the frame it's on. */
export const check = (ink: Ink, columns: number, facts: Checked) => {
  const errors = facts.sections.flatMap(({ findings }) => findings.filter(({ severity }) => severity === "error"))
  const warnings = facts.sections.flatMap(({ findings }) => findings.filter(({ severity }) => severity === "warning"))
  const verdict =
    errors.length === 0
      ? ` ${done(ink)} ${bold(ink, value(ink, `${facts.frames} frames build`))}${dim(ink, ", and draw only what the composition declares")}`
      : ` ${wrong(ink)} ${bold(ink, fg(ink, palette.rec, `${errors.length} ${errors.length === 1 ? "thing" : "things"} to fix`))}${dim(ink, ` in ${facts.frames} frames`)}`
  const lines = [
    header(ink, columns, "check", facts.file, `${facts.frames} frames · ${facts.fps} fps`),
    "",
    verdict,
    ...(warnings.length === 0 ? [] : [` ${warn(ink)} ${fg(ink, palette.amber, `${warnings.length} to look at`)}`]),
  ]
  for (const section of facts.sections) {
    if (section.findings.length === 0) continue
    lines.push("", ` ${bold(ink, value(ink, section.title))}`)
    for (const finding of section.findings) {
      lines.push(
        ` ${finding.severity === "error" ? wrong(ink) : warn(ink)} ${dim(ink, Screen.timecode(finding.frame, facts.fps))}  ${value(ink, finding.text)}`,
      )
    }
  }
  lines.push("")
  return finish(lines, columns)
}

// --- Captions, doctor --------------------------------------------------------------------------

/** `corte captions`: the file, and each caption at its time. */
export const captions = (
  ink: Ink,
  columns: number,
  facts: {
    readonly file: string
    readonly fps: number
    readonly cues: ReadonlyArray<{ readonly startFrame: number; readonly endFrame: number; readonly text: string }>
    readonly written: { readonly shown: string; readonly url: string; readonly size?: number }
    readonly note: string | undefined
  },
) =>
  finish(
    [
      header(ink, columns, "captions", facts.file, `${facts.cues.length} captions`),
      "",
      ...facts.cues.map(
        (cue) =>
          ` ${dim(ink, `${Screen.timecode(cue.startFrame, facts.fps)} → ${Screen.timecode(cue.endFrame, facts.fps)}`)}  ${value(ink, cue.text.replaceAll("\n", " / "))}`,
      ),
      ...(facts.note === undefined ? [] : [` ${warn(ink)} ${fg(ink, palette.amber, facts.note)}`]),
      ...(facts.cues.length === 0 && facts.note === undefined ? [] : [""]),
      wrote(ink, facts.written),
      "",
    ],
    columns,
  )

/** `corte doctor`: what this machine can do, each thing ready or how to get it. */
export const doctor = (
  ink: Ink,
  columns: number,
  facts: {
    readonly platform: string
    readonly checks: ReadonlyArray<{
      readonly id: string
      readonly ok: boolean
      readonly detail: string
      readonly for: string
      readonly next?: string | undefined
    }>
    readonly summary: string
  },
) => {
  const name = Math.max(...facts.checks.map(({ id }) => id.length)) + 2
  const ready = facts.checks.filter(({ ok }) => ok).length
  return finish(
    [
      header(ink, columns, "doctor", facts.platform, `${ready} of ${facts.checks.length} ready`),
      "",
      ...facts.checks.flatMap((item) => [
        ` ${item.ok ? done(ink) : wrong(ink)} ${bold(ink, fg(ink, item.ok ? palette.white : palette.label, item.id.padEnd(name)))}${value(ink, item.detail)}${dim(ink, ` · ${item.for}`)}`,
        ...(item.next === undefined ? [] : [`   ${" ".repeat(name)}${fg(ink, palette.cyan, `→ ${item.next}`)}`]),
      ]),
      "",
      ` ${dim(ink, facts.summary)}`,
      "",
    ],
    columns,
  )
}

// --- Errors ------------------------------------------------------------------------------------

/** What went wrong, for a person: the message, and what to run or ask next. */
export const problem = (
  ink: Ink,
  columns: number,
  facts: { readonly message: string; readonly next?: string | undefined; readonly ask?: string | undefined },
) => {
  const [first = "", ...rest] = facts.message.split("\n")
  return finish(
    [
      "",
      ` ${Screen.fgBg(ink, 0x0b_0c_0f, palette.rec, " ✗ error ")} ${bold(ink, value(ink, first))}`,
      ...rest.map((line) => `   ${dim(ink, line)}`),
      ...(facts.next === undefined ? [] : [`   ${fg(ink, palette.cyan, `→ ${facts.next}`)}`]),
      ...(facts.ask === undefined ? [] : [`   ${fg(ink, palette.amber, `? ${facts.ask}`)}`]),
      "",
    ],
    columns,
  )
}
