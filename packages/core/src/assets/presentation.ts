import * as Context from "effect/Context"
import type { DecodedVideo } from "./assets.ts"

// Private to the loaded video. Preparing a new film or a different file with
// the same name cannot pick up another source's display times or placement.
export const Key = Symbol("corte/presentation")

export class Presentation {
  readonly indexAt: (time: number) => number
  readonly plan: (rate: number) => void
  constructor(indexAt: (time: number) => number, plan: (rate: number) => void) {
    this.indexAt = indexAt
    this.plan = plan
  }
}

export const of = (video: DecodedVideo | undefined) =>
  video !== undefined && Key in video && video[Key] instanceof Presentation ? video[Key] : undefined

export const Videos = Context.Reference<ReadonlyMap<string, DecodedVideo>>("corte/internal/Videos", {
  defaultValue: () => new Map(),
})
