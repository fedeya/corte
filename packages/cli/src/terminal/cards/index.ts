import * as Schema from "effect/Schema"
import * as Tui from "../tui.ts"
import { Shown } from "../shown.ts"
import { frame, strip } from "./frame.ts"
import { timeline } from "./timeline.ts"
import { inspect } from "./inspect.ts"
import { motion } from "./motion.ts"
import { snapshot } from "./snapshot.ts"
import { find } from "./find.ts"
import { listen } from "./listen.ts"
import { rhythm } from "./rhythm.ts"
import { check } from "./check.ts"
import { captions } from "./captions.ts"
import { doctor } from "./doctor.ts"
import { problem } from "./problem.ts"
import { rendered } from "./rendered.ts"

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
          case "Find":
            return find(h, shown, width)
          case "Listen":
            return listen(h, shown, width)
          case "Rhythm":
            return rhythm(h, shown, width, rows)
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

export * from "../shown.ts"
export * from "./parts.ts"
export * from "./listen.ts"
export * from "./rhythm.ts"
export * from "./frame.ts"
export * from "./timeline.ts"
export * from "./inspect.ts"
export * from "./motion.ts"
export * from "./snapshot.ts"
export * from "./find.ts"
export * from "./check.ts"
export * from "./captions.ts"
export * from "./doctor.ts"
export * from "./problem.ts"
export * from "./rendered.ts"
