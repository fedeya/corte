import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import { pathOf } from "./files.ts"
import type { Mesh } from "./mesh-data.ts"
import {
  type ClipFile,
  type ModelFile,
  InvalidGltfError,
  MeshUnreadableError,
  UnknownMeshFormatError,
} from "./meshes.ts"

/**
 * A mesh made `size` units across its longest side, centered on the y axis, and standing on the
 * ground at y = 0: models come in any size, and this is the one to place them by.
 */
export const fit = (mesh: Mesh, { size = 1 }: { readonly size?: number } = {}): Mesh => {
  if (mesh.positions.length === 0) return mesh
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let index = 0; index < mesh.positions.length; index++) {
    const axis = index % 3
    low[axis] = Math.min(low[axis] ?? 0, mesh.positions[index] ?? 0)
    high[axis] = Math.max(high[axis] ?? 0, mesh.positions[index] ?? 0)
  }
  const extent = Math.max(...[0, 1, 2].map((axis) => (high[axis] ?? 0) - (low[axis] ?? 0)))
  const factor = extent > 0 ? size / extent : 1
  const shift = [((low[0] ?? 0) + (high[0] ?? 0)) / 2, low[1] ?? 0, ((low[2] ?? 0) + (high[2] ?? 0)) / 2]
  // A skinned mesh's vertices are where its skeleton expects them: it's moved after it's bent.
  const [x = 0, y = 0, z = 0] = shift
  const placed = [factor, 0, 0, -x * factor, 0, factor, 0, -y * factor, 0, 0, factor, -z * factor]
  if (mesh.scene?.skin !== undefined) return { ...mesh, scene: { ...mesh.scene, fit: placed } }
  return {
    ...mesh,
    ...(mesh.scene === undefined ? {} : { scene: { ...mesh.scene, fit: placed } }),
    positions: mesh.positions.map((value, index) => (value - (shift[index % 3] ?? 0)) * factor),
  }
}

const unreadable = (path: string) => (cause: unknown) => new MeshUnreadableError({ path, cause })
const readFile = Effect.fnUntraced(function* (path: string) {
  const fs = yield* FileSystem.FileSystem
  return yield* fs.readFile(path).pipe(Effect.mapError(unreadable(path)))
})

const besideOf = Effect.fnUntraced(function* (location: string) {
  const path = yield* Path.Path
  return (uri: string) =>
    Effect.try({
      try: () => decodeURIComponent(uri),
      catch: () => new InvalidGltfError({ issue: `Invalid URI "${uri}" in ${location}. Check the percent encoding.` }),
    }).pipe(Effect.flatMap((name) => readFile(path.join(path.dirname(location), name))))
})

const decode = Effect.fnUntraced(function* (location: string) {
  const path = yield* Path.Path
  const extension = path.extname(location).toLowerCase()
  const bytes = yield* readFile(location)
  const failure = unreadable(location)
  if (extension === ".obj") {
    const { obj } = yield* Effect.tryPromise({ try: () => import("./obj.ts"), catch: failure })
    return yield* obj(new TextDecoder().decode(bytes))
  }
  if (extension !== ".glb" && extension !== ".gltf") return yield* new UnknownMeshFormatError({ path: location })
  const { glb, gltf } = yield* Effect.tryPromise({ try: () => import("./gltf.ts"), catch: failure })
  const beside = yield* besideOf(location)
  return extension === ".glb" ? yield* glb(bytes, beside) : yield* gltf(new TextDecoder().decode(bytes), beside)
})

/** Fit only after decoding, so file coordinates remain intact when no size was requested. */
export const load = Effect.fnUntraced(function* (reference: ModelFile) {
  const location = yield* pathOf(reference.path).pipe(Effect.mapError(unreadable(String(reference.path))))
  const mesh = yield* decode(location)
  return reference.size === undefined ? mesh : fit(mesh, { size: reference.size })
})

/** Reads a glTF or GLB clip file's node names and clips, reading a glTF's buffers beside it. */
export const loadClip = Effect.fnUntraced(function* (reference: ClipFile) {
  const location = yield* pathOf(reference.path).pipe(Effect.mapError(unreadable(String(reference.path))))
  const path = yield* Path.Path
  const extension = path.extname(location).toLowerCase()
  const bytes = yield* readFile(location)
  if (extension !== ".glb" && extension !== ".gltf") return yield* new UnknownMeshFormatError({ path: location })
  const failure = unreadable(location)
  const { glbClips, gltfClips } = yield* Effect.tryPromise({ try: () => import("./gltf.ts"), catch: failure })
  const beside = yield* besideOf(location)
  return extension === ".glb"
    ? yield* glbClips(bytes, beside)
    : yield* gltfClips(new TextDecoder().decode(bytes), beside)
})
