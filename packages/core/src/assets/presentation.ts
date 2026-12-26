import * as Context from "effect/Context"
import type { DecodedVideo } from "./assets.ts"
import type { Placed } from "../film/footage-clip.ts"
import * as Duration from "effect/Duration"

// Private to the loaded video. Preparing a new film or a different file with
// the same name cannot pick up another source's display times or placement.
export const Key = Symbol("corte/presentation")
const placement = (clip: Placed) =>
  [clip.start.flicks,clip.end.flicks,Duration.toSeconds(clip.from),clip.rate].join("/")

export class Presentation {
  readonly ends = new Map<string, number>()
  readonly indexAt: (time:number) => number
  readonly plan:(rate:number)=>void
  constructor(indexAt: (time:number) => number, plan:(rate:number)=>void) {
    this.indexAt=indexAt
    this.plan=plan
  }
  place(clip:Placed,to:number) {
    this.plan(clip.rate)
    this.ends.set(placement(clip),to)
  }
  out(clip:Placed) {
    return this.ends.get(placement(clip))
  }
}

export const of = (video: DecodedVideo | undefined) =>
  video !== undefined && Key in video && video[Key] instanceof Presentation ? video[Key] : undefined

export const Videos = Context.Reference<ReadonlyMap<string,DecodedVideo>>("corte/internal/Videos",{
  defaultValue: () => new Map(),
})
