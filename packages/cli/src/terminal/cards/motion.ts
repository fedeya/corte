import * as Schema from "effect/Schema"
import * as Moving from "../../reading/motion.ts"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { Png, Written, framed, header, wrote } from "./parts.ts"
import { losses } from "./frame.ts"

const { palette } = Screen
const { warn } = Tui.marks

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

/** How each view moved: its paths, a line each, and what happened on them, jumps marked. */
export const motion = <M>(h: Tui.H<M>, facts: Motion, width: number, rows: number) => {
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
