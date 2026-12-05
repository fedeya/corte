import * as Schema from "effect/Schema"
import { Cut, Shape } from "../cut.ts"
import { component } from "../effect-ui/elements.ts"

/**
 * Shares the film's cut with everything below it: what a film draws, its shots and its burned-in
 * captions, is drawn under one, so a view reads it with `reads: { cut: Cut.Cut }`.
 */
export const CutProvider = component({
  name: "CutProvider",
  props: Schema.Struct({ cut: Shape }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Cut, schema: Shape, value: ({ props }) => props.cut },
}).make({ init: () => ({}), update: {} })
