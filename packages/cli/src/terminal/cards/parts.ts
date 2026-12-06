import * as Schema from "effect/Schema"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"

// What cards are made of: the header, a file written, a picture in its viewfinder, a level.

const { palette } = Screen
const { done } = Tui.marks

/** A file a command wrote: as a person reads it, as a link a terminal opens, and how big it is. */
export const Written = Schema.Struct({ shown: Schema.String, url: Schema.String, size: Schema.optional(Schema.Finite) })

/** A PNG and its size in pixels. */
export const Png = Schema.Struct({ png: Schema.Uint8Array, width: Schema.Int, height: Schema.Int })

/** Something that spans frames: a shot, an overlay, a sound or a line. */
export const Span = Schema.Struct({ startFrame: Schema.Int, endFrame: Schema.Int, label: Schema.String })
export type Span = typeof Span.Type

export const Warning = Schema.Struct({ frame: Schema.Int, message: Schema.String })

/**
 * A level in decibels, infinite where silence makes it so: a silent mix is `"-Infinity"`, a voice too
 * quiet to measure stands `"-Infinity"` over what's under it, and one with nothing under it `"Infinity"`.
 */
export const Decibels = Schema.Union([Schema.Finite, Schema.Literals(["-Infinity", "Infinity"])])
export type Decibels = typeof Decibels.Type

/** corte's badge, the command and what it works on, and on the right what it is. */
export const header = <M>(h: Tui.H<M>, width: number, command: string, subject: string, meta = "") =>
  h.box
    .style({ flexDirection: "row", justifyContent: "space-between", width })
    .children(
      Tui.line(h).children(
        ...Tui.badge(h),
        " ",
        Tui.dim(h, command),
        " ",
        Tui.value(h, Screen.fit(subject, Math.max(8, width - meta.length - 14))),
      ),
      Tui.line(h).children(Tui.dim(h, meta)),
    )

/** What a command wrote: a file, as a link, and how big it is. */
export const wrote = <M>(h: Tui.H<M>, written: typeof Written.Type, width: number) => {
  const lead = [done(h), " ", Tui.strong(h, palette.white, "wrote"), " "]
  const link = (row: string) => h.a.href(written.url).children(h.b.children(...Tui.glow(h, row)))
  const size = written.size === undefined ? "" : `  ${Screen.bytes(written.size)}`
  // A long path is broken where a row ends, rather than cut: it says where the file is.
  if (Screen.characters(`${written.shown}${size}`).length <= width - 8) {
    return [Tui.line(h).children(...lead, link(written.shown), size === "" ? null : Tui.dim(h, size))]
  }
  return [
    ...Tui.wrapped(h, width, lead, 8, written.shown, link),
    ...(size === "" ? [] : [Tui.line(h).children(" ".repeat(6), Tui.dim(h, size))]),
  ]
}

/** A PNG in a viewfinder's corner marks, as big as fits. */
export const framed = <M>(h: Tui.H<M>, picture: typeof Png.Type, columns: number, rows: number) => {
  const fits = Tui.fitting(picture.width, picture.height, columns, rows)
  const marks = Tui.viewfinder(h, fits.columns)
  return h.box
    .style({ flexDirection: "column" })
    .children(
      marks.top,
      h.box
        .style({ paddingLeft: 2 })
        .children(h.picture.style({ source: picture.png, fit: "fit", width: fits.columns, height: fits.rows })),
      marks.bottom,
    )
}
