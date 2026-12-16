import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import { type AssetId, AssetUnreadableError, location, pathOf } from "./files.ts"
import type { ReadNames } from "./font-files.ts"
import type { Font, FontFile } from "./fonts.ts"
import {
  type ImageFile,
  isLight,
  type LightImage,
  type LightType,
  NoFontsError,
  NotAnImageError,
  Prepared,
  type RasterImage,
  type RasterType,
  SvgFonts,
  UnsupportedSvgError,
  type VectorImage,
  VectorImageTypeId,
} from "./images.ts"

// Loading a local file needs neither the remote client nor the generated family catalog.
export const provider = Effect.promise(() => import("./provider.ts"))
const formats = Effect.promise(() => import("./font-files.ts"))

/** The declared path for diagnostics, and the single face to hand to the renderer. */
export const readFont = Effect.fnUntraced(function* ({ name, origin }: FontFile, readNames: ReadNames) {
  const fs = yield* FileSystem.FileSystem
  const unreadable = (path: string) => (cause: unknown) =>
    new AssetUnreadableError({ kind: "font", asset: name, path, cause })
  const source =
    origin._tag === "File"
      ? yield* pathOf(origin.file).pipe(Effect.mapError(unreadable(String(origin.file))))
      : yield* (yield* provider).resolve(name, origin)
  const data = yield* fs.readFile(source).pipe(Effect.mapError(unreadable(source)))
  const face = origin._tag === "File" ? origin.face : undefined
  const { prepare } = yield* formats
  const { path, bytes } = yield* prepare(name, source, data, face, readNames)
  return { source, path, bytes }
})

const imageType = (bytes: Uint8Array): RasterType | LightType | undefined => {
  const starts = (...signature: ReadonlyArray<number>) => signature.every((byte, index) => bytes[index] === byte)
  const ascii = (at: number, text: string) =>
    new TextEncoder().encode(text).every((byte, index) => bytes[at + index] === byte)
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png"
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg"
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif"
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp"
  if (ascii(0, "#?RADIANCE") || ascii(0, "#?RGBE")) return "image/vnd.radiance"
  if (starts(0x76, 0x2f, 0x31, 0x01)) return "image/x-exr"
  return undefined
}

// A Radiance picture's size is the line after its header's blank one, its rows first as
// FFmpeg reads them: "-Y 1024 +X 2048".
const radianceSize = (bytes: Uint8Array) => {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096))
  const found = /\n\n[-+]Y (\d+) [-+]X (\d+)\n/.exec(head)
  return found === null ? undefined : { width: Number(found[2]), height: Number(found[1]) }
}
// An OpenEXR's header is a list of attributes, each a name, a type and a size before its value.
// Its `dataWindow` holds the corners of the pixels it has, both included.
const exrSize = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const text = (at: number) => {
    const end = bytes.indexOf(0, at)
    return end < 0 ? undefined : { value: new TextDecoder("latin1").decode(bytes.subarray(at, end)), next: end + 1 }
  }
  let at = 8
  while (at < bytes.length) {
    const name = text(at)
    if (name === undefined || name.value === "") return undefined
    const type = text(name.next)
    if (type === undefined || type.next + 4 > bytes.length) return undefined
    const size = view.getInt32(type.next, true)
    const value = type.next + 4
    if (name.value === "dataWindow" && type.value === "box2i" && value + 16 <= bytes.length) {
      const [left, top, right, bottom] = [0, 4, 8, 12].map((offset) => view.getInt32(value + offset, true))
      if (left === undefined || top === undefined || right === undefined || bottom === undefined) return undefined
      return { width: right - left + 1, height: bottom - top + 1 }
    }
    at = value + size
  }
  return undefined
}
const lightSize = (bytes: Uint8Array, type: LightType) => {
  const size = type === "image/x-exr" ? exrSize(bytes) : radianceSize(bytes)
  return size !== undefined && size.width > 0 && size.height > 0 ? size : undefined
}

const svg = Effect.promise(() => import("./svg.ts"))
const raster = Effect.promise(() => import("image-size"))

/** Read one picture. Only SVGs need the film's fonts or a native picture. */
export const readImage = Effect.fnUntraced(function* <E, R>(
  id: AssetId,
  file: ImageFile,
  defaults: ReadonlyArray<Font>,
  resolveFonts: (fonts: ReadonlyArray<FontFile>) => Effect.Effect<ReadonlyArray<Font>, E, R>,
) {
  const fs = yield* FileSystem.FileSystem
  const unreadable = (path: string) => (cause: unknown) =>
    new AssetUnreadableError({ kind: "image", asset: id, path, cause })
  const path = yield* pathOf(file.file).pipe(Effect.mapError(unreadable(String(file.file))))
  const bytes = yield* fs.readFile(path).pipe(Effect.mapError(unreadable(path)))
  const source = { id, ...location(file.file), bytes }
  const type = imageType(bytes)
  const invalid = new NotAnImageError({ asset: id, path })
  // Light for a sky is read by the world that shows it: its file is named here, with its size.
  if (type !== undefined && isLight(type)) {
    const size = lightSize(bytes, type)
    if (size === undefined) return yield* invalid
    const image: LightImage = { id, ...location(file.file), type, ...size }
    return image
  }
  if (type !== undefined) {
    const { imageSize } = yield* raster
    const { width, height } = yield* Effect.try({ try: () => imageSize(bytes), catch: () => invalid })
    const image: RasterImage = { ...source, type, width, height }
    return image
  }
  const { svgText, read } = yield* svg
  const text = svgText(bytes)
  if (text === undefined) return yield* invalid
  const fonts = file.fonts === undefined ? defaults : yield* resolveFonts(file.fonts)
  const { handle, width, height, missingFonts } = yield* read(text, fonts).pipe(
    Effect.mapError(({ kind, detail }) =>
      kind === "fontless"
        ? new NoFontsError({ asset: id, path })
        : new UnsupportedSvgError({ asset: id, path, kind, detail }),
    ),
  )
  const image: VectorImage = {
    ...source,
    [VectorImageTypeId]: VectorImageTypeId,
    [SvgFonts]: file.fonts ?? [],
    type: "image/svg+xml",
    fonts,
    width,
    height,
    missingFonts,
  }
  return { ...image, [Prepared]: handle }
})

// A still image or a font needs neither the stream reader nor a video cursor.
export const media = Effect.promise(() => import("./media.ts"))
export const video = Effect.promise(() => import("./video.ts"))
// A Lottie needs neither, and its reader brings the ZIP reader a dotLottie is opened with.
export const lottie = Effect.promise(() => import("./lottie.ts"))
