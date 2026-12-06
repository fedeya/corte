import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { header } from "./parts.ts"
import type { Find } from "../shown.ts"

const { palette } = Screen
const { done, warn } = Tui.marks

/** What the file is, dimmed, and each finding a line under its mark. */
export const find = <M>(h: Tui.H<M>, facts: typeof Find.Type, width: number) => {
  const marks = { done, warn }
  const colors = { done: palette.white, warn: palette.amber }
  return [
    header(h, width, "find", facts.file),
    Tui.line(h).children(Tui.dim(h, Screen.fit(facts.facts, width))),
    Tui.blank(h),
    ...facts.rows.flatMap((row) =>
      Tui.wrapped(h, width, [marks[row.mark](h), " "], 2, row.text, (text) => Tui.fg(h, colors[row.mark], text)),
    ),
  ]
}
