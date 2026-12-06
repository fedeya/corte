import * as Schema from "effect/Schema"
import * as Footer from "../footer.ts"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { Written, wrote } from "./parts.ts"

const { palette } = Screen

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

export const rendered = <M>(h: Tui.H<M>, facts: typeof Rendered.Type, width: number) => {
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
