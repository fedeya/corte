import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"

// A region of a picture as corte's commands take it: `corte find --region`, `corte frame --focus`,
// `corte strip --focus`. It's written as ImageMagick and X11 write geometry, width x height + x + y,
// so it can't be mistaken for the edges corte reports boxes by: `560x420+0+340` is 560 pixels wide
// and 420 high, from x 0 and y 340. Read, it's a box by its edges, as every box corte reports is.

/** A region by its edges, in a picture's pixels: from its left and top to its right and bottom. */
export const Region = Schema.Struct({
  left: Schema.Finite,
  top: Schema.Finite,
  right: Schema.Finite,
  bottom: Schema.Finite,
})
export type Region = typeof Region.Type

const number = String.raw`\d+(?:\.\d+)?`
const geometry = new RegExp(String.raw`^(${number})[x×](${number})([+-]${number})([+-]${number})$`)

/** How a region is written, with an example, for an error to say. */
export const written =
  "width x height + x + y in the picture's pixels, 560x420+0+340 (560 wide and 420 high, from x 0 and y 340)"

/** A region as the commands take it: `560x420+0+340`. */
export const print = ({ left, top, right, bottom }: Region) => {
  const signed = (value: number) => (value < 0 ? String(value) : `+${value}`)
  return `${right - left}x${bottom - top}${signed(left)}${signed(top)}`
}

const parse = (text: string): Region => {
  const [, width = "0", height = "0", x = "0", y = "0"] = geometry.exec(text.trim()) ?? []
  const left = Number(x)
  const top = Number(y)
  return { left, top, right: left + Number(width), bottom: top + Number(height) }
}

/** What's wrong with `text` as a region, or nothing. */
export const problem = (text: string): string | undefined => {
  const found = geometry.exec(text.trim())
  if (found === null) return `A region is ${written}; got "${text}"`
  return Number(found[1]) > 0 && Number(found[2]) > 0
    ? undefined
    : `The region ${text} is empty: give it a width and a height`
}

/** A region, `560x420+0+340`, read as its edges. */
export const RegionText = Schema.String.check(Schema.makeFilter((text) => problem(text) ?? true)).pipe(
  Schema.decodeTo(Region, SchemaTransformation.transform({ decode: parse, encode: print })),
)

/**
 * FFmpeg's filter that cuts `region` out of a picture: exactly, to the pixel, though a video's color
 * is often stored at half its size, which would otherwise round an odd edge down and shift the cut.
 */
export const ffmpegCrop = (region: Region) =>
  `crop=${Math.round(region.right - region.left)}:${Math.round(region.bottom - region.top)}:${Math.round(region.left)}:${Math.round(region.top)}:exact=1`

/** Whether `text` is written as a region rather than as names, which start with a letter. */
export const looksLikeOne = (text: string) => /^\s*[\d+-]/.test(text)
