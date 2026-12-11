// The key a source or filter keeps how it gets ready under: corte's own, as a composition keeps how
// it prepares, so a film writes a source with `Pixels.source` and doesn't build one by hand.
export const PrepareId = "~corte/Pixels/prepare" as const

// The key a `Pixels.load` keeps what it loads and how its data decodes under.
export const LoadId = "~corte/Pixels/load" as const
