// The packages npm has of corte: what the build, the publish and the release workflow agree on.

/** The native packages, published before corte so it never points at a build npm doesn't have yet. */
export const platforms = ["packages/skia-darwin-arm64", "packages/space-darwin-arm64"] as const

/** corte itself, published from dist/, where `bun run build` writes the manifest npm sees. */
export const corte = "packages/corte"
