import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Digest from "effect/crypto/Digest"
import * as Cache from "./cache.ts"

// Web fonts. WOFF2 wraps a font's tables, Brotli-compressed and some of them transformed, so the
// renderers can't read one: resvg takes font files by path, and Skia and the metrics read sfnt
// bytes. A WOFF2 is unwrapped once, by Google's own decoder compiled to WebAssembly, into corte's
// cache, under the hash of its bytes, and read from there after. WOFF, the first version, is told
// apart and refused.

/** What a font file holds: a font's tables as they are (TTF, OTF), or wrapped as WOFF or WOFF2. */
export type Container = "sfnt" | "woff" | "woff2"

const signature = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, 4))

/** What `bytes` hold, by their signature. */
export const container = (bytes: Uint8Array): Container => {
  switch (signature(bytes)) {
    case "wOF2":
      return "woff2"
    case "wOFF":
      return "woff"
    default:
      return "sfnt"
  }
}

/** Why a WOFF2 couldn't be unwrapped: its bytes, or the cache it's kept in. */
export type UnwrapFailure =
  | { readonly _tag: "Malformed"; readonly cause: unknown }
  | { readonly _tag: "Unwritable"; readonly path: string; readonly cause: unknown }

/** A WOFF2 font's tables, unwrapped into a TrueType or OpenType file in corte's cache: its path and bytes. */
export const unwrapWoff2 = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  // Hashed on the WebCrypto reference, which a caller can override: a font's bytes, not a secret.
  const hash = yield* Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, bytes)).pipe(
    Effect.provide(Digest.layerWebCrypto),
  )
  const root = yield* Cache.directory.pipe(
    Effect.mapError((cause): UnwrapFailure => ({ _tag: "Unwritable", path: "corte's cache", cause })),
  )
  const file = path.join(root, "fonts", "woff2", `${hash}.ttf`)
  const kept = yield* fs.readFile(file).pipe(Effect.option)
  if (kept._tag === "Some") return { path: file, bytes: kept.value }
  // Loaded only when a film has a WOFF2: the decoder is WebAssembly, and a third of a megabyte.
  const sfnt = yield* Effect.tryPromise({
    try: async () => {
      const { default: decompress } = await import("wawoff2/decompress.js")
      return await decompress(bytes)
    },
    catch: (cause): UnwrapFailure => ({ _tag: "Malformed", cause }),
  })
  // Written beside its place under a name of its own, then moved there: another render unwrapping
  // the same font at once never reads half a file.
  yield* Effect.gen(function* () {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true })
    const partial = yield* fs.makeTempFile({ directory: path.dirname(file), suffix: ".partial" })
    yield* fs.writeFile(partial, sfnt)
    yield* fs.rename(partial, file)
  }).pipe(Effect.mapError((cause): UnwrapFailure => ({ _tag: "Unwritable", path: file, cause })))
  return { path: file, bytes: sfnt }
})
