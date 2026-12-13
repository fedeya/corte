import { Receiving, type Resource, type Sampling, isImageFile } from "./space-resources.ts"
import { definition, type Registered } from "./deformation.ts"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Semaphore from "effect/Semaphore"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import { FfmpegUnavailableError } from "./ffmpeg.ts"
import { Faces } from "./fonts.ts"
import { current, nativeSpaceBinders } from "./gpu.ts"
import * as Sources from "./sources.ts"
import {
  PartUnreadableError,
  InvalidPanoramaError,
  InvalidSurfacesError,
  InvalidTangentsError,
  MeshUnreadableError,
  SpaceError,
  TextureDecodeError,
  TextureRangeError,
  TextureSizeError,
  TextureUnreadableError,
} from "./space-errors.ts"
import * as Gpu from "./space-gpu.ts"
import { type Capture, instances } from "./space-instances.ts"
import * as M from "./space-math.ts"
import { runsOf } from "./space-surfaces.ts"
import * as Pixels from "../pixels.ts"
import type { ImageFile as AssetImage } from "../render/assets.ts"
import {
  Material,
  World,
  Exposures,
  type Mesh,
  type MeshFile,
  type Shape,
  type Texture,
  type Panorama,
  type Surface,
} from "../space.ts"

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

// Importing a film should not initialize the file decoders for procedural meshes.
export const load = (reference: MeshFile) =>
  Effect.tryPromise({
    try: () => import("./mesh-files.ts"),
    catch: (cause) => spaceError(new MeshUnreadableError({ path: String(reference.path), cause })),
  }).pipe(Effect.flatMap((files) => files.load(reference)))

/** The pictures a surface holds, and what an error that one can't be read calls it. */
const surfacePictures = [
  ["image", "texture"],
  ["finish", "finish"],
  ["normalMap", "normal map"],
  ["glowMap", "glow map"],
  ["coatMap", "coat map"],
  ["coatRoughnessMap", "coat roughness map"],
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
    const { material, glow, alpha } = surface
    if (material !== undefined) {
      const decoded = Schema.decodeResult(Material)(material)
      if (Result.isFailure(decoded)) return `Surface ${index}'s material is wrong: ${decoded.failure.message}`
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
    if (!M.laysBy([t(0), t(1), t(2), t(3)], [n(0), n(1), n(2)])) {
      return `Vertex ${vertex}'s tangent is [${[0, 1, 2, 3].map(t).join(", ")}]: it needs a direction along the surface, the way its texture's u grows, not along its normal, and a side of 1 or -1. Leave tangents out to have them made`
    }
  }
  return undefined
}
type Shot = World<string, string> | Exposures<string, string>

// Visit templates once, regardless of how many placements draw them. The schema
// normalizes key order and strips unrelated fields before a shape reaches here.
const shapesIn = (shot: Shot) => {
  const shapes = new Map<string, Shape>()
  const visit = (parts: World["things"]) => {
    for (const part of parts) {
      if ("mesh" in part) {
        if (typeof part.mesh !== "string") shapes.set(JSON.stringify(part.mesh), part.mesh)
      } else if ("things" in part) {
        if (M.visibleCopies(part) > 0) visit(part.things)
      } else {
        const used = new Set(part.placements.filter((row) => M.coverage(row) > 0).map((row) => row.variant))
        for (const variant of part.variants) if (used.has(variant.name)) visit(variant.things)
      }
    }
  }
  if ("exposures" in shot) {
    for (const world of shot.exposures) visit(world.things)
  } else visit(shot.things)
  return shapes
}

const Probe = Schema.fromJsonString(
  Schema.Struct({
    streams: Schema.NonEmptyArray(Schema.Struct({ width: Schema.Int, height: Schema.Int, codec_name: Schema.String })),
  }),
)
const decodeProbe = Schema.decodeUnknownEffect(Probe)
const toJson = Schema.decodeUnknownSync(Schema.Json)

/**
 * An image file's first picture, as FFmpeg gives it in `format`, `bytes` a texel: its size and
 * codec from ffprobe, its pixels raw.
 */
const readImage = Effect.fnUntraced(function* (reference: ImageRef, format: "rgba" | "gbrpf32le", bytes: number) {
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const file =
    typeof reference.path === "string"
      ? path.resolve(reference.path)
      : yield* path
          .fromFileUrl(reference.path)
          .pipe(
            Effect.mapError((cause) => spaceError(new TextureUnreadableError({ path: String(reference.path), cause }))),
          )
  const unavailable = (tool: FfmpegUnavailableError["tool"]) => (cause: unknown) =>
    spaceError(new FfmpegUnavailableError({ tool, cause }))
  const probed = yield* spawner
    .string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,codec_name",
        "-of",
        "json",
        file,
      ]),
    )
    .pipe(
      Effect.mapError(unavailable("ffprobe")),
      Effect.flatMap((json) =>
        decodeProbe(json).pipe(
          Effect.mapError((cause) => spaceError(new TextureUnreadableError({ path: file, cause }))),
        ),
      ),
    )
  const [{ width, height, codec_name: codec }] = probed.streams
  const pixels = yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make("ffmpeg", [
          "-v",
          "error",
          "-nostdin",
          "-i",
          file,
          "-frames:v",
          "1",
          "-f",
          "rawvideo",
          "-pix_fmt",
          format,
          "-",
        ]),
      )
      const [chunks, exitCode] = yield* Effect.all([Stream.runCollect(handle.stdout), handle.exitCode], {
        concurrency: 2,
      }).pipe(Effect.mapError(unavailable("ffmpeg")))
      if (exitCode !== 0) return yield* spaceError(new TextureDecodeError({ path: file, exitCode }))
      const joined = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
      let offset = 0
      for (const chunk of chunks) {
        joined.set(chunk, offset)
        offset += chunk.length
      }
      return joined
    }),
  ).pipe(Effect.mapError((cause) => (Schema.is(SpaceError)(cause) ? cause : unavailable("ffmpeg")(cause))))
  if (pixels.length !== width * height * bytes) {
    return yield* spaceError(
      new TextureSizeError({ path: file, bytes: pixels.length, expected: width * height * bytes }),
    )
  }
  return { width, height, codec, pixels }
})

/** The codecs whose pictures hold light brighter than white, as it was: a panorama's, not a texture's. */
const highRange = new Set(["hdr", "exr"])

/** Reads an image file into a texture, its pixels as RGBA; an HDR or an EXR is refused, as it'd clip. */
const decodeImage = Effect.fnUntraced(function* (reference: ImageRef) {
  const { width, height, codec, pixels } = yield* readImage(reference, "rgba", 4)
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
      rgb[texel * 3 + channel] = M.decoded((rgba[texel * 4 + channel] ?? 0) / 255)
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
  const { width, height, codec, pixels } = yield* readImage(reference, "gbrpf32le", 12)
  const texels = width * height
  // Three planes, green, blue and red, each a float a texel, little-endian.
  const planes = new DataView(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  const linear = highRange.has(codec)
  const rgb = new Float32Array(texels * 3)
  for (let texel = 0; texel < texels; texel++) {
    const [g, b, r] = [0, 1, 2].map((plane) => planes.getFloat32((plane * texels + texel) * 4, true))
    ;[r, g, b].forEach((value = 0, channel) => {
      rgb[texel * 3 + channel] = linear ? value : M.decoded(Math.min(Math.max(value, 0), 1))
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
    readonly meshes: Readonly<Record<Names, Mesh | MeshFile>>
    readonly build?: (shape: Exclude<Shape, { readonly kind: "text" }>) => Mesh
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
): Pixels.Source<World<Names, Panoramas> | Exposures<Names, Panoramas>, Sources.InputKeys<A>> & {
  readonly capture: Capture
} => {
  const check = declared === undefined ? undefined : Sources.checkInputs(name, declared)
  // Encoded and decoded by shape, so a world that doesn't encode or decode is told what's wrong with
  // it as a world, not also that it lacks the exposures it never meant to have.
  const encodeExposures = Schema.encodeSync(Exposures)
  const decodeWorld = Schema.decodeUnknownEffect(World)
  const decodeExposures = Schema.decodeUnknownEffect(Exposures)
  const encodeWorld = Schema.encodeSync(World)
  const { capture, frames } = instances()
  const decode = (
    input: unknown,
  ): Effect.Effect<World<string, string> | Exposures<string, string>, Schema.SchemaError> => {
    if (Predicate.hasProperty(input, "exposures")) return decodeExposures(input)
    const known = Predicate.isObject(input) ? frames.get(input) : undefined
    if (known !== undefined) return Effect.succeed(known.world)
    return decodeWorld(input)
  }
  const picture = Sources.picture<World<Names, Panoramas> | Exposures<Names, Panoramas>, Sources.InputKeys<A>>(
    name,
    (value) => toJson("exposures" in value ? encodeExposures(value) : capture(encodeWorld(value))),
    Effect.gen(function* () {
      const loaded: Record<string, Mesh> = {}
      const pictures: Record<string, Gpu.StoredTexture> = {}
      const reliefs: Record<string, Gpu.StoredTexture> = {}
      const allRound: Record<string, Panorama> = {}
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
      const readMesh = Effect.fnUntraced(function* (key: string, value: Mesh | MeshFile) {
        const mesh = "kind" in value ? yield* load(value).pipe(Effect.mapError(unreadable(key))) : value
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
      const parts: Readonly<Record<string, Mesh | MeshFile>> = meshes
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
      const open = Gpu.stage(gpu, name, loaded, pictures, reliefs, held, allRound, frames, roles, programs)
      let draw = yield* open
      const lock = yield* Semaphore.make(1)
      let dirty = false
      let addsTextures = false
      let usesInputs = false
      // A film resolves each resource once, even if two components construct it
      // independently. A new static texture changes the indices of live drawings.
      // Open a fresh stage before the next draw so in-flight frames keep theirs.
      const receive = yield* Receiving
      if (build !== undefined && receive !== undefined) {
        const accept = Effect.fnUntraced(function* ({ name: key, data }: Resource) {
          switch (data.kind) {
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
      let bytes = 0
      const templates = new WeakMap<object, ReturnType<typeof shapesIn>>()
      const ready = Effect.fnUntraced(function* (world: Shot, live: boolean) {
        const base = frames.get(world)?.base
        let shapes = base === undefined ? undefined : templates.get(base)
        if (shapes === undefined) {
          shapes = shapesIn(world)
          if (base !== undefined) templates.set(base, shapes)
        }
        if (!dirty && shapes.size === 0) {
          usesInputs ||= live
          return draw
        }
        const required = shapes
        return yield* lock.withPermits(1)(
          Effect.gen(function* () {
            if (dirty && !(usesInputs && addsTextures)) {
              yield* draw.sync()
              dirty = false
              addsTextures = false
            }
            if (!dirty && Array.from(required.keys()).every((key) => draw.shapes.has(key))) {
              usesInputs ||= live
              return draw
            }
            const previous = draw
            if (dirty || bytes >= 64 * 1024 * 1024 || draw.shapes.size >= 256) {
              draw = yield* open
              dirty = false
              addsTextures = false
              usesInputs = false
              bytes = 0
            }
            usesInputs ||= live
            for (const [key, shape] of required) {
              if (draw.shapes.has(key)) continue
              const mesh = previous.shapes.get(key)?.mesh ?? (yield* construct(shape))
              yield* draw.upload(key, mesh)
              bytes += (mesh.positions.length / 3) * 24 * 4 + mesh.triangles.byteLength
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
      if (draw.bind !== undefined) {
        nativeSpaceBinders.set(drawer, (size, input, inputNames) =>
          (check === undefined ? shot(input) : Effect.andThen(check(inputNames), shot(input))).pipe(
            Effect.flatMap((world) =>
              ready(world, inputNames.length > 0).pipe(
                Effect.flatMap((stage) => stage.bind?.(size, world, inputNames) ?? Effect.undefined),
              ),
            ),
          ),
        )
      }
      return drawer
    }),
    check,
  )
  return Object.assign(picture, { capture })
}
