import { FontFile } from "@corte/core/Assets"

export type GoogleFace = Omit<Extract<FontFile["origin"], { readonly _tag: "Google" }>, "_tag">

/** The name a Google face goes by unless given one: `Inter`, `Inter 700`, `Inter 700 italic`. */
const googleName = ({ family, weight, style }: GoogleFace): string =>
  [family, ...(weight === 400 ? [] : [String(weight)]), ...(style === "italic" ? ["italic"] : [])].join(" ")

// What every function of `corte-video/GoogleFonts` is: a Google Fonts family, whose call makes one of its
// faces. The family's weights, upright and italic, are its type, so a face it lacks doesn't compile.

/** A face of a family: a weight it has, upright or italic, and the name it goes by. */
export type Options<Upright extends number, Italic extends number> = (
  | (Weight<Upright> & { readonly style?: "normal" | undefined })
  | ([Italic] extends [never] ? never : Weight<Italic> & { readonly style: "italic" })
) & {
  /**
   * The name frames and SVGs know the face by: `Inter`, `Inter 700` or `Inter 700 italic` unless
   * given. Name it as an imported SVG's text does to set that text in it: `{ name: "Arial" }`.
   */
  readonly name?: string | undefined
}

// Weight 400 is the default, where the family has it.
type Weight<W extends number> = 400 extends W ? { readonly weight?: W | undefined } : { readonly weight: W }

/** The arguments of a family's call: its face's options, which a family without a 400 can't leave out. */
export type Arguments<Upright extends number, Italic extends number> = 400 extends Upright
  ? [options?: Options<Upright, Italic>]
  : [options: Options<Upright, Italic>]

/** A Google Fonts family: call it for one of its faces, an `Assets.FontFile`. */
export type Family<Upright extends number, Italic extends number> = (...options: Arguments<Upright, Italic>) => FontFile

export const family =
  <Upright extends number, Italic extends number = never>(name: string): Family<Upright, Italic> =>
  (...[options]: Arguments<Upright, Italic>) => {
    const face: GoogleFace = { family: name, weight: options?.weight ?? 400, style: options?.style ?? "normal" }
    return FontFile.make({ name: options?.name ?? googleName(face), origin: { _tag: "Google", ...face } })
  }
