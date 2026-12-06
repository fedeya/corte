import * as Schema from "effect/Schema"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { Span, Warning, header } from "./parts.ts"

const { palette } = Screen
const { warn } = Tui.marks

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

export const timeline = <M>(h: Tui.H<M>, facts: Timeline, width: number) => {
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
