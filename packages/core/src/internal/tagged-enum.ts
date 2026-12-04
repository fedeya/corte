// A tagged union whose cases are also its constructors, built with Effect Schema alone, so the
// Scene IR, which stays apart from Effect UI, can have what `UiSchema.TaggedEnum` gives a view:
// `Scene.Gradient.Linear({ … })` adds the tag and checks nothing, as a literal would, and decoding
// the frame checks it.

import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Types from "effect/Types"

/** An unchecked constructor per case, and `is`, which reads only `_tag`. */
export type Constructors<Cases extends Record<string, Schema.Constraint>> = {
  readonly is: <Tag extends keyof Cases>(tag: Tag) => (u: unknown) => u is Cases[Tag]["Type"]
} & {
  readonly [K in keyof Cases]: (
    args: Types.VoidIfEmpty<{
      readonly [P in keyof Cases[K]["Type"] as P extends "_tag" ? never : P]: Cases[K]["Type"][P]
    }>,
  ) => Cases[K]["Type"]
}

/** A `Schema.TaggedUnion` with its constructors. */
export type TaggedEnum<Cases extends Record<string, Schema.Constraint>> = Schema.TaggedUnion<Cases> &
  Constructors<Cases>

/** Whether a union has its constructors, as `taggedEnum` adds them. */
const hasConstructors = <Cases extends Record<string, Schema.Constraint>>(
  union: Schema.TaggedUnion<Cases>,
): union is TaggedEnum<Cases> =>
  ["is", ...Object.keys(union.cases)].every(
    (key) => Predicate.hasProperty(union, key) && Predicate.isFunction(union[key]),
  )

/**
 * Builds the union of `casesByTag`, described by `expected` when a value fits none of its cases,
 * and adds a constructor per case. Annotate it here: `annotate` on the result returns the plain
 * union, without the constructors.
 */
export const taggedEnum = <const CasesByTag extends Record<string, Schema.Struct.Fields>>(
  casesByTag: CasesByTag,
  expected: string,
) => {
  const union = Schema.TaggedUnion(casesByTag).annotate({ expected })
  const { tag, cases, isAnyOf, guards, match, matchOrElse } = union
  const constructors = Object.fromEntries(
    Object.keys(casesByTag).map((key) => [key, (args: Omit<typeof union.Type, "_tag">) => ({ ...args, _tag: key })]),
  )
  const members = {
    tag,
    cases,
    isAnyOf,
    guards,
    match,
    matchOrElse,
    is: (key: string) => (u: unknown) => Predicate.isTagged(u, key),
    ...constructors,
  }
  const made = Schema.make<typeof union>(union.ast, members)
  if (hasConstructors(made)) return made
  throw new TypeError("A tagged enum lost its constructors")
}
