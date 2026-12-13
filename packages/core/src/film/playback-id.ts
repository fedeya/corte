import * as Schema from "effect/Schema"

// A placement is local to a cut. The recorder and mixer use the same unfiltered order even
// when an earlier placement is muted. Each step into a nest starts a new cut.
export const index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export const Sound = Schema.TaggedStruct("Sound", { index })
export const Line = Schema.TaggedStruct("Line", { index })
export const Nest = Schema.TaggedStruct("Nest", { index })
export const Picture = Schema.Union([Sound, Nest])
export type Picture = typeof Picture.Type
export const Id = Schema.Union([Sound, Line, Nest])
export type Id = typeof Id.Type

/** A placement reached through zero or more enclosing nest placements, outermost first. */
export type Path<Leaf extends Id = Id> = Leaf & { readonly through: ReadonlyArray<typeof Nest.Type> }
