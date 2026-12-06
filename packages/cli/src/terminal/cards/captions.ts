import * as Schema from "effect/Schema"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { Written, header, wrote } from "./parts.ts"

const { palette } = Screen
const { warn } = Tui.marks

/** `corte captions`: each caption at its time, and the file. */
export const Captions = Schema.TaggedStruct("Captions", {
  file: Schema.String,
  fps: Schema.Finite,
  cues: Schema.Array(Schema.Struct({ startFrame: Schema.Int, endFrame: Schema.Int, text: Schema.String })),
  written: Written,
  note: Schema.optional(Schema.String),
})

export const captions = <M>(h: Tui.H<M>, facts: typeof Captions.Type, width: number) => [
  header(h, width, "captions", facts.file, `${facts.cues.length} captions`),
  Tui.blank(h),
  ...facts.cues.flatMap((cue) =>
    Tui.wrapped(
      h,
      width,
      [Tui.dim(h, `${Screen.timecode(cue.startFrame, facts.fps)} → ${Screen.timecode(cue.endFrame, facts.fps)}`), "  "],
      27,
      cue.text.replaceAll("\n", " / "),
      (row) => Tui.value(h, row),
    ),
  ),
  ...(facts.note === undefined
    ? []
    : Tui.wrapped(h, width, [warn(h), " "], 2, facts.note, (row) => Tui.fg(h, palette.amber, row))),
  facts.cues.length === 0 && facts.note === undefined ? null : Tui.blank(h),
  ...wrote(h, facts.written, width),
]
