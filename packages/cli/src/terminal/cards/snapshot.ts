import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { framed, header, wrote } from "./parts.ts"
import type { Snapshot } from "../shown.ts"

const { palette } = Screen
const { done, wrong, warn } = Tui.marks

/** Each approved frame a line under its mark, the first change side by side, and the sum. */
export const snapshot = <M>(h: Tui.H<M>, facts: typeof Snapshot.Type, width: number, rows: number) => {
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
