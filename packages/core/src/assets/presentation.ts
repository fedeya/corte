import * as Context from "effect/Context"
import type { DecodedVideo } from "./assets.ts"

// Private to the loaded video. Preparing a new film or a different file with
// the same name cannot pick up another source's display times or placement.
export const Key = Symbol("corte/presentation")

interface Presentation {
  readonly indexAt: (time: number) => number
  readonly plan: (rate: number) => void
}

export const of = (video: (DecodedVideo & { readonly [Key]?: Presentation }) | undefined) => video?.[Key]

export const Videos = Context.Reference<ReadonlyMap<string, DecodedVideo>>("corte/internal/Videos", {
  defaultValue: () => new Map(),
})
