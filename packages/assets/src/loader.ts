import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import { type AssetId, AssetUnreadableError, location, pathOf } from "./files.ts"
import type { ReadNames } from "./font-files.ts"
import type { Font, FontFile } from "./fonts.ts"
import {
  type ImageFile,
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

const imageType = (bytes: Uint8Array): RasterType | undefined => {
  const starts = (...signature: ReadonlyArray<number>) => signature.every((byte, index) => bytes[index] === byte)
  const ascii = (at: number, text: string) =>
    new TextEncoder().encode(text).every((byte, index) => bytes[at + index] === byte)
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png"
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg"
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif"
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp"
  return undefined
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
