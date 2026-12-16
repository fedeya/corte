import * as Arr from "effect/Array"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import { type AssetId, FileSource } from "./files.ts"
import { type Font, FontFile, sameOrigin } from "./fonts.ts"

export const ImageFileTypeId = "~corte/Assets/ImageFile"

/**
 * A point of a picture, in its own pixels (an SVG's in the units of its size), and which way it
 * faces there: `angle` in degrees, clockwise from the picture's right, 0 by default, so up is -90.
 * Declare them once for an image with `Assets.image(name, file, { points })`.
 *
 * @category models
 */
export const ImagePoint = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  angle: Schema.optionalKey(Schema.Finite),
})
export type ImagePoint = typeof ImagePoint.Type
export const SvgFonts = Symbol.for("corte/Assets/SvgFonts")

/**
 * An image file a film draws. Its name identifies the file and, for an SVG, the ordered
 * list of fonts supplied with it. It's loaded on first use by a view or the timeline. Use this Schema for a view’s props and
 * draw the file with `h.image.source(Logo)`.
 *
 * @category models
 */
export const ImageFile = Schema.Struct({
  [ImageFileTypeId]: Schema.Literal(ImageFileTypeId),
  name: Schema.String,
  file: FileSource,
  /** When present, the SVG resolves text exclusively from these faces, default first. */
  fonts: Schema.optionalKey(Schema.NonEmptyArray(FontFile)),
  /** The points of the picture, by name, in its own pixels. */
  points: Schema.optionalKey(Schema.Record(Schema.NonEmptyString, ImagePoint)),
})
/**
 * An image file, and the names of the points it declares: `ImageFile<"crown">` is one with at
 * least a `crown`. `Video.ref(id, image)` reads them by those names.
 */
export type ImageFile<Points extends string = string> = Omit<typeof ImageFile.Type, "points"> &
  ([Points] extends [never]
    ? { readonly points?: { readonly [name: string]: ImagePoint } }
    : string extends Points
      ? { readonly points?: { readonly [name: string]: ImagePoint } }
      : { readonly points: { readonly [Name in Points]: ImagePoint } })

/**
 * Whether a value is an `Assets.ImageFile`.
 *
 * @category guards
 */
export const isImageFile = Schema.is(ImageFile)

/**
 * An image file, a PNG, JPEG, WebP, GIF or SVG, for a film to draw. An SVG, a logo or an
 * icon, is drawn as vectors, sharp at any size. For SVG text, pass `{ fonts: [Brand, Body] }`
 * to give that image its own families, default first. Omit or leave empty to inherit the film's
 * default and fallback faces. Raster images ignore this option. An SVG linking to a picture
 * outside it fails to load with `UnsupportedSvgError`. Make it once, as a value,
 * and draw it with `h.image.source(Logo)`. To read its size in the timeline use
 * `yield* Assets.info(Logo)`. The film opens the file on first use, even when the first frame
 * you draw is halfway through a shot. Its name uses letters, digits, `_` and `-`. Within a film,
 * one name identifies one file and one SVG font list. Give two versions of the same logo
 * different names. A conflict fails with `UndeclaredAssetError`.
 *
 * `points` names the places on the picture other drawings meet, in its own pixels, measured once
 * for the file: where a hat sits, where a wrist ends, with the way each faces (`angle`, degrees
 * clockwise from the picture's right). `Video.ref(id, image).point("crown")` reads one wherever the
 * image is drawn, through its fit, its transforms and any camera, and a drawing pinned there with
 * `inherit` turns and scales with it. Each drawing of the value carries its points: two values
 * with the same name may declare different ones.
 *
 * The same value paints a 3D surface, as a material's `texture` or `normalMap`, and an HDR or
 * an EXR, light brighter than white, is a 3D sky's panorama. A format where it can't go fails
 * with `ImageUseError`, which says where it goes: an SVG on a surface, an HDR drawn flat.
 *
 * ```ts
 * import { Assets, Film, Video } from "corte-video"
 * import { Effect } from "effect"
 *
 * const Logo = Assets.image("Logo", new URL("./logo.png", import.meta.url))
 *
 * const Card = Video.view({
 *   name: "Card",
 *   view: (h) =>
 *     h.image
 *       .source(Logo)
 *       .geometry({ align: "center", width: 600, height: 600 })
 *       .style({ fit: "contain" }),
 * })
 *
 * export default Film.make({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   timeline: () => Film.shot(Card, Effect.sleep("2 seconds")),
 * }).pipe(Film.entry)
 * ```
 *
 * @category constructors
 */
export function image(
  name: string,
  file: string | URL,
  options?: { readonly fonts?: ReadonlyArray<FontFile> | undefined; readonly points?: undefined },
): ImageFile<never>
export function image<const Points extends string>(
  name: string,
  file: string | URL,
  options: {
    readonly fonts?: ReadonlyArray<FontFile> | undefined
    readonly points: { readonly [Name in Points]: ImagePoint }
  },
): ImageFile<Points>
export function image(
  name: string,
  file: string | URL,
  options?: {
    readonly fonts?: ReadonlyArray<FontFile> | undefined
    readonly points?: { readonly [name: string]: ImagePoint } | undefined
  },
): ImageFile {
  return {
    [ImageFileTypeId]: ImageFileTypeId,
    name,
    file,
    ...(options?.fonts !== undefined && Arr.isReadonlyArrayNonEmpty(options.fonts) ? { fonts: options.fonts } : {}),
    ...(options?.points === undefined ? {} : { points: options.points }),
  }
}

/**
 * The formats a declared image may have, by MIME type.
 *
 * @category models
 */
export type ImageType = RasterType | "image/svg+xml" | LightType

/**
 * The formats of a picture of light, brighter than white where the place was: a Radiance HDR or
 * an OpenEXR, by MIME type.
 *
 * @category models
 */
export type LightType = "image/vnd.radiance" | "image/x-exr"

/**
 * The formats of an image made of pixels, by MIME type.
 *
 * @category models
 */
export type RasterType = "image/png" | "image/jpeg" | "image/webp" | "image/gif"

/**
 * A declared image, read: its id, the file it was read from, its format, its size and its bytes. A
 * raster's size is in pixels. An SVG's is its root's `width` and `height`, or its viewBox's, in its
 * own units: a 24 by 24 icon is drawn as big as the box it's given.
 *
 * @category models
 */
export type Image = RasterImage | VectorImage | LightImage

interface ImageFields {
  readonly id: AssetId
  /** The file it was read from, as declared: its path or URL. None for a picture made in memory. */
  readonly from?: string
  readonly width: number
  readonly height: number
  readonly bytes: Uint8Array
}

/**
 * An image made of pixels: a PNG, JPEG, WebP or GIF.
 *
 * @category models
 */
export interface RasterImage extends ImageFields {
  readonly type: RasterType
}

/**
 * A picture of light: an HDR or an EXR, as HDRI sites give panoramas. A 3D world's sky reads its
 * file. It holds no bytes here, as no flat element draws it.
 *
 * @category models
 */
export interface LightImage extends Omit<ImageFields, "bytes"> {
  readonly type: LightType
}

/** Whether a format holds light brighter than white. */
export const isLight = (type: ImageType): type is LightType => type === "image/vnd.radiance" || type === "image/x-exr"

export const VectorImageTypeId = Symbol.for("corte-video/Assets/VectorImage")

/**
 * Whether `u` is a loaded `VectorImage` prepared by `Assets.load`.
 *
 * @category guards
 */
export const isVectorImage = (u: unknown): u is VectorImage => Predicate.hasProperty(u, VectorImageTypeId)

/**
 * An SVG image, parsed once by `Assets.load` and prepared as reusable vector artwork.
 *
 * @category models
 */
export interface VectorImage extends Omit<ImageFields, "from"> {
  readonly [VectorImageTypeId]: typeof VectorImageTypeId
  /** The file it was read from, as declared: its path or URL. */
  readonly from: string
  readonly type: "image/svg+xml"
  /** The faces available to this SVG, in order, including the aliases it uses. */
  readonly fonts: ReadonlyArray<Font>
  /** @internal Compare the requested faces even when the image was passed through shot props. */
  readonly [SvgFonts]: ReadonlyArray<FontFile>
  /**
   * The font families its text asks for that are neither the name of one of the SVG's fonts
   * nor a face of one, which it draws in the default font instead: `corte check` names them. A
   * family a font is named by is drawn in that font: `GoogleFonts.Arimo({ name: "Arial" })` draws a
   * logo's Arial in Arimo, which has its metrics.
   */
  readonly missingFonts: ReadonlyArray<string>
}

/**
 * What loading an image file read: its size in pixels. A Schema, for the props of a view drawn by it.
 *
 * @category models
 */
export const ImageInfo = Schema.Struct({ width: Schema.Int, height: Schema.Int })
export type ImageInfo = typeof ImageInfo.Type

export interface ImageFonts {
  readonly [SvgFonts]?: ReadonlyArray<FontFile>
}

export const sameImageFonts = (image: ImageFonts & { readonly id: string }, file: ImageFile) => {
  const held = image[SvgFonts]
  if (held === undefined) return true
  const requested = file.fonts ?? []
  return (
    held.length === requested.length &&
    held.every((face, i) => {
      const other = requested[i]
      return other !== undefined && face.name === other.name && sameOrigin(face.origin, other.origin)
    })
  )
}

// Enumerable so a shallow copy of a loaded image keeps its native Skia picture.
export const Prepared = Symbol.for("corte-video/internal/Vector/prepared")

/**
 * An SVG image draws text without an available font. Give it a font or export its text as paths.
 * `asset` is the image, `path` its file.
 *
 * @category errors
 */
export class NoFontsError extends Schema.TaggedError<NoFontsError>("corte/Assets/NoFontsError")("NoFontsError", {
  asset: Schema.String,
  path: Schema.String,
}) {
  override get message(): string {
    return `The SVG "${this.asset}" (${this.path}) draws text, and there is no font to set it in. Give Assets.image a fonts list or export the text as paths`
  }
}

/**
 * A declared image isn't a PNG, JPEG, WebP, GIF or SVG, nor an HDR or EXR panorama.
 *
 * @category errors
 */
export class NotAnImageError extends Schema.TaggedError<NotAnImageError>("corte/Assets/NotAnImageError")(
  "NotAnImageError",
  { asset: Schema.String, path: Schema.String },
) {
  override get message(): string {
    return `Image "${this.asset}" must be a PNG, JPEG, WebP, GIF or SVG, or an HDR or EXR panorama for a 3D sky: ${this.path}`
  }
}

/**
 * A declared image was used where its format can't go. `use` is where: drawn flat by `h.image`
 * (`image`), laid on a 3D surface (`texture`, `normalMap`), or all round a 3D world (`panorama`).
 * An HDR or an EXR holds light brighter than white, which only a sky's panorama keeps. An SVG has
 * no pixels of its own for a surface or a sky.
 *
 * @category errors
 */
export class ImageUseError extends Schema.TaggedError<ImageUseError>("corte/Assets/ImageUseError")("ImageUseError", {
  asset: Schema.String,
  type: Schema.Literals(["image/svg+xml", "image/vnd.radiance", "image/x-exr"]),
  use: Schema.Literals(["image", "texture", "normalMap", "panorama"]),
}) {
  override get message(): string {
    if (this.type === "image/svg+xml") {
      return `Image "${this.asset}" is an SVG, which has no pixels of its own for a 3D ${this.use === "panorama" ? "sky" : "surface"}: draw it with h.image inside Video.texture({ width, height }, …) and paint the surface with that, or export it as a PNG`
    }
    const format = this.type === "image/x-exr" ? "EXR" : "HDR"
    return this.use === "image"
      ? `Image "${this.asset}" is an ${format}, light for a 3D sky that h.image can't draw: give it to a world's sky as its panorama, or export it as a PNG`
      : `Image "${this.asset}" is an ${format}, which holds light brighter than white and would clip as a ${this.use === "normalMap" ? "normal map" : "texture"}: give it to a world's sky as its panorama, or export it as a PNG`
  }
}

/**
 * A declared SVG a film can't draw. `kind` says what kind of problem: usvg can't read it or a
 * picture in it (`unreadable`), it links to a picture outside it, which a film doesn't fetch
 * (`linked`), it has what a film doesn't draw, such as a `<foreignObject>` (`unsupported`), usvg
 * would draw nothing of what it has (`dropped`), or it has no size (`sizeless`). `detail` says what
 * it is and what to change.
 *
 * @category errors
 */
export class UnsupportedSvgError extends Schema.TaggedError<UnsupportedSvgError>("corte/Assets/UnsupportedSvgError")(
  "UnsupportedSvgError",
  {
    asset: Schema.String,
    path: Schema.String,
    kind: Schema.Literals(["unreadable", "linked", "unsupported", "dropped", "sizeless"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `The SVG "${this.asset}" can't be drawn: ${this.detail}: ${this.path}`
  }
}
