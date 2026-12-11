import * as Schema from "effect/Schema"
import * as Rpc from "effect/rpc/Rpc"
import * as RpcGroup from "effect/rpc/RpcGroup"
import * as Transferable from "effect/workers/Transferable"
import * as Pixels from "@corte/core/Pixels"

// What a render asks the threads that draw its sources and filters: one by name, with the params a
// frame gives it and either a source's inputs or the layer a filter draws over and where it is, and
// the pixels back.

/** The film each thread loads to prepare its sources, as a file URL. */
export const Film = Schema.Struct({ film: Schema.String })

/** The thread couldn't prepare the source, for the reason `why`: it's drawn where it's prepared. */
export class NotHere extends Schema.TaggedError<NotHere>("corte/cli/NotHere")("NotHere", {
  source: Schema.String,
  why: Schema.String,
}) {}

const Picture = Schema.Struct({ width: Schema.Int, height: Schema.Int, rgba: Schema.Uint8Array })

/** Where a layer's box is in the pixels a filter draws. */
const Placement = Schema.Struct({
  box: Schema.Struct({ left: Schema.Finite, top: Schema.Finite, width: Schema.Finite, height: Schema.Finite }),
  scale: Schema.Finite,
})

/** A source drawn with the frame's inputs, or a filter drawn over a layer placed in its pixels. */
const Job = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("source"),
    inputs: Schema.Array(Schema.Struct({ name: Schema.String, ...Picture.fields })),
  }),
  Schema.Struct({ kind: Schema.Literal("filter"), layer: Picture, placement: Placement }),
])

export class Drawing extends RpcGroup.make(
  Rpc.make("Draw", {
    payload: { source: Schema.String, params: Schema.Unknown, width: Schema.Int, height: Schema.Int, job: Job },
    success: Transferable.Uint8Array,
    error: Schema.Union([Pixels.SourceError, NotHere]),
  }),
) {}
