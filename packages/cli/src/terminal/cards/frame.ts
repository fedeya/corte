import * as CliMeasure from "../../measure.ts"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { framed, header, wrote } from "./parts.ts"
import type { Frame, Strip } from "../shown.ts"

const { palette } = Screen
const { warn } = Tui.marks

/** What a written picture couldn't keep, each under a warning mark. */
export const losses = <M>(h: Tui.H<M>, warnings: ReadonlyArray<string>, width: number) =>
  warnings.length === 0
    ? []
    : [
        Tui.blank(h),
        ...warnings.flatMap((warning) =>
          Tui.wrapped(h, width, [warn(h), " "], 2, warning, (row) => Tui.fg(h, palette.amber, row)),
        ),
      ]

export const frame = <M>(h: Tui.H<M>, facts: Frame, width: number, rows: number) => {
  const timecode = Screen.timecode(facts.frame, facts.fps)
  const meta = `${facts.width}×${facts.height} · frame ${facts.frame} · ${timecode}${facts.shot === undefined ? "" : ` · ${facts.shot}`}`
  return [
    header(h, width, "frame", facts.file, meta),
    Tui.blank(h),
    facts.picture === undefined ? null : framed(h, facts.picture, Math.min(width - 8, 120), Math.max(6, rows - 9)),
    facts.picture === undefined ? null : Tui.blank(h),
    ...wrote(h, facts.written, width),
    ...facts.animations.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "clip    ")], 8, line, (row) => Tui.value(h, row)),
    ),
    ...facts.passes.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "pass    ")], 8, line, (row) => Tui.value(h, row)),
    ),
    ...facts.optics.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "optics  ")], 8, line, (row) => Tui.value(h, row)),
    ),
    ...facts.layers.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "layers  ")], 8, line, (row) => Tui.value(h, row)),
    ),
    ...facts.shaders.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "shader  ")], 8, line, (row) => Tui.value(h, row)),
    ),
    ...facts.morphs.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "morphs  ")], 8, line, (row) => Tui.value(h, row)),
    ),
    ...facts.anchors.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "anchor   ")], 8, line, (row) => Tui.value(h, row)),
    ),
    ...facts.details.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "detail  ")], 8, line, (row) => Tui.value(h, row)),
    ),
    ...facts.studio.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "studio  ")], 8, line, (row) => Tui.value(h, row)),
    ),
    ...facts.fog.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "fog     ")], 8, line, (row) => Tui.value(h, row)),
    ),
    ...measured(h, facts.measure, width),
    ...losses(h, facts.warnings, width),
  ]
}

/** What building and drawing the frame took, warm, and what drawing it was made of, as many as fit. */
const measured = <M>(h: Tui.H<M>, measure: Frame["measure"], width: number) => {
  if (measure === undefined) return []
  const parts = measure.parts
    .filter((part) => part.ms >= 0.1)
    .map((part) => `${part.kind}${part.name === undefined ? "" : ` ${part.name}`} ${Screen.perFrame(part.ms, 1)}`)
  const gpu = measure.gpu === undefined ? [] : CliMeasure.gpuLines(measure.gpu)
  return [
    Tui.blank(h),
    Tui.line(h).children(
      Tui.dim(h, "took    "),
      Tui.fg(h, palette.magenta, "scene"),
      " ",
      Tui.value(h, Screen.perFrame(measure.sceneMs, 1)),
      Tui.dim(h, " · "),
      Tui.fg(h, palette.cyan, "raster"),
      " ",
      Tui.value(h, Screen.perFrame(measure.rasterMs, 1)),
      Tui.dim(h, ` · warm, the middle of ${measure.runs}`),
    ),
    ...(parts.length === 0
      ? []
      : Tui.wrapped(h, width, [Tui.dim(h, "parts   ")], 8, parts.join(" · "), (row) => Tui.value(h, row))),
    ...gpu.flatMap((line) =>
      Tui.wrapped(h, width, [Tui.dim(h, "gpu     ")], 8, line.replace("Its 3D on the GPU", "3D"), (row) =>
        Tui.value(h, row),
      ),
    ),
  ]
}

export const strip = <M>(h: Tui.H<M>, facts: typeof Strip.Type, width: number, rows: number) => [
  header(h, width, "strip", facts.file),
  Tui.blank(h),
  facts.picture === undefined ? null : framed(h, facts.picture, Math.min(width - 8, 160), Math.max(6, rows - 8)),
  facts.picture === undefined ? null : Tui.blank(h),
  ...wrote(h, facts.written, width),
  ...losses(h, facts.warnings, width),
]
