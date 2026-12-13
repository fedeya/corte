import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Native from "./native.ts"
import type { AddSamples } from "../render/soundtrack.ts"
import type { StereoPcm16 } from "./wav.ts"

const decode = Schema.decodeUnknownEffect(
  Schema.Struct({
    addSamples: Schema.declare((value): value is AddSamples => Predicate.isFunction(value)),
    stereoPcm16: Schema.declare((value): value is StereoPcm16 => Predicate.isFunction(value)),
  }),
)

// Older addons and installs without a binary use the same PCM format in TypeScript.
export const audio = Native.open.pipe(
  Effect.flatMap(({ exports }) => decode(exports)),
  Effect.orElseSucceed(() => undefined),
)
