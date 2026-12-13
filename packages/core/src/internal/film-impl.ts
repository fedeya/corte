import type * as Effect from "effect/Effect"
import * as Function from "effect/Function"
import * as Pipeable from "effect/Pipeable"
import type * as Schema from "effect/Schema"
import type { Entry, Film, Format, Prepared, PrepareError, PrepareRequirements } from "./film-value.ts"

// A film's value, apart from what `Film` exports so that it isn't public: its format, its props'
// Schema, and how it prepares.

export const TypeId = "~corte/Film" as const

export const FormatId = "~corte/Film/format" as const

export const PrepareId = "~corte/Film/prepare" as const

// Bound to Layers acquired in this preparation. The renderer keeps their scenes here.
export const BoundId = "~corte/Film/bound" as const

export const EntryId = "~corte/Film/Entry" as const

// What a prepared film draws one shot alone with, for `Film.still`: the shot's view by name, its key
// when the film has two of it, and how far into the shot.
export const StillId = "~corte/Film/still" as const

// A film's nests, each prepared as a film of its own, by name: for `Film.still` and the command to
// draw a nest alone, in its own time.
export const NestsId = "~corte/Film/nests" as const

// A film's frame before the nests it draws are drawn into it: each still a video node named for its
// nest, for `corte check` to tell whether a nest it plays is drawn.
export const UnnestedId = "~corte/Film/unnested" as const

const variance = {
  _HasDefaults: Function.identity,
  _Props: Function.identity,
  _E: Function.identity,
  _R: Function.identity,
}

/** What preparing a film runs, once its props are decoded. */
export type Prepare<Props, E, R> = (
  props: Props,
  format: Format,
) => Effect.Effect<Prepared<E>, E | PrepareError, R | PrepareRequirements>

export class FilmImpl<Props, E, R, HasDefaults extends boolean>
  extends Pipeable.Class
  implements Film<Props, E, R, HasDefaults>
{
  readonly [TypeId]: Film<Props, E, R, HasDefaults>[typeof TypeId] = variance
  readonly [FormatId]: (props: Props) => typeof Format.Encoded
  readonly props: Schema.Codec<Props, unknown>
  readonly [PrepareId]: Prepare<Props, E, R>

  constructor(options: {
    readonly video: (props: Props) => typeof Format.Encoded
    readonly props: Schema.Codec<Props, unknown>
    readonly prepare: Prepare<Props, E, R>
  }) {
    super()
    this[FormatId] = options.video
    this.props = options.props
    this[PrepareId] = options.prepare
  }
}

export class EntryImpl<Props, E, R, HasDefaults extends boolean>
  extends FilmImpl<Props, E, R, HasDefaults>
  implements Entry<Props, E, R, HasDefaults>
{
  readonly [EntryId] = EntryId
}
