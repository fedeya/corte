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
    ...losses(h, facts.warnings, width),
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
