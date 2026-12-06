import * as Schema from "effect/Schema"
import * as Rpc from "effect/rpc/Rpc"
import * as RpcGroup from "effect/rpc/RpcGroup"
import * as Transferable from "effect/workers/Transferable"
import * as Pixels from "@corte/core/Pixels"

// What a render asks the threads that draw its sources: a source by name, with the params a frame
// gives it and its inputs, and the pixels back.

/** The film each thread loads to find its sources, as a file URL. */
export const Film = Schema.Struct({ film: Schema.String })

/** The thread's film made no source by this name, or more than one: it's drawn where it's prepared. */
export class NotHere extends Schema.TaggedError<NotHere>("corte/cli/NotHere")("NotHere", { source: Schema.String }) {}

const Picture = Schema.Struct({ name: Schema.String, width: Schema.Int, height: Schema.Int, rgba: Schema.Uint8Array })

export class Drawing extends RpcGroup.make(
  Rpc.make("Draw", {
    payload: {
      source: Schema.String,
      params: Schema.Unknown,
      width: Schema.Int,
      height: Schema.Int,
      inputs: Schema.Array(Picture),
    },
    success: Transferable.Uint8Array,
    error: Schema.Union([Pixels.SourceError, NotHere]),
  }),
) {}
