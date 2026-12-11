import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { header, wrote } from "./parts.ts"
import type { Captions } from "../shown.ts"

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
  facts.cues.length === 0 ? null : Tui.blank(h),
  ...wrote(h, facts.written, width),
]
