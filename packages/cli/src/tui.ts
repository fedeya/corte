import * as OT from "@opentui/core"
import * as OpenTui from "@effect/ui-opentui/OpenTui"
import * as Component from "effect/ui/Component"
import type * as View from "effect/ui/View"
import * as Screen from "./screen.ts"

// What corte draws at a terminal is Effect UI on OpenTUI: the footer a command shows while it
// works, and the card it leaves. This is the vocabulary they're written in, OpenTUI's elements and
// two for pictures, and the view functions they share.

/**
 * A frame's pixels drawn in half blocks, two pixels to a cell, top and bottom: cheap enough to
 * draw a dozen times a second, as the footer of a render does with the frame just drawn.
 */
export class PixelsRenderable extends OT.Renderable {
  private shown: Screen.Picture | undefined

  constructor(ctx: OT.RenderContext, options: PixelsOptions) {
    super(ctx, options)
    this.shown = options.picture
  }

  get picture(): Screen.Picture | undefined {
    return this.shown
  }

  set picture(picture: Screen.Picture | undefined) {
    this.shown = picture
    this.requestRender()
  }

  protected override renderSelf(buffer: OT.OptimizedBuffer): void {
    const columns = Math.trunc(this.width)
    const rows = Math.trunc(this.height)
    if (columns <= 0 || rows <= 0) return
    const colours = this.shown === undefined ? undefined : Screen.cells(this.shown, columns, rows)
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        // Without a picture yet, a dark weave, as a monitor with no signal.
        const top = colours?.[row * 2 * columns + column] ?? (((column + row) & 1) === 0 ? 0x15_17_1b : 0x10_12_15)
        const bottom = colours?.[(row * 2 + 1) * columns + column] ?? top
        buffer.setCell(this.screenX + column, this.screenY + row, "▀", rgba(top), rgba(bottom))
      }
    }
  }
}

/** What a `pixels` element takes: its size and place, and the picture. */
export interface PixelsOptions extends OT.RenderableOptions<PixelsRenderable> {
  readonly picture?: Screen.Picture | undefined
}

const rgba = (color: Screen.Rgb) => OT.RGBA.fromInts(Screen.red(color), Screen.green(color), Screen.blue(color), 255)

/** OpenTUI's tags, and `picture` and `pixels`. */
export type Tags<Msg> = OpenTui.Tags<Msg> & {
  /** A PNG, drawn by the terminal at its own resolution where it can, else in half blocks. */
  readonly picture: OpenTui.VoidElement<
    Msg,
    never,
    OpenTui.EventsOf<"picture">,
    OT.ImageRenderable,
    "picture",
    OpenTui.StyleOf<OT.ImageRenderableOptions>
  >
  /** A frame's RGBA in half blocks. */
  readonly pixels: OpenTui.VoidElement<
    Msg,
    never,
    OpenTui.EventsOf<"pixels">,
    PixelsRenderable,
    "pixels",
    OpenTui.StyleOf<PixelsOptions>
  >
}

/** corte's terminal vocabulary. */
export interface Elements extends View.Elements {
  readonly Tags: Tags<this["Msg"]>
  readonly Host: OpenTui.Host
}

/** What a view function of corte's terminal takes. */
export type H<Msg> = View.WithTags<Msg, unknown, Elements>

const vocabulary: View.Vocabulary<Elements> = {
  name: OpenTui.name,
  tags: { ...OpenTui.tags, picture: new OpenTui.VoidElement("picture"), pixels: new OpenTui.VoidElement("pixels") },
  textParents: OpenTui.textParents,
}

/** A component drawn at a terminal. */
export const component: Component.Define<Elements> = Component.withElements(vocabulary)

/** The renderables behind corte's own tags, for the OpenTUI host. */
export const renderables = { picture: OT.ImageRenderable, pixels: PixelsRenderable } as const

const { palette } = Screen

// --- Text --------------------------------------------------------------------------------------

/** Text in a colour. */
export const fg = <M>(h: H<M>, color: Screen.Rgb, text: string) =>
  h.span.style({ fg: Screen.hex(color) }).children(text)

/** Text in one colour on another. */
export const on = <M>(h: H<M>, front: Screen.Rgb, back: Screen.Rgb, text: string) =>
  h.span.style({ fg: Screen.hex(front), bg: Screen.hex(back) }).children(text)

/** Text in a colour, in bold. */
export const strong = <M>(h: H<M>, color: Screen.Rgb, text: string) =>
  h.b.style({ fg: Screen.hex(color) }).children(text)

/** Text in the palette's labels' grey. */
export const dim = <M>(h: H<M>, text: string) => fg(h, palette.label, text)

/** Text in white. */
export const value = <M>(h: H<M>, text: string) => fg(h, palette.white, text)

/** A line of text that never wraps: what doesn't fit is cut at the edge. */
export const line = <M>(h: H<M>) => h.text.style({ wrapMode: "none" })

/** What a line holds: text, or a styled span of it. */
export type Child<M> = View.Input<M, never>

/**
 * `text` that must be read whole, in rows `width` wide broken only between words: `lead`, `indent`
 * columns wide, before the first row and as many spaces before the rest, each row drawn by `draw`.
 */
export const wrapped = <M>(
  h: H<M>,
  width: number,
  lead: ReadonlyArray<Child<M>>,
  indent: number,
  text: string,
  draw: (row: string) => Child<M>,
) =>
  Screen.wrap(text, width - indent).map((row, index) =>
    line(h).children(...(index === 0 ? lead : [" ".repeat(indent)]), draw(row)),
  )

/** An empty row. */
export const blank = <M>(h: H<M>) => h.box.style({ height: 1 })

/** corte's name as a badge: dark letters on the gradient, shifting with `shift`. */
export const badge = <M>(h: H<M>, shift = 0) => {
  const letters = Screen.characters(" corte ")
  return letters.map((letter, index) =>
    h.b
      .style({
        fg: Screen.hex(0x0b_0c_0f),
        bg: Screen.hex(Screen.gradient((index / (letters.length - 1) + shift) % 1)),
      })
      .children(letter),
  )
}

/** Text in the palette's gradient, letter by letter. */
export const glow = <M>(h: H<M>, text: string, shift = 0) => {
  const letters = Screen.characters(text)
  return letters.map((letter, index) =>
    fg(h, Screen.gradient((index / Math.max(1, letters.length - 1) + shift) % 1), letter),
  )
}

/** A ✓, a ✗ and a ▲, as every card marks what's fine, what's wrong and what to look at. */
export const marks = {
  done: <M>(h: H<M>) => fg(h, palette.green, "✓"),
  wrong: <M>(h: H<M>) => fg(h, palette.rec, "✗"),
  warn: <M>(h: H<M>) => fg(h, palette.amber, "▲"),
}

// --- Measures ----------------------------------------------------------------------------------

const eighths = " ▏▎▍▌▋▊▉█"
/** A bar `columns` wide, filled to `fraction` in the gradient, to the eighth of a cell. */
export const bar = <M>(
  h: H<M>,
  fraction: number,
  columns: number,
  colorAt: (t: number) => Screen.Rgb = Screen.gradient,
) => {
  const filled = Math.max(0, Math.min(1, fraction)) * columns
  return Array.from({ length: columns }, (_, column) => {
    const amount = Math.max(0, Math.min(1, filled - column))
    const color = colorAt(column / Math.max(1, columns - 1))
    if (amount >= 1) return fg(h, color, "█")
    if (amount > 0) return fg(h, color, eighths[Math.round(amount * 8)] ?? "▌")
    return fg(h, palette.ghost, "━")
  })
}

const levels = "▁▂▃▄▅▆▇█"
/** The last `columns` values as a sparkline, scaled to the largest. */
export const sparkline = <M>(h: H<M>, values: ReadonlyArray<number>, columns: number) => {
  const shown = values.slice(-columns)
  const top = Math.max(1e-9, ...shown) * 1.1
  return [
    fg(h, palette.ghost, "▁".repeat(Math.max(0, columns - shown.length))),
    ...shown.map((each, index) =>
      fg(
        h,
        Screen.gradient(index / Math.max(1, shown.length - 1)),
        levels[Math.min(levels.length - 1, Math.floor((each / top) * levels.length))] ?? "▁",
      ),
    ),
  ]
}

/** A meter from `low` to `high`, filled to `level`, with a mark at `target`. */
export const meter = <M>(h: H<M>, level: number, low: number, high: number, target: number, columns: number) => {
  const at = (each: number) => Math.round(((Math.min(high, Math.max(low, each)) - low) / (high - low)) * (columns - 1))
  const filled = Number.isFinite(level) ? at(level) : level > 0 ? columns - 1 : -1
  const mark = at(target)
  return Array.from({ length: columns }, (_, column) =>
    column === mark
      ? fg(h, palette.white, "┃")
      : column <= filled
        ? fg(h, Screen.gradient(column / Math.max(1, columns - 1)), "█")
        : fg(h, palette.ghost, "━"),
  )
}

// --- Pictures ----------------------------------------------------------------------------------

/** The cells a picture of `width × height` fills, at most `columns × rows`, keeping its shape. */
export const fitting = (width: number, height: number, columns: number, rows: number) => {
  const aspect = height / Math.max(1, width)
  let across = Math.max(8, columns)
  let down = Math.max(2, Math.round((across * aspect) / 2))
  if (down > rows) {
    down = Math.max(2, rows)
    across = Math.max(8, Math.round((down * 2) / aspect))
  }
  return { columns: across, rows: down }
}

/** Corner marks round what's in a box `columns` wide: a camera's viewfinder. */
export const viewfinder = <M>(h: H<M>, columns: number) => ({
  top: line(h).children(dim(h, "┌─"), " ".repeat(columns), dim(h, "─┐")),
  bottom: line(h).children(dim(h, "└─"), " ".repeat(columns), dim(h, "─┘")),
})
