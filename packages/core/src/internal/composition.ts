import type * as Effect from "effect/Effect"
import * as Function from "effect/Function"
import * as Pipeable from "effect/Pipeable"
import type * as Schema from "effect/Schema"
import type { Composition, Entry, Format, Prepared, PrepareError, PrepareRequirements } from "../composition.ts"
import type * as Pixels from "../pixels.ts"

// A composition's value, apart from the public module so that `Film.composition` builds one without
// `Composition` importing `Film`: its format, its props' Schema, how it prepares, and the sources it
// declares.

export const TypeId = "~corte/Composition" as const

export const PrepareId = "~corte/Composition/prepare" as const

// The sources and filters the composition declares in `assets.sources`: a render's thread finds the
// one it's asked to draw among them, by name, and draws it with the data it's sent.
export const SourcesId = "~corte/Composition/sources" as const

export const EntryId = "~corte/Composition/Entry" as const

// What a film's prepared composition draws one shot alone with, for `Film.still`: the shot's view by
// name, its key when the film has two of it, and how far into the shot.
export const StillId = "~corte/Film/still" as const

// A film's nests, each as a prepared composition of its own, by name: for `Film.still` and the
// command to draw a nest alone, in its own time.
export const NestsId = "~corte/Film/nests" as const

// A film's frame before the nests it draws are drawn into it: each still a video node named for its
// nest, for `corte check` to tell whether a nest it plays is drawn.
export const UnnestedId = "~corte/Film/unnested" as const

const variance = { _E: Function.identity, _R: Function.identity, _Props: Function.identity }

/** What preparing a composition runs, once its props are decoded. */
export type Prepare<E, R, Props> = (
  props: Props,
) => Effect.Effect<Prepared<E>, E | PrepareError, R | PrepareRequirements>

export class CompositionImpl<E, R, Props> extends Pipeable.Class implements Composition<E, R, Props> {
  readonly [TypeId] = variance
  readonly video: typeof Format.Encoded
  readonly props: Schema.Codec<Props, unknown>
  readonly [PrepareId]: Prepare<E, R, Props>
  readonly [SourcesId]: ReadonlyArray<Pixels.Any>

  constructor(options: {
    readonly video: typeof Format.Encoded
    readonly props: Schema.Codec<Props, unknown>
    readonly prepare: Prepare<E, R, Props>
    readonly sources: ReadonlyArray<Pixels.Any>
  }) {
    super()
    this.video = options.video
    this.props = options.props
    this[PrepareId] = options.prepare
    this[SourcesId] = options.sources
  }
}

export class EntryImpl<E, R, Props> extends CompositionImpl<E, R, Props> implements Entry<E, R, Props> {
  readonly [EntryId] = EntryId
}
