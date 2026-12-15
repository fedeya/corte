import * as Footer from "../footer.ts"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { wrote } from "./parts.ts"
import type { Rendered } from "../shown.ts"

const { palette } = Screen

export const rendered = <M>(h: Tui.H<M>, facts: Rendered, width: number) => {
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
    ...(facts.audio ?? []).flatMap((line) => Tui.wrapped(h, width, [], 0, line, (row) => Tui.value(h, row))),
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
    partsRow(h, "parts   ", facts.parts, facts.count, across, " a frame"),
    partsRow(h, "prepare ", facts.prepareParts, 1, across, ""),
    ...shotRows(h, facts, across),
    ...slowestRows(h, facts, across),
    facts.cpu === undefined
      ? null
      : Tui.line(h).children(
          Tui.dim(h, "cpu     "),
          Tui.value(h, Screen.clock(facts.cpu.ms)),
          Tui.dim(
            h,
            ` · ${(facts.cpu.ms / Math.max(1, facts.milliseconds)).toFixed(1)} of ${facts.cpu.cores} cores busy`,
          ),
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
      : Tui.line(h).children(
          Tui.dim(h, "memory  "),
          Tui.value(h, Screen.mebibytes(facts.memory)),
          Tui.dim(h, facts.processes > 1 ? " peak, the processes' added" : " peak"),
        ),
    ...(facts.performanceLines ?? []).flatMap((line) => Tui.wrapped(h, width, [], 0, line, (row) => Tui.value(h, row))),
    ...findingRows(h, facts, width),
  ]
}

// How many shots a card lists; `--json` has them all.
const shownShots = 12

/** A frame's work as a person reads it: `4.2ms`, `320ms`, `1.20s`. */
const work = (milliseconds: number) => Screen.perFrame(milliseconds, 1)

/**
 * Each shot in the order it plays: how fast its frames came, and a bar of what one cost, building
 * its scene and rasterizing it, against the costliest shot's.
 */
const shotRows = <M>(h: Tui.H<M>, facts: Rendered, across: number) => {
  const shots = facts.spent.filter((shot) => shot.frames > 0)
  if (shots.length < 2) return []
  const each = (shot: (typeof shots)[number]) => (shot.sceneMs + shot.rasterMs) / shot.frames
  const most = Math.max(...shots.map(each), Number.EPSILON)
  const named = Math.min(
    Math.max(...shots.map((shot) => Screen.characters(shot.name).length)),
    Math.max(6, Math.min(24, Math.floor((across - 8) / 3))),
  )
  // ` 12.3 fps  320ms a frame  1.0 cores  4.1 Mb/s` after the bar, ` a frame`, the cores and the
  // bitrate where there's room.
  const said = across >= 72 ? " a frame" : ""
  const busy = across >= 100
  const weighed = across >= 116 && shots.some((shot) => shot.kbps !== undefined)
  const tail = 16 + said.length + (busy ? 12 : 0) + (weighed ? 12 : 0)
  const span = Math.min(32, across - 8 - named - 2 - tail)
  const rows = shots.slice(0, shownShots).map((shot, index) => {
    const fps = shot.waitMs > 0 ? (shot.frames / shot.waitMs) * 1000 : 0
    const length = span < 3 ? 0 : Math.max(1, Math.round((each(shot) / most) * span))
    const building = Math.round((shot.sceneMs / Math.max(Number.EPSILON, shot.sceneMs + shot.rasterMs)) * length)
    return Tui.line(h).children(
      Tui.dim(h, index === 0 ? "shots   " : " ".repeat(8)),
      Tui.value(h, Screen.fit(shot.name, named).padEnd(named)),
      "  ",
      ...(span < 3
        ? []
        : [
            Tui.fg(h, palette.magenta, "█".repeat(building)),
            Tui.fg(h, palette.cyan, "█".repeat(length - building)),
            " ".repeat(span - length),
          ]),
      Tui.value(h, fps.toFixed(fps < 10 ? 1 : 0).padStart(5)),
      Tui.dim(h, " fps "),
      Tui.value(h, work(each(shot)).padStart(6)),
      Tui.dim(h, said),
      ...(busy
        ? [Tui.value(h, (shot.waitMs > 0 ? shot.cpuMs / shot.waitMs : 0).toFixed(1).padStart(6)), Tui.dim(h, " cores")]
        : []),
      ...(weighed && shot.kbps !== undefined ? [Tui.value(h, Screen.bitrate(shot.kbps).padStart(12))] : []),
    )
  })
  const more = shots.length - shownShots
  return more > 0 ? [...rows, Tui.line(h).children(Tui.dim(h, `${" ".repeat(8)}and ${more} more in --json`))] : rows
}

/** The few frames that took the most work: where they are, and what each part of it took. */
const slowestRows = <M>(h: Tui.H<M>, facts: Rendered, across: number) => {
  const slowest = facts.slowest.slice(0, 3)
  const digits = Math.max(...slowest.map((frame) => String(frame.frame).length), 1)
  return slowest.map((frame, index) => {
    const parts = `${work(frame.sceneMs)} scene + ${work(frame.rasterMs)} raster`
    const room = across - 8 - digits - 2 - parts.length - 2
    const lead = [
      Tui.dim(h, index === 0 ? "slowest " : " ".repeat(8)),
      Tui.value(h, String(frame.frame).padStart(digits)),
      "  ",
    ]
    // Too narrow for both parts: the whole of its work.
    if (room < 0) return Tui.line(h).children(...lead, Tui.value(h, work(frame.sceneMs + frame.rasterMs)))
    return Tui.line(h).children(
      ...lead,
      frame.shot === undefined || room < 4 ? null : Tui.dim(h, `${Screen.fit(frame.shot, room)}  `),
      Tui.fg(h, palette.magenta, work(frame.sceneMs)),
      Tui.dim(h, " scene + "),
      Tui.fg(h, palette.cyan, work(frame.rasterMs)),
      Tui.dim(h, " raster"),
    )
  })
}

/**
 * The parts the work was made of, the longest first, as many as fit: `source Pampa 150ms · raster
 * 110ms`, each a frame's share when `count` is the frames.
 */
const partsRow = <M>(
  h: Tui.H<M>,
  label: string,
  parts: Rendered["parts"],
  count: number,
  across: number,
  each: string,
) => {
  const said = parts
    .filter((part) => part.ms / count >= 0.1)
    .map((part) => `${part.kind}${part.name === undefined ? "" : ` ${part.name}`} ${Screen.perFrame(part.ms, count)}`)
  const shown: Array<string> = []
  let used = label.length + each.length
  for (const part of said) {
    const length = Screen.characters(part).length + (shown.length === 0 ? 0 : 3)
    if (used + length > across) break
    shown.push(part)
    used += length
  }
  if (shown.length === 0) return null
  return Tui.line(h).children(Tui.dim(h, label), Tui.value(h, shown.join(" · ")), Tui.dim(h, each))
}

/** What the measures show, read whole, each with the command to run next under it. */
const findingRows = <M>(h: Tui.H<M>, facts: Rendered, width: number) =>
  facts.findings.length === 0
    ? []
    : [
        Tui.blank(h),
        ...facts.findings.flatMap((finding) => [
          ...Tui.wrapped(h, width, [Tui.marks.warn(h), " "], 2, finding.message, (row) => Tui.value(h, row)),
          ...(finding.next === undefined
            ? []
            : Tui.wrapped(h, width, ["  ", Tui.fg(h, palette.cyan, "→"), " "], 4, finding.next, (row) =>
                Tui.fg(h, palette.cyan, row),
              )),
        ]),
      ]
