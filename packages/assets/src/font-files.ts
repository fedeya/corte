import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Digest from "effect/crypto/Digest"
import * as Cache from "@corte/runtime/Cache"
import { AssetUnreadableError } from "./files.ts"
import { CacheUnwritableError, FaceNotFoundError, type FontNames, NotAFontError } from "./fonts.ts"

// Font files whose tables are wrapped or shared, which the renderers can't read as they are: usvg,
// reading an SVG file, takes a font by path and draws the first face of a file, and Skia and the
// metrics read one face's sfnt bytes. Each is turned once into a TrueType or OpenType file of one face, in corte's cache,
// under the hash of its bytes, and read from there after.
//
// - WOFF2: its tables Brotli-compressed, some transformed. Google's own decoder, compiled to
//   WebAssembly, unwraps it.
// - WOFF: each table compressed with zlib on its own.
// - A collection (TTC, OTC): several faces, sharing tables. One is cut out.

/** What a font file holds: one face's tables as they are (TTF, OTF), wrapped (WOFF, WOFF2), or several faces. */
type Container = "sfnt" | "woff" | "woff2" | "collection"

const signature = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, 4))

/** What `bytes` hold, by their signature. */
const container = (bytes: Uint8Array): Container => {
  switch (signature(bytes)) {
    case "wOF2":
      return "woff2"
    case "wOFF":
      return "woff"
    case "ttcf":
      return "collection"
    default:
      return "sfnt"
  }
}

/** Why a font file couldn't be turned into one face: its bytes, or the cache it's kept in. */
type UnwrapFailure =
  | { readonly _tag: "Malformed"; readonly cause: unknown }
  | { readonly _tag: "Unwritable"; readonly path?: string; readonly cause: unknown }

const malformed = (cause: unknown): UnwrapFailure => ({ _tag: "Malformed", cause })

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const padded = (length: number) => (length + 3) & ~3

/** A face's tables, by tag, as an sfnt of its own: its header and table directory written for them. */
const sfntOf = (
  flavor: number,
  tables: ReadonlyArray<{ readonly tag: number; readonly checksum: number; readonly data: Uint8Array }>,
) => {
  const count = tables.length
  const header = 12 + 16 * count
  const out = new Uint8Array(header + tables.reduce((total, { data }) => total + padded(data.length), 0))
  const view = viewOf(out)
  const power = 2 ** Math.floor(Math.log2(Math.max(1, count)))
  view.setUint32(0, flavor)
  view.setUint16(4, count)
  view.setUint16(6, power * 16)
  view.setUint16(8, Math.log2(power))
  view.setUint16(10, count * 16 - power * 16)
  let at = header
  // Tables in the order of their tags, as the directory must list them.
  const sorted = [...tables].sort((a, b) => a.tag - b.tag)
  sorted.forEach(({ tag, checksum, data }, index) => {
    const record = 12 + index * 16
    view.setUint32(record, tag)
    view.setUint32(record + 4, checksum)
    view.setUint32(record + 8, at)
    view.setUint32(record + 12, data.length)
    out.set(data, at)
    at += padded(data.length)
  })
  return out
}

/** Where each face's table directory is in a collection, in the order the collection lists them. */
const directories = (bytes: Uint8Array) =>
  Effect.try({
    try: () => {
      const view = viewOf(bytes)
      const count = view.getUint32(8)
      const header = 12 + count * 4
      if (count === 0 || header > bytes.length) throw new RangeError("invalid collection directory")
      return Array.from({ length: count }, (_, face) => {
        const offset = view.getUint32(12 + face * 4)
        if (offset < header || offset + 12 > bytes.length) throw new RangeError("invalid face offset")
        return offset
      })
    },
    catch: malformed,
  })

/** The face of a collection whose table directory is at `directory`, as an sfnt of its own. */
const faceAt = (bytes: Uint8Array, directory: number) =>
  Effect.try({
    try: () => {
      const view = viewOf(bytes)
      const tables = Array.from({ length: view.getUint16(directory + 4) }, (_, index) => {
        const record = directory + 12 + index * 16
        const offset = view.getUint32(record + 8)
        const data = bytes.subarray(offset, offset + view.getUint32(record + 12))
        if (data.length !== view.getUint32(record + 12)) throw new RangeError("a table runs past the file")
        return { tag: view.getUint32(record), checksum: view.getUint32(record + 4), data }
      })
      return sfntOf(view.getUint32(directory), tables)
    },
    catch: malformed,
  })

const inflate = (data: Uint8Array) =>
  Effect.tryPromise({
    try: async () =>
      new Uint8Array(
        await new Response(
          new Blob([Uint8Array.from(data)]).stream().pipeThrough(new DecompressionStream("deflate")),
        ).arrayBuffer(),
      ),
    catch: malformed,
  })

/** A WOFF's tables, each inflated where it was compressed, as an sfnt. */
const unwrapWoff = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const view = viewOf(bytes)
  const read = yield* Effect.try({
    try: () =>
      Array.from({ length: view.getUint16(12) }, (_, index) => {
        const record = 44 + index * 20
        const offset = view.getUint32(record + 4)
        const stored = bytes.subarray(offset, offset + view.getUint32(record + 8))
        if (stored.length !== view.getUint32(record + 8)) throw new RangeError("a table runs past the file")
        return {
          tag: view.getUint32(record),
          length: view.getUint32(record + 12),
          checksum: view.getUint32(record + 16),
          stored,
        }
      }),
    catch: malformed,
  })
  const tables = yield* Effect.forEach(read, ({ tag, length, checksum, stored }) =>
    stored.length === length
      ? Effect.succeed({ tag, checksum, data: stored })
      : Effect.map(inflate(stored), (data) => ({ tag, checksum, data })),
  )
  const sizes = tables.every(({ data }, index) => data.length === read[index]?.length)
  if (!sizes) return yield* Effect.fail(malformed("a table inflates to another length than it says"))
  return sfntOf(view.getUint32(4), tables)
})

/** A WOFF2's tables, unwrapped by Google's decoder, as an sfnt. */
const unwrapWoff2 = (bytes: Uint8Array) =>
  Effect.tryPromise({
    // Loaded only when a film has a WOFF2: the codec is WebAssembly, and a megabyte.
    try: async () => {
      const { decompress } = await import("wawoff2")
      return await decompress(bytes)
    },
    catch: malformed,
  })

/** The hash a font file's bytes are kept under. */
const hashOf = (bytes: Uint8Array) =>
  // With WebCrypto's SHA-256, which every runtime corte runs on has: a font's bytes, not a secret.
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, bytes)).pipe(Effect.provide(Digest.layerWebCrypto))

/**
 * One face, as `make` makes it, kept in corte's cache as `fonts/<kind>/<key>.ttf`: made once, and
 * read from there after. Its path and its bytes.
 */
const kept = Effect.fnUntraced(function* <E>(kind: string, key: string, make: Effect.Effect<Uint8Array, E>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* Cache.directory.pipe(Effect.mapError((cause): UnwrapFailure => ({ _tag: "Unwritable", cause })))
  const file = path.join(root, "fonts", kind, `${key}.ttf`)
  const cached = yield* fs.readFile(file).pipe(Effect.option)
  if (cached._tag === "Some") return { path: file, bytes: cached.value }
  const sfnt = yield* make
  // Written beside its place under a name of its own, then moved there: another render making the
  // same face at once never reads half a file. The temporary file sits in a directory of its own,
  // removed with the scope, whether the file was moved out of it or the write failed.
  yield* Effect.gen(function* () {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true })
    const partial = yield* fs.makeTempFileScoped({ directory: path.dirname(file), suffix: ".partial" })
    yield* fs.writeFile(partial, sfnt)
    yield* fs.rename(partial, file)
  }).pipe(
    Effect.scoped,
    Effect.mapError((cause): UnwrapFailure => ({ _tag: "Unwritable", path: file, cause })),
  )
  return { path: file, bytes: sfnt }
})

// Which of the faces a file holds, by their names, `face` names, by its full or PostScript name,
// case aside: the only one of a file of one face when `face` is left out.
const faceOf = Effect.fnUntraced(function* (
  asset: string,
  path: string,
  face: string | undefined,
  names: ReadonlyArray<FontNames | undefined>,
) {
  const wanted = face?.toLowerCase()
  const found =
    wanted === undefined
      ? names.length === 1
        ? 0
        : -1
      : names.findIndex((named) => named?.full?.toLowerCase() === wanted || named?.postscript?.toLowerCase() === wanted)
  if (found !== -1) return found
  return yield* new FaceNotFoundError({
    asset,
    path,
    ...(face === undefined ? {} : { face }),
    // Every face, one without a full name by its PostScript name or its place.
    faces: names.map((named, index) => ({
      full: named?.full ?? named?.postscript ?? `face ${index + 1}`,
      ...(named?.full === undefined || named.postscript === undefined ? {} : { postscript: named.postscript }),
    })),
  })
})

// Skrifa is supplied by the engine. Only named faces and collections need the name reader.
export type ReadNames = (bytes: Uint8Array, index: number) => Effect.Effect<FontNames | undefined, unknown, Path.Path>

/** Resolve a standalone file for both the byte-based renderers and SVG's path-based reader. */
export const prepare = Effect.fnUntraced(function* (
  asset: string,
  path: string,
  bytes: Uint8Array,
  face: string | undefined,
  readNames: ReadNames,
) {
  const failed = (failure: UnwrapFailure) =>
    failure._tag === "Malformed"
      ? new NotAFontError({ asset, path, problem: "Malformed" })
      : new CacheUnwritableError({
          asset,
          ...(failure.path === undefined ? {} : { path: failure.path }),
          cause: failure.cause,
        })
  const kind = container(bytes)
  const unpacked =
    kind === "woff" || kind === "woff2"
      ? yield* kept(kind, yield* hashOf(bytes), kind === "woff" ? unwrapWoff(bytes) : unwrapWoff2(bytes)).pipe(
          Effect.mapError(failed),
        )
      : { path, bytes }
  const namesAt = (index: number) =>
    readNames(unpacked.bytes, index).pipe(
      Effect.mapError((cause) => new AssetUnreadableError({ kind: "font", asset, path, cause })),
    )
  // WOFF2 may itself contain a collection. Check the decompressed signature.
  if (container(unpacked.bytes) !== "collection") {
    if (face !== undefined) yield* faceOf(asset, path, face, [yield* namesAt(0)])
    return unpacked
  }
  const offsets = yield* directories(unpacked.bytes).pipe(Effect.mapError(failed))
  const names = yield* Effect.forEach(offsets, (_, index) => namesAt(index))
  const index = yield* faceOf(asset, path, face, names)
  const offset = offsets[index]
  if (offset === undefined) return yield* new NotAFontError({ asset, path, problem: "Malformed" })
  const hash = yield* hashOf(unpacked.bytes)
  return yield* kept("collection", `${hash}-${index}`, faceAt(unpacked.bytes, offset)).pipe(Effect.mapError(failed))
})
