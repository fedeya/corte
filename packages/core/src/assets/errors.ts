import * as Schema from "effect/Schema"
import { FrameIndex } from "../time/frame-index.ts"

const assetKinds = {
  font: "Font",
  image: "Image",
  video: "Video",
  source: "Source of pixels",
  filter: "Filter",
} as const

/**
 * A frame names a font, image, video, source of pixels or filter its film never declared.
 *
 * @category errors
 */
export class MissingAsset extends Schema.TaggedError<MissingAsset>("corte/Rasterizer/MissingAsset")("MissingAsset", {
  kind: Schema.Literals(["font", "image", "video", "source", "filter"]),
  /** The key it was asked for by, which the film's assets don't declare. */
  key: Schema.String,
}) {
  override get message(): string {
    const declared = `${assetKinds[this.kind]} "${this.key}" is not declared in the film's assets`
    return this.kind === "filter" || this.kind === "source"
      ? `${assetKinds[this.kind]} "${this.key}" is missing: pass its definition in the sources list of Assets.load for a raw scene`
      : declared
  }
}

/**
 * Text without an explicit font when the film has no default face available.
 * Drawing a frame fails with it, and a render, a strip or `corte frame` adds the frame.
 *
 * @category errors
 */
export class TextWithoutFontError extends Schema.TaggedError<TextWithoutFontError>(
  "corte/Rasterizer/TextWithoutFontError",
)("TextWithoutFontError", {
  /** Where the text is in the frame, as `corte inspect` prints the frame. */
  node: Schema.String,
  /** What it says. */
  text: Schema.String,
  /** The frame it happened in, once a render, a strip or `corte frame` knows it. */
  frame: Schema.optionalKey(FrameIndex),
  /** Why the provider could not load the default face. */
  unavailable: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    const said = JSON.stringify(this.text.length > 40 ? `${this.text.slice(0, 39)}…` : this.text)
    const where = this.frame === undefined ? "" : ` in frame ${this.frame}`
    const why = this.unavailable === undefined ? "Set defaultFont on Film.make" : this.unavailable
    return `Text ${said} at ${this.node}${where} has no font. ${why} or pass a font to .style({ font })`
  }

  /** The same error, naming the frame it happened in. */
  inFrame(frame: FrameIndex): TextWithoutFontError {
    const { node, text, unavailable } = this
    return new TextWithoutFontError({ node, text, frame, ...(unavailable === undefined ? {} : { unavailable }) })
  }
}
