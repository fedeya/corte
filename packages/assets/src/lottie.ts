import * as Effect from "effect/Effect"
import * as Base64 from "effect/encoding/Base64"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { strFromU8, unzipSync } from "fflate"
import * as Native from "@corte/runtime/Native"
import { type LottieFeature, UnreadableLottieError, UnsupportedLottieError } from "./media-files.ts"

// A Lottie animation, from its JSON or a dotLottie archive, read once with velato in the native
// addon. Before velato sees it, the file is checked for what velato would leave out or draw
// another way, and refused with what it uses; a solid layer, which velato reads and leaves out, is
// written as the shape layer it is.

/** A native `PreparedLottie` handle returned by the addon, decoded at the boundary. */
const NativePrepared = Schema.Struct({
  width: Schema.Finite,
  height: Schema.Finite,
  frameRate: Schema.Finite,
  firstFrame: Schema.Finite,
  endFrame: Schema.Finite,
  layersAt: Schema.declare(Predicate.isFunction),
})
type NativePrepared = typeof NativePrepared.Type

const decodeExports = Schema.decodeUnknownEffect(Schema.Struct({ prepareLottie: Schema.declare(Predicate.isFunction) }))
const decodeNames = Schema.decodeUnknownSync(Schema.Array(Schema.String))

const textOf = (cause: unknown) =>
  Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message) ? cause.message : String(cause)

/** A Lottie read once: what it is and how to draw it. */
export interface Lottie {
  /** Its composition's size. */
  readonly width: number
  readonly height: number
  /** Its own frames a second. */
  readonly fps: number
  /** From its in point to its out point. */
  readonly seconds: number
  /** The names of the layers it shows `seconds` after its in point, front first. */
  readonly layersAt: (seconds: number) => ReadonlyArray<string>
  /** Opaque native `PreparedLottie` instance for `SkiaRasterizer.addAnimation`. */
  readonly handle: NativePrepared
  /** What it's drawn from: its JSON as checked, then each picture's id and bytes. */
  readonly source: ReadonlyArray<Uint8Array>
}

type Prepare = (json: Uint8Array, ids: ReadonlyArray<string>, bytes: ReadonlyArray<Uint8Array>) => NativePrepared

// The addon opens once a process; what fails to open it is why the Lottie can't be read.
const velato = Native.open.pipe(
  Effect.flatMap(({ exports }) => decodeExports(exports)),
  Effect.map(({ prepareLottie }): Prepare => (json, ids, bytes) => {
    const handle: unknown = Reflect.apply(prepareLottie, undefined, [json, ids, bytes])
    // Keep the addon instance itself. A decoded copy would lose its animation.
    Schema.asserts(NativePrepared, handle)
    return handle
  }),
  Effect.mapError(
    (cause) => `Skia, which draws Lottie animations, doesn't load here (${textOf(cause)}): run corte doctor`,
  ),
)

const zip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04

const Json = Schema.fromJsonString(Schema.Unknown)
const decodeJson = Schema.decodeUnknownOption(Json)

const Animation = Schema.Struct({
  fr: Schema.Finite,
  ip: Schema.Finite,
  op: Schema.Finite,
  w: Schema.Finite,
  h: Schema.Finite,
  layers: Schema.Array(Schema.Unknown),
  assets: Schema.optionalKey(Schema.Array(Schema.Unknown)),
})
const decodeAnimation = Schema.decodeUnknownOption(Animation)

const Manifest = Schema.Struct({ animations: Schema.Array(Schema.Struct({ id: Schema.String })) })
const decodeManifest = Schema.decodeUnknownOption(Manifest)

const PictureAsset = Schema.Struct({ id: Schema.String, p: Schema.String, u: Schema.optionalKey(Schema.String) })
const decodePicture = Schema.decodeUnknownOption(PictureAsset)

const isJson = Predicate.isObject
const at = (value: unknown, key: string) => {
  const found = isJson(value) ? value[key] : undefined
  return isJson(found) ? found : undefined
}
const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : [])
const text = (value: unknown): string | undefined => (Predicate.isString(value) ? value : undefined)
const number = (value: unknown): number | undefined => (Predicate.isNumber(value) ? value : undefined)

/** A property that doesn't move and holds `value`: `{ "a": 0, "k": value }`. */
const still = (property: unknown, value: number) =>
  property === undefined || (isJson(property) && property.a !== 1 && number(property.k) === value)

// A merge in its first mode, merge, joins the paths before it into one, as a fill or stroke after it
// draws them anyway; its other modes change the shape.
const supportedShapes = new Set(["gr", "rc", "el", "sr", "sh", "fl", "st", "gf", "gs", "tr", "tm", "rp"])
const unsupportedShapes = new Map<string, LottieFeature>([
  ["mm", "merge-paths"],
  ["op", "offset-path"],
  ["pb", "pucker-bloat"],
  ["tw", "twist"],
  ["rd", "rounded-corners"],
  ["zz", "zig-zag"],
])
// Lottie's effect types velato draws: Gaussian Blur, Drop Shadow, Fill and Tint; and a group of
// expression controls, which draws nothing itself.
const drawnEffects = new Set([29, 25, 21, 20, 5])

/** What a Lottie uses that corte doesn't draw, each with the layers that use it. */
class Uses {
  readonly found = new Map<LottieFeature, Set<string>>()
  add(feature: LottieFeature, layer: string) {
    const layers = this.found.get(feature) ?? new Set()
    layers.add(layer)
    this.found.set(feature, layers)
  }
}

// An expression is a property with its script in `x`, a string, beside its value in `k`.
const usesExpressions = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(usesExpressions)
  if (!isJson(value)) return false
  if ("k" in value && Predicate.isString(value.x)) return true
  return Object.values(value).some(usesExpressions)
}

const checkShapes = (shapes: ReadonlyArray<unknown>, layer: string, uses: Uses) => {
  for (const shape of shapes) {
    if (!isJson(shape) || shape.hd === true) continue
    const kind = text(shape.ty) ?? ""
    const unsupported = unsupportedShapes.get(kind)
    if (kind === "mm" && (shape.mm === 1 || shape.mm === undefined)) continue
    if (unsupported !== undefined) uses.add(unsupported, layer)
    else if (!supportedShapes.has(kind)) uses.add("unknown-shape", layer)
    if ((kind === "fl" || kind === "gf") && shape.r === 2) uses.add("even-odd-fill", layer)
    if ((kind === "st" || kind === "gs") && list(shape.d).length > 0) uses.add("dashed-stroke", layer)
    if (kind === "tr" && at(shape, "p")?.s === true) uses.add("split-shape-position", layer)
    if (kind === "gr") checkShapes(list(shape.it), layer, uses)
  }
}

const checkMasks = (masks: ReadonlyArray<unknown>, layer: string, uses: Uses) => {
  for (const [index, mask] of masks.entries()) {
    if (!isJson(mask)) continue
    if (mask.inv === true) uses.add("inverted-mask", layer)
    // velato clips to every mask in turn: what After Effects draws for one that adds, or intersects
    // first, and then intersecting ones.
    const mode = text(mask.mode) ?? "a"
    if (index === 0 ? mode !== "a" && mode !== "i" : mode !== "i") {
      uses.add("mask-mode", layer)
    }
    if (!still(at(mask, "o"), 100)) uses.add("mask-opacity", layer)
    if (!still(at(mask, "x"), 0)) uses.add("mask-expansion", layer)
  }
}

const solidColor = (hex: string | undefined): ReadonlyArray<number> => {
  const found = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? "")
  if (found === null) return [0, 0, 0, 1]
  return [...found.slice(1, 4).map((pair) => Number.parseInt(pair, 16) / 255), 1]
}

/**
 * The layers as velato reads them, checked: a solid is its rectangle on a shape layer, a data layer
 * and a hidden one velato can't read, which draw nothing, are left out, and what corte doesn't draw
 * is added to `uses` under the layer's name, inside `scope` for a precomposition's.
 */
const checkLayers = (layers: ReadonlyArray<unknown>, scope: string, uses: Uses): ReadonlyArray<unknown> =>
  layers.flatMap((layer): ReadonlyArray<unknown> => {
    if (!isJson(layer)) return [layer]
    const kind = number(layer.ty)
    const name = `${scope}${text(layer.nm) ?? `layer ${number(layer.ind) ?? "?"}`}`
    const readable = kind !== undefined && kind >= 0 && kind <= 4
    if (kind === 15 || (!readable && layer.hd === true && layer.td !== 1)) return []
    if (kind === 5) uses.add("text-layer", name)
    else if (kind === 6) uses.add("audio-layer", name)
    else if (kind === 13) uses.add("camera-layer", name)
    else if (!readable) uses.add("unknown-shape", name)
    const transform = at(layer, "ks")
    if (layer.ddd === 1 || (transform !== undefined && ("rx" in transform || "ry" in transform || "or" in transform))) {
      uses.add("3d-layer", name)
    }
    if (usesExpressions(layer)) uses.add("expression", name)
    for (const effect of list(layer.ef)) {
      if (!isJson(effect) || effect.en === 0 || effect.en === false) continue
      if (!drawnEffects.has(number(effect.ty) ?? -1)) {
        uses.add("effect", `${name} (${text(effect.nm) ?? "an effect"})`)
      }
    }
    if (list(layer.sy).length > 0) uses.add("layer-style", name)
    if (layer.tt === 3 || layer.tt === 4) uses.add("luma-matte", name)
    if (layer.bm === 16) uses.add("add-blend", name)
    if (layer.bm === 17) uses.add("hard-mix-blend", name)
    checkMasks(list(layer.masksProperties), name, uses)
    checkShapes(list(layer.shapes), name, uses)
    if (kind !== 1) return [layer]
    const [width, height] = [number(layer.sw) ?? 0, number(layer.sh) ?? 0]
    const { sc: _color, sw: _width, sh: _height, ...rest } = layer
    return [
      {
        ...rest,
        ty: 4,
        shapes: [
          { ty: "rc", p: { a: 0, k: [width / 2, height / 2] }, s: { a: 0, k: [width, height] }, r: { a: 0, k: 0 } },
          { ty: "fl", c: { a: 0, k: solidColor(text(layer.sc)) }, o: { a: 0, k: 100 }, r: 1 },
        ],
      },
    ]
  })

type Problem = Pick<UnreadableLottieError, "kind" | "detail">
const problem = (kind: Problem["kind"], detail: string) => Effect.fail<Problem>({ kind, detail })

/** The animation a dotLottie archive holds, and its files by name, its pictures among them. */
const unpack = (bytes: Uint8Array) =>
  Effect.gen(function* () {
    const files = yield* Effect.try({
      try: () => unzipSync(bytes),
      catch: (cause): Problem => ({ kind: "unreadable", detail: `it isn't a ZIP archive (${textOf(cause)})` }),
    })
    const manifest = files["manifest.json"]
    const read =
      manifest === undefined ? Option.none() : decodeJson(strFromU8(manifest)).pipe(Option.flatMap(decodeManifest))
    if (Option.isNone(read)) {
      return yield* problem("unreadable", "it's a ZIP archive without a dotLottie manifest.json")
    }
    const ids = read.value.animations.map(({ id }) => id)
    const [id, ...others] = ids
    if (id === undefined) return yield* problem("unreadable", "its manifest.json lists no animation")
    if (others.length > 0) {
      return yield* problem(
        "several",
        `it holds ${ids.length} animations, ${ids.map((name) => `"${name}"`).join(", ")}: export the one the film plays as its own file`,
      )
    }
    const json = files[`a/${id}.json`] ?? files[`animations/${id}.json`]
    if (json === undefined) {
      return yield* problem("unreadable", `its manifest.json names "${id}", which it doesn't hold`)
    }
    return { json: strFromU8(json), files }
  })

/**
 * Reads the Lottie at `path`, its bytes `bytes`, for the asset `asset`. Its pictures come from the
 * file, as data, from a dotLottie archive, or from the files beside a JSON; one on the web is refused.
 */
export const read = Effect.fnUntraced(function* (asset: string, path: string, bytes: Uint8Array) {
  const fs = yield* FileSystem.FileSystem
  const paths = yield* Path.Path
  const failed = ({ kind, detail }: Problem) => new UnreadableLottieError({ asset, path, kind, detail })
  const archive = zip(bytes) ? yield* unpack(bytes).pipe(Effect.mapError(failed)) : undefined
  const parsed = decodeJson(archive?.json ?? new TextDecoder().decode(bytes))
  const animation = Option.flatMap(parsed, decodeAnimation)
  if (Option.isNone(parsed) || Option.isNone(animation) || !isJson(parsed.value)) {
    return yield* failed({
      kind: "unreadable",
      detail: "it isn't a Lottie: a JSON object with its frame rate, in and out points, size and layers",
    })
  }
  const { layers, assets = [] } = animation.value
  const uses = new Uses()
  const checked = {
    ...parsed.value,
    layers: checkLayers(layers, "", uses),
    assets: assets.map((entry) => {
      if (!isJson(entry) || !Array.isArray(entry.layers)) return entry
      return {
        ...entry,
        layers: checkLayers(entry.layers, `${text(entry.nm) ?? text(entry.id) ?? "a precomposition"} › `, uses),
      }
    }),
  }
  const features = [...uses.found].flatMap(([feature, names]) => {
    const [first, ...rest] = [...names]
    return first === undefined ? [] : [{ feature, layers: [first, ...rest] as const }]
  })
  const [first, ...rest] = features
  if (first !== undefined) return yield* new UnsupportedLottieError({ asset, path, features: [first, ...rest] })
  // Its pictures, by the id its image layers name them by.
  const ids: Array<string> = []
  const pictures: Array<Uint8Array> = []
  for (const entry of assets) {
    const picture = decodePicture(entry)
    if (Option.isNone(picture) || (isJson(entry) && Array.isArray(entry.layers))) continue
    const { id, p, u = "" } = picture.value
    ids.push(id)
    if (p.startsWith("data:")) {
      const decoded = Base64.decode(p.slice(p.indexOf(",") + 1))
      if (Result.isFailure(decoded)) {
        return yield* failed({ kind: "unreadable", detail: `its picture "${id}" isn't Base64 data` })
      }
      pictures.push(decoded.success)
      continue
    }
    const location = `${u}${p}`
    if (/^[a-z][a-z0-9+.-]*:/i.test(location)) {
      return yield* failed({
        kind: "linked",
        detail: `its picture "${id}" is at ${location}, which a film doesn't fetch: embed it in the Lottie, or keep it beside the file`,
      })
    }
    if (archive !== undefined) {
      const inside = location.replace(/^\/+/, "")
      const found = archive.files[inside] ?? archive.files[`i/${p}`] ?? archive.files[`images/${p}`]
      if (found === undefined) {
        return yield* failed({ kind: "unreadable", detail: `its picture "${id}", ${inside}, isn't in the archive` })
      }
      pictures.push(found)
      continue
    }
    const beside = paths.join(paths.dirname(path), location)
    pictures.push(
      yield* fs
        .readFile(beside)
        .pipe(Effect.mapError(() => failed({ kind: "unreadable", detail: `its picture "${id}" isn't at ${beside}` }))),
    )
  }
  const prepare = yield* velato.pipe(Effect.mapError((detail) => failed({ kind: "unreadable", detail })))
  const json = new TextEncoder().encode(JSON.stringify(checked))
  const handle = yield* Effect.try({
    try: () => prepare(json, ids, pictures),
    catch: (cause) => failed({ kind: "unreadable", detail: `velato can't read it (${textOf(cause)})` }),
  })
  const { width, height, frameRate, firstFrame, endFrame } = handle
  const lottie: Lottie = {
    width,
    height,
    fps: frameRate,
    seconds: (endFrame - firstFrame) / frameRate,
    layersAt: (seconds) => decodeNames(Reflect.apply(handle.layersAt, handle, [seconds])),
    handle,
    source: [json, ...ids.flatMap((id, index) => [new TextEncoder().encode(id), pictures[index] ?? new Uint8Array()])],
  }
  return lottie
})
