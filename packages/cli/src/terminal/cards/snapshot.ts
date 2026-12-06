import * as Schema from "effect/Schema"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { Png, Written, framed, header, wrote } from "./parts.ts"

const { palette } = Screen
const { done, wrong, warn } = Tui.marks

/** `corte snapshot`: each approved frame saved, checked or forgotten, marked, and what it adds up to. */
export const Snapshot = Schema.TaggedStruct("Snapshot", {
  file: Schema.String,
  command: Schema.String,
  rows: Schema.Array(Schema.Struct({ mark: Schema.Literals(["done", "wrong", "warn"]), text: Schema.String })),
  summary: Schema.String,
  picture: Schema.optional(Png),
  written: Schema.optional(Written),
})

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
