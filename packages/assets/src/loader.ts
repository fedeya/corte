import * as Effect from "effect/Effect"

// Loading a local file needs neither the remote client nor the generated family catalog.
export const provider = Effect.promise(() => import("./provider.ts"))
