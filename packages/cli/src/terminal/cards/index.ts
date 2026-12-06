import * as Schema from "effect/Schema"
import * as Tui from "../tui.ts"
import { Frame, Strip, frame, strip } from "./frame.ts"
import { Timeline, timeline } from "./timeline.ts"
import { Inspect, inspect } from "./inspect.ts"
import { Motion, motion } from "./motion.ts"
import { Snapshot, snapshot } from "./snapshot.ts"
import { Listen, listen } from "./listen.ts"
import { Check, check } from "./check.ts"
import { Captions, captions } from "./captions.ts"
import { Doctor, doctor } from "./doctor.ts"
import { Problem, problem } from "./problem.ts"
import { Rendered, rendered } from "./rendered.ts"

/** A command's card. */
export const Shown = Schema.Union([
  Frame,
  Strip,
  Timeline,
  Inspect,
  Motion,
  Snapshot,
  Listen,
  Check,
  Captions,
  Doctor,
  Problem,
  Rendered,
])
export type Shown = typeof Shown.Type

/** What a card is given: which, and the terminal's size. */
export const Props = Schema.Struct({ shown: Shown, columns: Schema.Int, rows: Schema.Int })
export type Props = typeof Props.Type

/** A command's card, drawn once. */
export const Card = Tui.component({ name: "Card", props: Props, model: Schema.Struct({}), message: Schema.Never }).make(
  {
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => {
      const { shown, columns, rows } = h.props
      const width = Math.max(24, Math.min(columns - 1, 150))
      const body = (() => {
        switch (shown._tag) {
          case "Frame":
            return frame(h, shown, width, rows)
          case "Strip":
            return strip(h, shown, width, rows)
          case "Timeline":
            return timeline(h, shown, width)
          case "Inspect":
            return inspect(h, shown, width)
          case "Motion":
            return motion(h, shown, width, rows)
          case "Snapshot":
            return snapshot(h, shown, width, rows)
          case "Listen":
            return listen(h, shown, width)
          case "Check":
            return check(h, shown, width)
          case "Captions":
            return captions(h, shown, width)
          case "Doctor":
            return doctor(h, shown, width)
          case "Problem":
            return problem(h, shown, width)
          case "Rendered":
            return rendered(h, shown, width)
        }
      })()
      return h.box.style({ flexDirection: "column", paddingLeft: 1, width: width + 1 }).children(...body)
    },
  },
)

export * from "./parts.ts"
export * from "./listen.ts"
export * from "./frame.ts"
export * from "./timeline.ts"
export * from "./inspect.ts"
export * from "./motion.ts"
export * from "./snapshot.ts"
export * from "./check.ts"
export * from "./captions.ts"
export * from "./doctor.ts"
export * from "./problem.ts"
export * from "./rendered.ts"
