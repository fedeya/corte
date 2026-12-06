import * as Schema from "effect/Schema"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { header } from "./parts.ts"

const { palette } = Screen
const { done, wrong } = Tui.marks

/** `corte doctor`: what this machine can do, each thing ready or how to get it. */
export const Doctor = Schema.TaggedStruct("Doctor", {
  platform: Schema.String,
  checks: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      ok: Schema.Boolean,
      detail: Schema.String,
      for: Schema.String,
      next: Schema.optional(Schema.String),
    }),
  ),
  summary: Schema.String,
})

export const doctor = <M>(h: Tui.H<M>, facts: typeof Doctor.Type, width: number) => {
  const name = Math.max(...facts.checks.map(({ id }) => id.length)) + 2
  const ready = facts.checks.filter(({ ok }) => ok).length
  return [
    header(h, width, "doctor", facts.platform, `${ready} of ${facts.checks.length} ready`),
    Tui.blank(h),
    ...facts.checks.flatMap((item) => {
      // What it is and what it's for, on one row when they fit; how to get it, read whole.
      const lead = [
        item.ok ? done(h) : wrong(h),
        " ",
        Tui.strong(h, item.ok ? palette.white : palette.label, item.id.padEnd(name)),
      ]
      const indent = name + 2
      const room = width - indent
      const together = Screen.characters(`${item.detail} · ${item.for}`).length <= room
      return [
        ...(together
          ? [Tui.line(h).children(...lead, Tui.value(h, item.detail), Tui.dim(h, ` · ${item.for}`))]
          : [
              ...Tui.wrapped(h, width, lead, indent, item.detail, (row) => Tui.value(h, row)),
              ...Tui.wrapped(h, width, [" ".repeat(indent)], indent, `· ${item.for}`, (row) => Tui.dim(h, row)),
            ]),
        ...(item.next === undefined
          ? []
          : Tui.wrapped(h, width, [" ".repeat(indent), Tui.fg(h, palette.cyan, "→ ")], indent + 2, item.next, (row) =>
              Tui.fg(h, palette.cyan, row),
            )),
      ]
    }),
    Tui.blank(h),
    ...Tui.wrapped(h, width, [], 0, facts.summary, (row) => Tui.dim(h, row)),
  ]
}
