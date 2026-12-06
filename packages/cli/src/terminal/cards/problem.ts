import * as Schema from "effect/Schema"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"

const { palette } = Screen

/** What went wrong: the message, and what to run or ask next. */
export const Problem = Schema.TaggedStruct("Problem", {
  message: Schema.String,
  next: Schema.optional(Schema.String),
  ask: Schema.optional(Schema.String),
})

export const problem = <M>(h: Tui.H<M>, facts: typeof Problem.Type, width: number) => {
  const [first = "", ...rest] = facts.message.split("\n")
  // What went wrong and what to do next are read whole: they wrap between words, under an indent.
  const rows = (text: string, indent: number) => Screen.wrap(text, width - indent)
  const [head = "", ...tail] = rows(first, 10)
  const under = (text: string) => Tui.line(h).children(" ".repeat(10), Tui.strong(h, palette.white, text))
  const hint = (mark: string, color: Screen.Rgb, text: string) =>
    rows(text, 4).map((each, index) =>
      Tui.line(h).children(index === 0 ? `  ${mark} ` : "    ", Tui.fg(h, color, each)),
    )
  return [
    Tui.line(h).children(
      h.b.style({ fg: Screen.hex(0x0b_0c_0f), bg: Screen.hex(palette.rec) }).children(" ✗ error "),
      " ",
      Tui.strong(h, palette.white, head),
    ),
    ...tail.map(under),
    ...rest.flatMap((each) => rows(each, 2).map((row) => Tui.line(h).children("  ", Tui.dim(h, row)))),
    ...(facts.next === undefined ? [] : hint("→", palette.cyan, facts.next)),
    ...(facts.ask === undefined ? [] : hint("?", palette.amber, facts.ask)),
  ]
}
