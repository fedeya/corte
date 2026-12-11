import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Scene } from "corte-video"
import type * as Drawn from "../src/render/drawn.ts"
import * as Inspect from "../src/render/inspect.ts"
import { layoutText, textBounds } from "../src/render/text-lines.ts"
import * as Metrics from "../src/text/metrics.ts"
import { services, skia } from "../../../tests/support.ts"

const white = "#FFFFFF"
const frame = (runs: Scene.Text["runs"]) =>
  Scene.Frame({
    width: 400,
    height: 160,
    root: Scene.Group({
      children: [
        Scene.Rect({ at: { x: 0, y: 0 }, width: 400, height: 160, fill: "#000000" }),
        Scene.Text({
          at: { x: 20, y: 110 },
          anchor: { y: "baseline" },
          fontSize: 48,
          fill: white,
          text: (runs ?? []).map(({ text }) => text).join(""),
          ...(runs === undefined ? {} : { runs }),
        }),
      ],
    }),
  })

it.effect("a span moves from where layout put it, and the rest of its line stays", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const still = yield* look(frame([{ text: "AB" }, { text: "CD" }, { text: "EF" }]))
    const moved = yield* look(
      frame([{ text: "AB" }, { text: "CD", translate: { x: 0, y: -50 }, transform: { rotation: 20 } }, { text: "EF" }]),
    )
    // Its ink rises above the line, while the line's first and last letters stay where they were.
    expect(moved.inkRows()[0]).toBeLessThan((still.inkRows()[0] ?? 0) - 30)
    expect(moved.inkColumns()[0]).toBe(still.inkColumns()[0])
    expect(moved.inkColumns().at(-1)).toBe(still.inkColumns().at(-1))
  }).pipe(Effect.provide(services)),
)

it.effect("a word split into a span per letter is drawn where the whole word is, kerning kept", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const whole = yield* look(frame([{ text: "AVATAR" }]))
    const letters = yield* look(
      frame([{ text: "A" }, { text: "V" }, { text: "A" }, { text: "T" }, { text: "A" }, { text: "R" }]),
    )
    expect(letters.inkColumns()).toEqual(whole.inkColumns())
  }).pipe(Effect.provide(services)),
)

it.effect("a span blurs on its own", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const sharp = yield* look(frame([{ text: "AB" }, { text: "CD" }]))
    const soft = yield* look(frame([{ text: "AB" }, { text: "CD", blur: 6 }]))
    // The blur spreads past the glyphs' edges, so more rows have some ink; the first span is untouched.
    const lit = (pixels: Uint8Array) => pixels.filter((value, index) => index % 4 === 0 && value > 8).length
    expect(lit(soft.pixels)).toBeGreaterThan(lit(sharp.pixels))
    expect(soft.inkColumns()[0]).toBe(sharp.inkColumns()[0])
  }).pipe(Effect.provide(services)),
)

it.effect("a span's motion never moves a line break, and the label's box covers where it went", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const fits = Metrics.width(loaded.fonts, "aaa bbb", 30) + 4
    const text = (motion: Partial<Drawn.Run>): Drawn.Text => ({
      _tag: "Text",
      x: 0,
      y: 0,
      fontSize: 30,
      fill: white,
      maxWidth: fits,
      text: "aaa bbb ccc",
      runs: [{ text: "aaa " }, { text: "bbb ccc", ...motion }],
    })
    const lines = (motion: Partial<Drawn.Run>) =>
      layoutText(text(motion), loaded.fonts).lines.map(({ pieces }) => pieces.map(({ text }) => text).join(""))
    // Still, moving, blurring or done blurring, it breaks where its words do.
    for (const motion of [{}, { translate: { x: 0, y: -200 } }, { blur: 6 }, { blur: 0 }]) {
      expect(lines(motion)).toEqual(["aaa bbb", "ccc"])
    }
    // Across its two lines it's one box, which it moves and turns about.
    const moved = text({ translate: { x: 0, y: -200 } })
    const laid = layoutText(moved, loaded.fonts)
    const spans = laid.lines.flatMap(({ pieces }) =>
      pieces.filter(({ runIndex }) => runIndex === 1).map(({ span }) => span),
    )
    expect(spans).toHaveLength(2)
    expect(spans[1]).toEqual(spans[0])
    expect(spans[0]?.height).toBeGreaterThan(50)
    expect(textBounds(moved, laid).top).toBeLessThan(laid.bounds.top - 150)
  }).pipe(Effect.provide(services)),
)

it.effect("a line breaks at spaces, never at a no-break space nor where two spans meet in a word", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const lines = (runs: readonly [Drawn.Run, ...Array<Drawn.Run>], maxWidth: number) =>
      layoutText(
        {
          _tag: "Text",
          x: 0,
          y: 0,
          fontSize: 30,
          fill: white,
          maxWidth,
          text: runs.map(({ text }) => text).join(""),
          runs,
        },
        loaded.fonts,
      ).lines.map(({ pieces }) => pieces.map(({ text }) => text).join(""))
    const word = Metrics.width(loaded.fonts, "aaa", 30)
    expect(lines([{ text: "aaa\u00A0bbb ccc" }], word + 4)).toEqual(["aaa\u00A0bbb", "ccc"])
    // "aaabbb" is one word whichever span each half is in.
    expect(lines([{ text: "x aaa" }, { text: "bbb", fill: "#FF0000" }], word + 4)).toEqual(["x", "aaabbb"])
  }).pipe(Effect.provide(services)),
)

it.effect("a span's box is where its glyphs are drawn, a right-to-left one where bidi puts it", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const laid = layoutText(
      { _tag: "Text", x: 0, y: 0, fontSize: 30, fill: white, text: "אב גד", runs: [{ text: "אב " }, { text: "גד" }] },
      loaded.fonts,
    )
    const [first, second] = laid.lines[0]?.pieces ?? []
    // Read right to left, the first span is drawn on the right.
    expect(first?.x).toBeGreaterThan(second?.x ?? Number.POSITIVE_INFINITY)
  }).pipe(Effect.provide(services)),
)

it.effect("the label's box covers a scaled span's glyphs past their advance", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const node: Drawn.Text = {
      _tag: "Text",
      x: 100,
      y: 0,
      fontSize: 30,
      fill: white,
      text: "f",
      runs: [{ text: "f", transform: { scale: 10, origin: "start" } }],
    }
    const laid = layoutText(node, loaded.fonts)
    // Glyphs reach past their advance by up to an em, scaled ten times with them.
    expect(textBounds(node, laid).left).toBeLessThanOrEqual(100 - 10 * 30)
  }).pipe(Effect.provide(services)),
)

const at = (runs: NonNullable<Scene.Text["runs"]>, y: number) =>
  Scene.Frame({
    width: 400,
    height: 200,
    root: Scene.Group({
      children: [
        Scene.Rect({ at: { x: 0, y: 0 }, width: 400, height: 200, fill: "#000000" }),
        Scene.Text({
          at: { x: 20, y },
          anchor: { y: "baseline" },
          fontSize: 48,
          fill: white,
          text: runs.map(({ text }) => text).join(""),
          runs,
        }),
      ],
    }),
  })

it.effect("a span moves with its gradient and its badge, as a node does", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const rainbow = Scene.Gradient.Linear({
      from: { x: 0, y: 0 },
      to: { x: 0, y: "100%" },
      stops: [
        { offset: 0, color: "#FF0000" },
        { offset: 1, color: "#0000FF" },
      ],
    })
    const badge = { fill: "#DCFF47", padding: 6 }
    for (const style of [{ fill: rainbow }, { box: badge }]) {
      // Moved 40 down, it's drawn as it is laid out 40 lower.
      const moved = yield* look(at([{ text: "Hi", ...style, translate: { x: 0, y: 40 } }], 100))
      const lower = yield* look(at([{ text: "Hi", ...style }], 140))
      expect(moved.pixels).toEqual(lower.pixels)
    }
  }).pipe(Effect.provide(services)),
)

it.effect(
  "a line's advance stays signed under negative tracking, and a moved badge's padding is in the label's box",
  () =>
    Effect.gen(function* () {
      const { loaded } = yield* skia()
      const tight: Drawn.Text = { _tag: "Text", x: 0, y: 0, fontSize: 30, fill: white, letterSpacing: -60, text: "AA" }
      const [line] = layoutText(tight, loaded.fonts).lines
      expect(line?.width).toBeCloseTo(Metrics.lineWidth(loaded.fonts, [{ text: "AA", key: undefined, size: 30 }], -60))
      expect(line?.width ?? 0).toBeLessThan(0)
      const badge: Drawn.Text = {
        _tag: "Text",
        x: 0,
        y: 0,
        fontSize: 20,
        fill: white,
        text: "Hi",
        runs: [{ text: "Hi", box: { fill: white, padding: 100 }, translate: { x: 1000, y: 0 } }],
      }
      const laid = layoutText(badge, loaded.fonts)
      const piece = laid.lines[0]?.pieces[0]
      // Moved 1000 right, the badge reaches 100 past its lettering's advance.
      expect(textBounds(badge, laid).right).toBeGreaterThanOrEqual((piece?.x ?? 0) + (piece?.width ?? 0) + 1000 + 100)
    }).pipe(Effect.provide(services)),
)

it.effect("a scaled span's blur reaches as far as the scale stretches it", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const node: Drawn.Text = {
      _tag: "Text",
      x: 0,
      y: 0,
      fontSize: 20,
      fill: white,
      text: "Hi",
      runs: [{ text: "Hi", blur: 50, transform: { scale: 10, origin: "start" } }],
    }
    const laid = layoutText(node, loaded.fonts)
    const piece = laid.lines[0]?.pieces[0]
    // Scaled ten times, a blur of 50 reaches 1500 past the glyphs.
    expect(textBounds(node, laid).right).toBeGreaterThanOrEqual((piece?.x ?? 0) + 10 * (piece?.width ?? 0) + 1500)
  }).pipe(Effect.provide(services)),
)

it.effect("a badge's lettering is inspected where it's drawn, its missing characters reported", () =>
  Effect.gen(function* () {
    const { loaded } = yield* skia()
    const laid = Inspect.layout(
      at([{ text: "a " }, { text: "映画", box: { fill: "#DCFF47", padding: 6 } }], 100),
      loaded.fonts,
      new Map(),
    )
    const text = laid.find(({ kind }) => kind === "Text")?.text
    expect(text?.missing).toEqual(expect.arrayContaining(["映", "画"]))
  }).pipe(Effect.provide(services)),
)
