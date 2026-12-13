import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import { type NativeConvolve, nativeConvolution } from "./dsp/reverb.ts"
import * as Native from "../internal/native.ts"
import type { AddSamples } from "./soundtrack.ts"
import type { StereoPcm16 } from "@corte/runtime/Wav"

const decode = Schema.decodeUnknownEffect(
  Schema.Struct({
    convolve: Schema.optionalKey(Schema.declare((value): value is NativeConvolve => Predicate.isFunction(value))),
    addSamples: Schema.declare((value): value is AddSamples => Predicate.isFunction(value)),
    stereoPcm16: Schema.declare((value): value is StereoPcm16 => Predicate.isFunction(value)),
  }),
)

// Older addons and installs without a binary use the same PCM format in TypeScript.
export const audio = Native.open.pipe(
  Effect.flatMap(({ exports }) => decode(exports)),
  Effect.map(({ convolve, ...other }) => ({
    ...other,
    convolve: convolve === undefined ? undefined : nativeConvolution(convolve),
  })),
  Effect.orElseSucceed(() => undefined),
)
