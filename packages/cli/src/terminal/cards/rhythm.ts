import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { framed, header, wrote } from "./parts.ts"
import type { Rhythm } from "../shown.ts"

const { palette } = Screen
const { warn } = Tui.marks

/** The summary, a digit a second for each measure, then the flags marked, the picture and what was written. */
export const rhythm = <M>(h: Tui.H<M>, facts: Rhythm, width: number, rows: number) => {
  const label = Math.max(...facts.strips.map((strip) => strip.label.length)) + 2
  return [
    header(h, width, "rhythm", facts.file),
    Tui.line(h).children(Tui.dim(h, Screen.fit(facts.facts, width))),
    Tui.blank(h),
    ...facts.summary.flatMap((line) => Tui.wrapped(h, width, ["  "], 2, line, (row) => Tui.fg(h, palette.white, row))),
    Tui.blank(h),
    ...facts.strips.map((strip) =>
      Tui.line(h).children(
        Tui.dim(h, strip.label.padEnd(label)),
        Tui.fg(h, palette.white, Screen.fit(strip.digits, Math.max(8, width - label))),
      ),
    ),
    ...(facts.flags.length === 0 ? [] : [Tui.blank(h)]),
    ...facts.flags.flatMap((flag) =>
      Tui.wrapped(h, width, [warn(h), " "], 2, flag, (row) => Tui.fg(h, palette.amber, row)),
    ),
    ...(facts.picture === undefined
      ? []
      : [Tui.blank(h), framed(h, facts.picture, Math.min(width - 8, 140), Math.max(6, Math.floor(rows / 2)))]),
    ...(facts.written === undefined ? [] : [Tui.blank(h), ...wrote(h, facts.written, width)]),
  ]
}
