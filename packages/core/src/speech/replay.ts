import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type { Take } from "../film/timeline.ts"
import type { Voice } from "./voice.ts"
import { Pronunciation } from "./pronunciation.ts"

// Only a layer produced directly by Voice.toLayer can be replaced with its data.
// A composed Layer may acquire other services, even when it provides the same voice.
const castId = Symbol.for("corte/Speech/Cast")
export const isCast = (layer: unknown) => Predicate.hasProperty(layer, castId) && layer[castId] === true

export const Role = Schema.Struct({
  key: Schema.String,
  language: Schema.optionalKey(Schema.String),
  acts: Schema.optionalKey(Schema.Array(Schema.Literals(["intensity", "direction", "speed"]))),
  reads: Schema.optionalKey(Schema.Array(Schema.Literal("ipa"))),
  lexicon: Schema.optionalKey(Schema.Record(Schema.String, Pronunciation)),
  trim: Schema.optionalKey(Schema.Boolean),
})
type Role = typeof Role.Type

type Session =
  | { readonly _tag: "Capture"; readonly roles: Map<string, Role> }
  | { readonly _tag: "Replay"; readonly roles: ReadonlyMap<string, Role>; readonly takes: ReadonlyMap<string, Take> }

// Scoped to opening one file. Nothing about the cast is kept between preparations.
export const Session = Context.Reference<Session | undefined>("corte/Speech/Replay", { defaultValue: () => undefined })

export class TakeError extends Schema.TaggedError<TakeError>("corte/Speech/TakeError")("TakeError", {
  detail: Schema.String,
}) {
  override get message() {
    return this.detail
  }
}

type Implementation = Voice.Implementation<Voice.Acting, unknown>

export const cast = <Self, E, R>(
  service: Context.Service<Self, Implementation>,
  build: Implementation | Effect.Effect<Implementation, E, R>,
): Layer.Layer<Self, E, Exclude<R, Scope.Scope>> => {
  const layer = Layer.effect(
    service,
    Effect.gen(function* () {
      const session = yield* Session
      const key = service.key
      if (session?._tag === "Replay") {
        const role = session.roles.get(key)
        if (role === undefined) {
          return yield* Effect.die(new TakeError({ detail: `The prepared film has no voice "${key}"` }))
        }
        // All takes are already in the timeline. Never fall through to a live provider
        // if the file changed between opening and rendering.
        return { ...role, speak: () => Effect.fail(new TakeError({ detail: `Missing prepared take for "${key}"` })) }
      }
      const implementation = Effect.isEffect(build) ? yield* build : build
      if (session !== undefined) {
        const { language, acts, trim, reads, lexicon } = implementation
        session.roles.set(key, {
          key,
          ...(language === undefined ? {} : { language }),
          ...(acts === undefined ? {} : { acts }),
          ...(reads === undefined ? {} : { reads }),
          ...(lexicon === undefined ? {} : { lexicon }),
          ...(trim === undefined ? {} : { trim }),
        })
      }
      return implementation
    }),
  )
  return Object.defineProperty(layer, castId, { value: true })
}
