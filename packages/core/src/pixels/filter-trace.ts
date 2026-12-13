import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type * as Pixels from "../pixels.ts"

// Called while the renderer measures the layer, on both the native and RGBA paths.
type Observe = (
  name: string,
  drawer: Pixels.FilterDrawer,
  params: Schema.Json,
  reach: number,
) => Effect.Effect<void, Pixels.SourceError>

export const FilterTrace = Context.Reference<Observe | undefined>("corte/FilterTrace", {
  defaultValue: () => undefined,
})
