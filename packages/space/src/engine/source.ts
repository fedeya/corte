import { fingerprint } from "./resources.ts"
import { mirrorProgram } from "./mirror.ts"
import { shapeKey } from "./facing.ts"
import * as Groups from "./groups.ts"
import { toLinear } from "@corte/runtime/Color"
import { laysBy } from "@corte/assets/internal/mesh-geometry"
import {
  type Definition,
  Receiving,
  type Resource,
  type Sampling,
  isImageFile,
  definition,
  type Registered,
  Faces,
  checkInputs,
  pixelsSource,
  type InputKeys,
} from "@corte/core/internal/space-engine"
import { sameProgram } from "../shader.ts"
import { runsOf } from "./surfaces.ts"
import { read, readClip } from "../meshes.ts"
import { isClipSet } from "@corte/assets/internal/meshes"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Semaphore from "effect/Semaphore"
import { media } from "@corte/assets/internal/loader"
import { current } from "./gpu.ts"
import { nativeSpaceBinders } from "@corte/core/internal/gpu"
import {
  PartUnreadableError,
  InvalidPanoramaError,
  InvalidSurfacesError,
  InvalidTangentsError,
  SpaceError,
  TextureRangeError,
  TextureUnreadableError,
  Material,
  type ClipSet,
  type Mesh,
  type Shape,
  type Texture,
  type Panorama,
  type Surface,
} from "@corte/core/Space"
import { World, Exposures, type Shot } from "../world.ts"
import * as Gpu from "./renderer.ts"
import * as Points from "./points.ts"
import { instances } from "./instances.ts"
import * as Pixels from "@corte/core/Pixels"
import type { ClipFile, ImageFile as AssetImage, ModelFile } from "@corte/core/Assets"

/** An image file a surface or a sky is read from, by its path. */
export interface ImageRef {
  readonly kind: "image"
  readonly path: string | URL
}
/** A picture a source is made with, by name, and how its texels scale when a surface shows them larger. */
export type Named = (Texture | ImageRef) & { readonly sampling?: Sampling }
type Stored = Texture | ImageRef | AssetImage
const refOf = (value: ImageRef | AssetImage): ImageRef =>
  "kind" in value ? value : { kind: "image", path: value.file }
const isFile = (value: Panorama | Stored): value is ImageRef | AssetImage => "kind" in value || isImageFile(value)
const spaceError = (reason: SpaceError["reason"]) => new SpaceError({ reason })

/** The pictures a surface holds, and what an error that one can't be read calls it. */
const surfacePictures = [
  ["image", "texture"],
  ["roughnessMap", "roughness map"],
  ["metalnessMap", "metalness map"],
  ["normalMap", "normal map"],
  ["glowMap", "glow map"],
  ["coatMap", "coat map"],
  ["coatRoughnessMap", "coat roughness map"],
  ["anisotropyMap", "anisotropy map"],
  ["iridescenceMap", "iridescence map"],
  ["iridescenceThicknessMap", "iridescence thickness map"],
  ["sheenColorMap", "sheen color map"],
  ["sheenRoughnessMap", "sheen roughness map"],
  ["transmissionMap", "transmission map"],
  ["thicknessMap", "thickness map"],
] as const satisfies ReadonlyArray<readonly [keyof Surface, string]>

/**
 * What's wrong with a mesh's surfaces, if anything: their count, a material that isn't one, a
 * glow that isn't a color, an alpha that isn't one, or a picture with no texture coordinates to be
 * laid by.
 */
const surfacesIssue = (mesh: Mesh): string | undefined => {
  const runs = runsOf(mesh)
  if (Result.isFailure(runs)) return runs.failure
  for (const [index, surface] of (mesh.surfaces ?? []).entries()) {
    const { material, baseColor, glow, alpha, thicknessTransform, sheenColor, iridescenceThickness, unread } = surface
    if (surface.anisotropyDirectionOnly !== undefined && typeof surface.anisotropyDirectionOnly !== "boolean") {
      return `Surface ${index}'s anisotropyDirectionOnly needs true to ignore the map's strength or false to use it`
    }
    if (unread !== undefined && (!Array.isArray(unread) || !unread.every((note) => typeof note === "string"))) {
      return `Surface ${index}'s unread needs a list of sentences, each a string`
    }
    if (
      thicknessTransform !== undefined &&
      (!Array.isArray(thicknessTransform) ||
        thicknessTransform.length !== 12 ||
        !thicknessTransform.every(Number.isFinite))
    ) {
      return `Surface ${index}'s thicknessTransform needs three rows of four finite numbers`
    }
    if (material !== undefined) {
      const decoded = Schema.decodeResult(Material)(material)
      if (Result.isFailure(decoded)) return `Surface ${index}'s material is wrong: ${decoded.failure.message}`
    }
    if (
      baseColor !== undefined &&
      (!Array.isArray(baseColor) ||
        baseColor.length !== 3 ||
        !baseColor.every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
    ) {
      return `Surface ${index}'s base color needs three numbers of linear light from 0 to 1`
    }
    if (
      sheenColor !== undefined &&
      (!Array.isArray(sheenColor) ||
        sheenColor.length !== 3 ||
        !sheenColor.every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
    ) {
      return `Surface ${index}'s sheen color needs three numbers of linear light from 0 to 1`
    }
    if (
      iridescenceThickness !== undefined &&
      (!Array.isArray(iridescenceThickness) ||
        iridescenceThickness.length !== 2 ||
        !iridescenceThickness.every((v) => Number.isFinite(v) && v >= 0))
    ) {
      return `Surface ${index}'s iridescence thickness needs its thinnest and thickest, two numbers of nanometres, 0 or more`
    }
    if (glow !== undefined && (glow.length !== 3 || !glow.every((value) => Number.isFinite(value) && value >= 0))) {
      return `Surface ${index} glows in [${glow.join(", ")}]: it needs three numbers of linear light, 0 or more`
    }
    if (
      alpha !== undefined &&
      alpha !== "opaque" &&
      alpha !== "blend" &&
      !(typeof alpha === "object" && alpha !== null && alpha.cutoff >= 0 && alpha.cutoff <= 1)
    ) {
      return `Surface ${index}'s alpha is ${JSON.stringify(alpha)}: it needs "opaque", "blend", or { cutoff } from 0 to 1, below which it's cut out`
    }
    if (mesh.uvs === undefined) {
      for (const [field, what] of surfacePictures) {
        if (surface[field] !== undefined) {
          return `Surface ${index} has a ${what}, and its mesh has no uvs to lay it by`
        }
      }
    }
  }
  return undefined
}

/**
 * What's wrong with a mesh's tangents, if anything: four numbers a vertex, a direction and a side
 * of 1 or -1.
 */
const tangentsIssue = ({ tangents, positions, normals }: Mesh): string | undefined => {
  if (tangents === undefined) return undefined
  const vertices = positions.length / 3
  if (tangents.length !== vertices * 4) {
    return `Its tangents are ${tangents.length} numbers; its ${vertices} vertices need four each, x, y, z and a side of 1 or -1`
  }
  for (let vertex = 0; vertex < vertices; vertex++) {
    const t = (k: number) => tangents[vertex * 4 + k] ?? 0
    const n = (k: number) => normals[vertex * 3 + k] ?? 0
    if (!laysBy([t(0), t(1), t(2), t(3)], [n(0), n(1), n(2)])) {
      return `Vertex ${vertex}'s tangent is [${[0, 1, 2, 3].map(t).join(", ")}]: it needs a direction along the surface, the way its texture's u grows, not along its normal, and a side of 1 or -1. Leave tangents out to have them made`
    }
  }
  return undefined
}

// Visit templates once, regardless of how many placements draw them. The schema
// normalizes key order and strips unrelated fields before a shape reaches here.
const resourcesIn = (shot: Shot) => {
  const shapes = new Map<string, Shape>()
  const mirrors = new Set<Definition>()
  const visit = (parts: World["things"], inherited?: World["things"][number]["reflections"]) => {
    for (const part of parts) {
      const reflection = part.reflections ?? inherited
      if ("mesh" in part) {
        const mirror = mirrorProgram(reflection)
        if (mirror) mirrors.add(mirror)
        if (part.materials) {
          for (const paint of Object.values(part.materials)) {
            const selected = mirrorProgram(paint.reflections)
            if (selected) mirrors.add(selected)
          }
        }
        if (typeof part.mesh !== "string") shapes.set(shapeKey(part.mesh), part.mesh)
      } else if ("things" in part) {
        if (Groups.visibleCopies(part) > 0) visit(part.things, reflection)
      } else if ("levels" in part) {
        // Any view may choose any level, so the stage holds the shapes of them all.
        for (const level of part.levels) visit(level.things, reflection)
      } else {
        const used = Groups.visibleVariants(part.placements)
        for (const variant of part.variants) if (used.has(variant.name)) visit(variant.things, reflection)
      }
    }
  }
  if ("exposures" in shot) {
    for (const world of shot.exposures) visit(world.things)
  } else visit(shot.things)
  return { shapes, mirrors }
}

// A stage must hold a whole frame, including every shutter sample. Only the
// shapes left over from other frames can be reclaimed by opening a new one.
const needsRotation = (staged: ReadonlyMap<string, { readonly mesh: Mesh }>, required: ReadonlyMap<string, Shape>) => {
  let count = 0
  let bytes = 0
  for (const [key, { mesh }] of staged) {
    if (required.has(key)) continue
    count++
    bytes += (mesh.positions.length / 3) * 24 * 4 + mesh.triangles.byteLength
    if (count >= 256 || bytes >= 64 * 1024 * 1024) return true
  }
  return false
}

const toJson = Schema.decodeUnknownSync(Schema.Json)

/** The codecs whose pictures hold light brighter than white, as it was: a panorama's, not a texture's. */
const highRange = new Set(["hdr", "exr"])

/** Reads an image file into a texture, its pixels as RGBA; an HDR or an EXR is refused, as it'd clip. */
const decodeImage = Effect.fnUntraced(function* (reference: ImageRef) {
  const { width, height, codec, pixels } = yield* (yield* media)
    .readTexture(reference.path, "rgba")
    .pipe(Effect.mapError(spaceError))
  if (highRange.has(codec)) {
    return yield* spaceError(new TextureRangeError({ path: String(reference.path), codec }))
  }
  const texture: Texture = { width, height, rgba: pixels }
  return texture
})

/** A texture's colors as linear light. */
const panoramaOf = ({ width, height, rgba }: Texture): Panorama => {
  const rgb = new Float32Array(width * height * 3)
  for (let texel = 0; texel < width * height; texel++) {
    for (let channel = 0; channel < 3; channel++) {
      rgb[texel * 3 + channel] = toLinear((rgba[texel * 4 + channel] ?? 0) / 255)
    }
  }
  return { width, height, rgb }
}

/**
 * Reads an image file into a panorama of linear light: an HDR or EXR as it holds it, any other
 * picture's sRGB colors decoded. Its size and codec from ffprobe, its pixels from FFmpeg as
 * planar floats.
 */
const decodePanorama = Effect.fnUntraced(function* (reference: ImageRef) {
  const { width, height, codec, pixels } = yield* (yield* media)
    .readTexture(reference.path, "gbrpf32le")
    .pipe(Effect.mapError(spaceError))
  const texels = width * height
  // Three planes, green, blue and red, each a float a texel, little-endian.
  const planes = new DataView(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  const linear = highRange.has(codec)
  const rgb = new Float32Array(texels * 3)
  for (let texel = 0; texel < texels; texel++) {
    const [g, b, r] = [0, 1, 2].map((plane) => planes.getFloat32((plane * texels + texel) * 4, true))
    ;[r, g, b].forEach((value = 0, channel) => {
      rgb[texel * 3 + channel] = linear ? value : toLinear(Math.min(Math.max(value, 0), 1))
    })
  }
  const panorama: Panorama = { width, height, rgb }
  return panorama
})

/** What keeps a panorama from being all round, if anything. */
const panoramaIssue = ({ width, height, rgb }: Panorama): string | undefined =>
  !Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 1
    ? `A panorama's width and height are whole numbers of texels; this one is ${width} by ${height}`
    : width !== height * 2
      ? `A panorama is twice as wide as it's high, equirectangular, as HDRI sites give them; this one is ${width} by ${height}, so it would be drawn stretched`
      : rgb.length !== width * height * 3
        ? `A panorama ${width} by ${height} holds ${width * height * 3} floats, three a texel; this one holds ${rgb.length}`
        : undefined

/** One source's checked shots and the resources kept for the lifetime of each shot. */
export const snapshots = () => {
  // Encoded and decoded by shape, so a world that doesn't encode or decode is told what's wrong with
  // it as a world, not also that it lacks the exposures it never meant to have.
  const encodeExposures = Schema.encodeSync(Exposures)
  const decodeWorld = Schema.decodeUnknownEffect(World)
  const decodeExposures = Schema.decodeUnknownEffect(Exposures)
  const encodeWorld = Schema.encodeSync(World)
  const { capture, frames } = instances()
  // Like the placement cache, keep the buffers alive exactly while their shot
  // is reachable. All shutter samples belong to the same shot.
  const clouds = new WeakMap<object, Points.Buffers>()
  // Validation belongs to the compiler (or the source encoder). Whether a world
  // can also reuse a placement tree says nothing about whether it was checked.
  // Only the exact snapshot from this source can skip decoding at draw time.
  const checked = new WeakMap<object, Shot>()
  const captureShot = (input: Shot, buffers?: Points.Buffers) => {
    const shot = "exposures" in input ? input : capture(input)
    checked.set(shot, shot)
    if (buffers !== undefined && buffers.size > 0) clouds.set(shot, buffers)
    return shot
  }
  const decode = (input: unknown): Effect.Effect<Shot, Schema.SchemaError> => {
    const known = Predicate.isObject(input) ? checked.get(input) : undefined
    if (known !== undefined) return Effect.succeed(known)
    return Predicate.hasProperty(input, "exposures") ? decodeExposures(input) : decodeWorld(input)
  }
  const encode = (value: Shot) =>
    toJson(captureShot("exposures" in value ? encodeExposures(value) : encodeWorld(value)))
  return { captureShot, frames, clouds, decode, encode }
}

export const source = <
  const Names extends string,
  const Panoramas extends string = never,
  const A extends ReadonlyArray<string> = ReadonlyArray<string>,
>(
  name: string,
  {
    meshes,
    build,
    fields,
    inputs: declared,
    roles,
    textures = {},
    normalMaps = {},
    panoramas,
  }: {
    readonly fields?: ReadonlyArray<Registered>
    readonly meshes: Readonly<Record<Names, Mesh | ModelFile>>
    readonly build?: (shape: Exclude<Shape, { readonly kind: "text" | "points" | "isosurface" }>) => Mesh
    /** Names of drawings supplied on every call. Omit for worlds whose inputs vary from frame to frame. */
    readonly inputs?: A
    readonly roles?: Readonly<Record<string, "texture" | "normalMap">>
    readonly textures?: Readonly<Record<string, Named>>
    /**
     * Normal maps, by the name a thing's `normalMap` gives: pictures whose pixels are read as
     * directions, as they are, where a texture's are colors. Their alpha goes unread: a normal map
     * makes no holes. Take a map made green up, OpenGL's way, as `_NormalGL` files are.
     */
    readonly normalMaps?: Readonly<Record<string, Named>>
    /**
     * Pictures of all round, by the name a world's panorama `sky` gives: twice as wide as they're
     * high, equirectangular, as HDRI sites such as Poly Haven give them. An HDR or an EXR file, or a
     * `Space.Panorama` made in code, lights a world as the place was; a PNG, a JPEG or a texture
     * holds no light brighter than white, so it lights more flatly.
     */
    readonly panoramas?: Readonly<Record<Panoramas, Panorama | Texture | ImageRef>>
  },
): Pixels.Source<Shot<Names, Panoramas>, InputKeys<A>> & { readonly capture: Points.CaptureShot } => {
  const check = declared === undefined ? undefined : checkInputs(name, declared)
  const { captureShot, frames, clouds, decode, encode } = snapshots()
  const picture = pixelsSource<Shot<Names, Panoramas>, InputKeys<A>>(
    name,
    encode,
    Effect.gen(function* () {
      const loaded: Record<string, Mesh> = {}
      const clips: Record<string, ClipSet> = {}
      const pictures: Record<string, Gpu.StoredTexture> = {}
      const reliefs: Record<string, Gpu.StoredTexture> = {}
      const allRound: Record<string, Panorama> = {}
      const shaders = new Map<string, Definition>()
      const programs = [...(fields ?? [])]
      const issue = (message: string) =>
        new Pixels.SourceError({ source: name, reason: new Pixels.InvalidParamsError({ issue: message }) })
      const unreadable = (part: string) => (cause: SpaceError) =>
        new Pixels.SourceError({ source: name, reason: new PartUnreadableError({ part, cause }) })
      const readTexture = Effect.fnUntraced(function* (key: string, value: Stored, sampling?: Sampling) {
        const texture = isFile(value) ? yield* decodeImage(refOf(value)).pipe(Effect.mapError(unreadable(key))) : value
        return { texture, pixelated: sampling === "pixelated" }
      })
      const readSky = Effect.fnUntraced(function* (key: string, picture: Panorama | Stored) {
        const panorama = isFile(picture)
          ? yield* decodePanorama(refOf(picture)).pipe(Effect.mapError(unreadable(key)))
          : "rgb" in picture
            ? picture
            : panoramaOf(picture)
        const wrong = panoramaIssue(panorama)
        if (wrong !== undefined) return yield* unreadable(key)(spaceError(new InvalidPanoramaError({ issue: wrong })))
        return panorama
      })
      // A picture a mesh holds, encoded as its file held it, decoded as images are.
      const decodeHeld = (part: string, bytes: Uint8Array) =>
        Effect.scoped(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem
            const path = yield* Path.Path
            const file = yield* fs.makeTempDirectoryScoped({ prefix: "corte-texture-" }).pipe(
              Effect.map((directory) => path.join(directory, "image")),
              Effect.tap((file) => fs.writeFile(file, bytes)),
              Effect.mapError((cause) => spaceError(new TextureUnreadableError({ path: part, cause }))),
            )
            return yield* decodeImage({ kind: "image", path: file })
          }),
        ).pipe(
          Effect.mapError(
            (cause) => new Pixels.SourceError({ source: name, reason: new PartUnreadableError({ part, cause }) }),
          ),
        )
      const held = new Map<Uint8Array, Texture>()
      const readClipFile = Effect.fnUntraced(function* (key: string, value: ClipSet | ClipFile) {
        return isClipSet(value) ? value : yield* readClip(value).pipe(Effect.mapError(unreadable(key)))
      })
      const readMesh = Effect.fnUntraced(function* (key: string, value: Mesh | ModelFile) {
        const mesh = "kind" in value ? yield* read(value).pipe(Effect.mapError(unreadable(key))) : value
        const surfaces = surfacesIssue(mesh)
        const tangents = tangentsIssue(mesh)
        const wrong =
          surfaces !== undefined
            ? new InvalidSurfacesError({ issue: surfaces })
            : tangents !== undefined
              ? new InvalidTangentsError({ issue: tangents })
              : undefined
        if (wrong !== undefined) {
          return yield* new Pixels.SourceError({
            source: name,
            reason: new PartUnreadableError({ part: key, cause: spaceError(wrong) }),
          })
        }
        // Each picture its surfaces hold, decoded once however many read it.
        for (const surface of mesh.surfaces ?? []) {
          for (const [field, what] of surfacePictures) {
            const bytes = surface[field]
            if (bytes !== undefined && !held.has(bytes)) held.set(bytes, yield* decodeHeld(`${key}'s ${what}`, bytes))
          }
        }
        return mesh
      })
      const parts: Readonly<Record<string, Mesh | ModelFile>> = meshes
      const skies: Readonly<Record<string, Panorama | Texture | ImageRef>> = panoramas ?? {}
      for (const [key, mesh] of Object.entries(parts)) loaded[key] = yield* readMesh(key, mesh)
      for (const [key, texture] of Object.entries(textures)) {
        pictures[key] = yield* readTexture(key, texture, texture.sampling)
      }
      for (const [key, texture] of Object.entries(normalMaps)) {
        reliefs[key] = yield* readTexture(key, texture, texture.sampling)
      }
      for (const [key, sky] of Object.entries(skies)) allRound[key] = yield* readSky(key, sky)
      const faces = yield* Faces
      const gpu = yield* current
      const open = Gpu.stage(
        gpu,
        name,
        loaded,
        pictures,
        reliefs,
        held,
        allRound,
        frames,
        roles,
        programs,
        shaders,
        clouds,
        clips,
      )
      // A film registers its resources as the view builds. Inspection needs the
      // loaded meshes, but only a draw needs a device. Fixed sources stage
      // their declared resources during preparation as before.
      let draw = build === undefined ? yield* open : undefined
      const lock = yield* Semaphore.make(1)
      let dirty = false
      let addsTextures = false
      let usesInputs = false
      // A film resolves each resource once, even if two components construct it
      // independently. A new static texture changes the indices of live drawings.
      // Open a fresh stage before the next draw so in-flight frames keep theirs.
      const receive = yield* Receiving
      if (build !== undefined && receive !== undefined) {
        receive.model = (key) => loaded[key]
        receive.clips = (key) => clips[key]
        const accept = Effect.fnUntraced(function* ({ name: key, data }: Resource) {
          switch (data.kind) {
            case "shader": {
              const known = shaders.get(key)
              if (known !== undefined) {
                if (!sameProgram(known, data.value)) {
                  return yield* issue("Two shaders are named " + key + ". Give each program its own name.")
                }
                return
              }
              shaders.set(key, data.value)
              break
            }
            case "field": {
              const known = programs.find((f) => f.name === key)
              if (known === undefined) programs.push({ name: key, [definition]: data.value })
              else if (known[definition] !== data.value) {
                return yield* issue("Two deformation fields are named " + key + ". Give each field its own name.")
              }
              return
            }
            case "mesh": {
              if (Object.hasOwn(loaded, key)) return
              const before = held.size
              loaded[key] = yield* readMesh(key, data.value)
              addsTextures ||= held.size !== before
              break
            }
            case "clip": {
              if (Object.hasOwn(clips, key)) return
              clips[key] = yield* readClipFile(key, data.value)
              break
            }
            case "panorama":
              if (Object.hasOwn(allRound, key)) return
              allRound[key] = yield* readSky(key, data.value)
              break
            case "texture":
            case "normalMap": {
              const target = data.kind === "texture" ? pictures : reliefs
              if (Object.hasOwn(target, key)) return
              target[key] = yield* readTexture(key, data.value, data.sampling)
              addsTextures = true
              break
            }
          }
          dirty = true
        })
        receive.accept = (resource) => lock.withPermits(1)(accept(resource))
      }
      const construct = Effect.fnUntraced(function* (shape: Shape) {
        // Only the material binding is staged. Each exposure supplies its own geometry.
        if (shape.kind === "isosurface") {
          return { positions: new Float32Array(3), normals: new Float32Array(3), triangles: new Uint32Array() }
        }
        if (shape.kind === "points") return Points.template()
        if (shape.kind === "text") {
          const face = faces.find((face) => face.name === shape.font)
          if (face === undefined) {
            return yield* issue(
              `No font named "${shape.font}" is loaded. Give h.text an Assets.font or GoogleFonts face and prepare the frame with its assets.`,
            )
          }
          return yield* Gpu.textMesh(gpu, name, face.bytes, shape.text, shape.depth ?? 0.2, shape.spacing ?? 0)
        }
        if (build === undefined) return yield* issue("Use Space.view to draw procedural shapes")
        return yield* Effect.try({
          try: () => build(shape),
          catch: (cause) => issue(`Cannot build ${shape.kind}: ${String(cause)}`),
        })
      })
      // A stage owns immutable GPU buffers. Rotate it when a succession of
      // different shapes fills the cache. Frames already in flight retain
      // their own stage, including every sample of a shutter exposure.
      const templates = new WeakMap<object, ReturnType<typeof resourcesIn>>()
      const ready = Effect.fnUntraced(function* (world: Shot, live: boolean) {
        const base = frames.get(world)?.base
        let resources = base === undefined ? undefined : templates.get(base)
        if (resources === undefined) {
          resources = resourcesIn(world)
          if (base !== undefined) templates.set(base, resources)
        }
        if (draw && !dirty && resources.shapes.size === 0 && resources.mirrors.size === 0) {
          usesInputs ||= live
          return draw
        }
        const { shapes: required, mirrors } = resources
        return yield* lock.withPermits(1)(
          Effect.gen(function* () {
            for (const shader of mirrors) {
              const before = shaders.get(shader.name)
              if (before === shader) continue
              if (before) {
                return yield* issue("A custom shader uses the mirror program name " + shader.name + ". Rename it.")
              }
              shaders.set(shader.name, shader)
              dirty = true
            }
            const previous = draw
            if (previous && dirty && !(usesInputs && addsTextures)) {
              yield* previous.sync()
              dirty = false
              addsTextures = false
            }
            if (previous && !dirty && Array.from(required.keys()).every((key) => previous.shapes.has(key))) {
              usesInputs ||= live
              return previous
            }
            if (!draw || dirty || needsRotation(draw.shapes, required)) {
              draw = yield* open
              dirty = false
              addsTextures = false
              usesInputs = false
            }
            usesInputs ||= live
            for (const [key, shape] of required) {
              if (draw.shapes.has(key)) continue
              const mesh = previous?.shapes.get(key)?.mesh ?? (yield* construct(shape))
              yield* draw.upload(key, mesh, shape)
            }
            return draw
          }),
        )
      })
      const shot = (input: unknown) =>
        decode(input).pipe(
          Effect.mapError(
            ({ message }) =>
              new Pixels.SourceError({ source: name, reason: new Pixels.InvalidParamsError({ issue: message }) }),
          ),
        )
      const drawer: Pixels.Drawer = {
        fill: (canvas, input, inputs = new Map()) =>
          (check === undefined ? shot(input) : Effect.andThen(check([...inputs.keys()]), shot(input))).pipe(
            Effect.flatMap((world) =>
              ready(world, inputs.size > 0).pipe(Effect.flatMap((stage) => stage.fill(canvas, world, inputs))),
            ),
          ),
      }
      if (!draw || draw.bind !== undefined) {
        // A shot names its resources, including in nested passes and shutter samples.
        // Look up only names in this shot. The stage grows as other frames are
        // prepared, and its upload order and numeric handles can vary between runs.
        const key = (input: Schema.Json) => {
          const names = new Set<string>()
          const visit = (value: Schema.Json): void => {
            if (typeof value === "string") names.add(value)
            else if (value !== null && typeof value === "object") {
              for (const child of Object.values(value)) visit(child)
            }
          }
          visit(input)
          // A deformation field can close over arbitrary JavaScript state.
          if (programs.some((field) => names.has(field.name))) return undefined
          const parts: Array<readonly [string, string, string, boolean?]> = []
          for (const name of names) {
            const mesh = Object.hasOwn(loaded, name) ? loaded[name] : undefined
            if (mesh) parts.push(["mesh", name, fingerprint(mesh)])
            const clip = Object.hasOwn(clips, name) ? clips[name] : undefined
            if (clip) parts.push(["clip", name, fingerprint(clip)])
            const sky = Object.hasOwn(allRound, name) ? allRound[name] : undefined
            if (sky) parts.push(["panorama", name, fingerprint(sky)])
            const texture = Object.hasOwn(pictures, name) ? pictures[name] : undefined
            if (texture) parts.push(["texture", name, fingerprint(texture.texture), texture.pixelated])
            const normal = Object.hasOwn(reliefs, name) ? reliefs[name] : undefined
            if (normal) parts.push(["normalMap", name, fingerprint(normal.texture), normal.pixelated])
            const shader = shaders.get(name)
            if (shader) parts.push(["shader", name, fingerprint(shader)])
            const face = faces.find((face) => face.name === name)
            if (face) parts.push(["font", name, fingerprint(face.bytes)])
          }
          if (Predicate.isObject(input)) {
            for (const [name, buffer] of clouds.get(input) ?? []) parts.push(["column", name, fingerprint(buffer)])
          }
          return JSON.stringify([roles, parts])
        }
        nativeSpaceBinders.set(drawer, {
          key,
          bind: (size, input, inputNames) =>
            (check === undefined ? shot(input) : Effect.andThen(check(inputNames), shot(input))).pipe(
              Effect.flatMap((world) =>
                ready(world, inputNames.length > 0).pipe(
                  Effect.flatMap((stage) => stage.bind?.(size, world, inputNames) ?? Effect.undefined),
                ),
              ),
            ),
        })
      }
      return drawer
    }),
    check,
  )
  return Object.assign(picture, { capture: captureShot })
}
