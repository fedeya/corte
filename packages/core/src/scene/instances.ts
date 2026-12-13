// A row selects the whole template. Names belong to a batch, never to the
// underlying mesh or texture. Keep the selector out of single-template rows.
export type Row<P, K extends string> = P &
  ([K] extends [never] ? { readonly variant?: never } : { readonly variant: K })
export type Named = { readonly variant?: string | undefined }

export const check = (rows: ReadonlyArray<Named>, names: ReadonlyArray<string> | undefined) => {
  const available = new Set<string>()
  if (names !== undefined) {
    if (names.length === 0) return "Give .variants at least one named drawing"
    for (const name of names) {
      if (name.length === 0) return "Give each variant a nonempty name"
      if (available.has(name)) return `Got variant "${name}" twice. Give each variant its own name`
      available.add(name)
    }
  }
  for (const [index, { variant }] of rows.entries()) {
    if (names === undefined) {
      if (variant !== undefined) {
        return `Placement ${index} selects "${variant}". Use .variants instead of .children, or remove variant`
      }
    } else if (variant === undefined || !available.has(variant)) {
      return `Placement ${index} needs a variant from ${names.join(", ")}, got ${String(variant)}`
    }
  }
  return true
}

// Restrict the names to the ones that really exist on every branch of a map.
export type Choices<X> = keyof X extends never
  ? never
  : "" extends keyof X
    ? never
    : X & Record<Exclude<keyof X, string>, never>
type Keys<X> = X extends unknown ? keyof X : never
export type Rows<P, A extends ReadonlyArray<P>> = A & ReadonlyArray<Record<Exclude<Keys<A[number]>, keyof P>, never>>

// The unset state accepts children or a named map. Ordinary children can be
// appended, while a named map fixes the keys before placements are checked.
// Only a complete batch belongs in a tree. K is undefined until a template
// is supplied, never for ordinary children, or the union of variant names.
export type Stage<K extends string | undefined, Placed extends boolean, Children, Variants, Complete> = ([K] extends [
  undefined,
]
  ? Children
  : unknown) &
  ([undefined] extends [K] ? (Placed extends false ? Variants : unknown) : Placed extends true ? Complete : unknown)

export const counts = (rows: ReadonlyArray<Named>, parent = 1) => {
  const totals = new Map<string, number>()
  for (const { variant } of rows) if (variant !== undefined) totals.set(variant, (totals.get(variant) ?? 0) + parent)
  return totals
}

export const byVariant = (counts: ReadonlyMap<string, number>) =>
  counts.size === 0 ? {} : { variants: Array.from(counts, ([name, copies]) => ({ name, copies })) }
