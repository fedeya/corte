import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Digest from "effect/crypto/Digest"
import { nativeSpaceBinders } from "../../space/gpu.ts"
import * as Traversal from "../../scene/traversal.ts"
import * as Scene from "../../scene.ts"
import * as Native from "@corte/runtime/Native"
import type { Loaded } from "../../assets/assets.ts"
import { lottieSources } from "../../assets/lottie-sources.ts"
import { format, segmentFormat, type Reuse } from "./model.ts"

interface Needs {
  readonly images: Set<string>
  readonly fonts: Set<string>
  readonly space: Array<string | null>
  verifiable: boolean
  text: boolean
}

// Space can describe its resources before drawing. Other pixel sources
// and videos report their output as the frame is drawn.
const needsOf = (frame: Scene.Frame, assets: Loaded): Needs => {
  const needs: Needs = { images: new Set(), fonts: new Set(), text: false, space: [], verifiable: true }
  const font = (family: string) => needs.fonts.add(family)
  Traversal.walk(frame.root, needs, (node, found) => {
    if (node._tag === "Pixels") {
      const drawer = assets.sources.get(node.source)
      const stage = drawer === undefined ? undefined : nativeSpaceBinders.get(drawer)
      const key = stage?.key(node.params === undefined ? {} : node.params)
      if (stage !== undefined && key === undefined) found.verifiable = false
      found.space.push(key ?? null)
    }
    // A Lottie is drawn from its file at the node's time, which the frame's data holds: its
    // file goes in the key, as an image's does.
    if (node._tag === "Image" || (node._tag === "Video" && assets.videos.get(node.asset)?.kind === "vector")) {
      found.images.add(node.asset)
    }
    if (node._tag === "Text" || node._tag === "TextPath") {
      found.text = true
      Traversal.forEachFont(node, font)
    }
    return found
  })
  return needs
}

const encoder = new TextEncoder()

// SHA-256 with WebCrypto, which every runtime corte runs on has.
const sha256 = (bytes: Uint8Array) => Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, bytes))

/** Parts in order, each with its length, so no two lists of parts run together the same. */
const joined = (parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + 8 + part.length, 0)
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  let at = 0
  for (const part of parts) {
    view.setFloat64(at, part.length)
    out.set(part, at + 8)
    at += 8 + part.length
  }
  return out
}

/** Files that are code, or say which code: what draws a frame is made of them. */
const isCode = (name: string) =>
  /\.(?:[cm]?[jt]s|node|wasm)$/.test(name) || name === "package.json" || name === "Cargo.lock"

/** Directories that hold no code corte runs, or too much to read: built Rust, tests, dependencies. */
const skipped = new Set(["node_modules", "target", "test", ".git", ".turbo"])

/**
 * The code that draws frames, as one digest: corte's own files, every package of its workspace when
 * it runs from one, and the native addon it loads. A change to any of them makes every key new.
 */
const codeIdentity = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  let root = path.dirname(yield* path.fromFileUrl(new URL(import.meta.url)))
  while (!(yield* fs.exists(path.join(root, "package.json")))) {
    const up = path.dirname(root)
    if (up === root) break
    root = up
  }
  // Run from corte's workspace, the code that draws is spread over its packages: all of them.
  if (path.basename(path.dirname(root)) === "packages") root = path.dirname(root)
  const files: Array<string> = []
  const visit = (directory: string): Effect.Effect<void, never> =>
    fs.readDirectoryEntries(directory).pipe(
      Effect.orElseSucceed(() => []),
      Effect.flatMap((entries) =>
        Effect.forEach(
          [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
          (entry) => {
            const at = path.join(directory, entry.name)
            if (entry.type === "Directory") return skipped.has(entry.name) ? Effect.void : visit(at)
            if (isCode(entry.name)) files.push(at)
            return Effect.void
          },
          { discard: true },
        ),
      ),
    )
  yield* visit(root)
  // The native addon is installed alongside corte's JavaScript package.
  const addon = yield* Native.resolve.pipe(
    Effect.map(({ path }) => path),
    Effect.option,
  )
  if (Option.isSome(addon) && !files.includes(addon.value)) files.push(addon.value)
  const digests = yield* Effect.forEach(
    files,
    (file) =>
      fs.readFile(file).pipe(
        Effect.flatMap(sha256),
        Effect.map((digest) => `${path.relative(root, file)} ${digest}`),
        Effect.orElseSucceed(() => `${path.relative(root, file)} unreadable`),
      ),
    { concurrency: 16 },
  )
  return yield* sha256(encoder.encode(digests.join("\n")))
})

/** The digest of each image's bytes, by its id, and of the fonts' names and bytes in fallback order. */
const assetDigests = Effect.fnUntraced(function* (assets: Loaded) {
  const images = new Map<string, string>()
  const count = assets.fontStack.length
  const fonts = yield* sha256(
    joined(assets.files.slice(0, count).flatMap((font) => [encoder.encode(font.name), font.bytes])),
  )
  return { images, fonts, count, faces: new Map<string, string>() }
})

export const make = Effect.fnUntraced(function* (drawnOn: string) {
  // WebCrypto's SHA-256, which every runtime corte runs on has: made once, for every key.
  const digest = yield* Effect.provide(Effect.service(Digest.Digest), Digest.layerWebCrypto)
  const code = yield* codeIdentity.pipe(Effect.provideService(Digest.Digest, digest))
  const hash = (bytes: Uint8Array) => sha256(bytes).pipe(Effect.provideService(Digest.Digest, digest))

  // Each film's assets digested once, for every frame's key.
  const digested = new WeakMap<Loaded, Effect.Success<ReturnType<typeof assetDigests>>>()
  const identify = (assets: Loaded) =>
    Effect.gen(function* () {
      const known = digested.get(assets)
      const digests = known ?? (yield* assetDigests(assets).pipe(Effect.provideService(Digest.Digest, digest)))
      digested.set(assets, digests)
      return (frame: Scene.Frame, background: string | undefined) =>
        Effect.gen(function* () {
          const needs = needsOf(frame, assets)
          for (const id of needs.images) {
            if (digests.images.has(id)) continue
            const image = assets.images.get(Scene.AssetId.make(id))
            const video = assets.videos.get(Scene.AssetId.make(id))
            const source = video?.kind === "vector" ? lottieSources.get(video) : undefined
            if (source !== undefined) {
              const parts = [encoder.encode("application/lottie+json"), ...source]
              digests.images.set(id, yield* hash(joined(parts)))
              continue
            }
            // A picture of light is read by a 3D sky from its file, not drawn from here.
            if (image === undefined || !("bytes" in image)) continue
            const parts = [encoder.encode(image.type), image.bytes]
            if (image.type === "image/svg+xml") {
              for (const font of image.fonts) parts.push(encoder.encode(font.name), font.bytes)
            }
            digests.images.set(id, yield* hash(joined(parts)))
          }
          const faces: Array<readonly [string, string]> = []
          if (needs.fonts.size > 0 && assets.files.length > digests.count) {
            for (const face of assets.files.slice(digests.count)) {
              if (!needs.fonts.has(face.name)) continue
              const key = digests.faces.get(face.name) ?? (yield* hash(face.bytes))
              digests.faces.set(face.name, key)
              faces.push([face.name, key])
            }
            faces.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          }
          const ids = Array.from(needs.images).sort()
          const images = ids.map((id) => [id, digests.images.get(id) ?? "missing"] as const)
          const key = yield* hash(
            encoder.encode(
              JSON.stringify([
                format,
                code,
                drawnOn,
                background ?? null,
                needs.text ? [digests.fonts, faces] : null,
                images,
                needs.space,
                needs.verifiable,
                frame,
              ]),
            ),
          )
          return { key, verifiable: needs.verifiable }
        })
    })

  const keys: Reuse["keys"] = (assets) =>
    Effect.map(identify(assets), (of) => (frame, background) => Effect.map(of(frame, background), ({ key }) => key))
  const segmentKey: Reuse["segments"]["keyOf"] = (encoding, frames) =>
    hash(encoder.encode(JSON.stringify([segmentFormat, code, encoding, frames])))
  return { keys, identify, segmentKey, hash }
})
