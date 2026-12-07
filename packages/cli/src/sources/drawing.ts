import * as Schema from "effect/Schema"
import * as Rpc from "effect/rpc/Rpc"
import * as RpcGroup from "effect/rpc/RpcGroup"
import * as Transferable from "effect/workers/Transferable"
import * as Pixels from "@corte/core/Pixels"

// What a render asks the threads that draw its sources and filters: one by name, with the params a
// frame gives it, its inputs and, for a filter, where the layer is, and the pixels back.

/** The film each thread loads to find its sources, as a file URL. */
export const Film = Schema.Struct({ film: Schema.String })

/** The thread's film made no source by this name, or more than one: it's drawn where it's prepared. */
export class NotHere extends Schema.TaggedError<NotHere>("corte/cli/NotHere")("NotHere", { source: Schema.String }) {}

const Picture = Schema.Struct({ name: Schema.String, width: Schema.Int, height: Schema.Int, rgba: Schema.Uint8Array })

/** Where a layer's box is in the pixels a filter draws. */
const Placement = Schema.Struct({
  box: Schema.Struct({ left: Schema.Finite, top: Schema.Finite, width: Schema.Finite, height: Schema.Finite }),
  scale: Schema.Finite,
})

export class Drawing extends RpcGroup.make(
  Rpc.make("Draw", {
    payload: {
      source: Schema.String,
      params: Schema.Unknown,
      width: Schema.Int,
      height: Schema.Int,
      inputs: Schema.Array(Picture),
      placement: Schema.optional(Placement),
    },
    success: Transferable.Uint8Array,
    error: Schema.Union([Pixels.SourceError, NotHere]),
  }),
) {}
