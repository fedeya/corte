import * as Effect from "effect/Effect"

// Loading a local font needs neither a provider nor the catalog.
export const provider = Effect.promise(() => import("@corte/assets/internal/fonts"))
