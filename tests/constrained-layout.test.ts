import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Composition, Film, Scene, Video, VideoUI } from "corte"
import * as Svg from "../packages/core/src/render/svg.ts"
import { assets } from "../examples/hello-video/settings.ts"
import { Mono, mono, resvg, services } from "./support.ts"

const Size = Schema.Struct({ width: Schema.Finite, height: Schema.Finite })

/** A scene drawn over black, and where each color lands: the box around its pixels. */
const drawn = Effect.fnUntraced(function* (scene: Scene.Frame) {
  const { look } = yield* resvg()
  const viewport = { width: scene.width, height: scene.height }
  const backdrop = Scene.Rect({ x: 0, y: 0, width: viewport.width, height: viewport.height, fill: "#000000" })
  const frame = Scene.Frame({
    width: viewport.width,
    height: viewport.height,
    root: Scene.Group({ children: [backdrop, scene.root] }),
  })
  const seen = yield* look(frame)
  const boxOf = (color: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16))
    let box: { left: number; top: number; right: number; bottom: number } | undefined
    for (let y = 0; y < viewport.height; y++) {
      for (let x = 0; x < viewport.width; x++) {
        const [pr = 0, pg = 0, pb = 0] = seen.at(x, y)
        if (Math.abs(pr - (r ?? 0)) + Math.abs(pg - (g ?? 0)) + Math.abs(pb - (b ?? 0)) > 6) continue
        box =
          box === undefined
            ? { left: x, top: y, right: x + 1, bottom: y + 1 }
            : {
                left: Math.min(box.left, x),
                top: Math.min(box.top, y),
                right: Math.max(box.right, x + 1),
                bottom: Math.max(box.bottom, y + 1),
              }
      }
    }
    return box
  }
  return { ...seen, scene, boxOf }
})

const cell = (h: Video.H, color: string, share = 1) => h.stack.grow(share).box({ fill: color })

const Grid = Video.view({
  name: "Grid",
  props: Size,
  view: (h, { width, height }) =>
    h.stack
      .size({ width, height })
      .padding(8)
      .gap(8)
      .align("stretch")
      .box({ fill: "#202020" })
      .children(
        h.stack
          .row()
          .grow(1)
          .gap(8)
          .align("stretch")
          .children(cell(h, "#FF0000"), cell(h, "#00FF00", 3)),
        h.stack.row().grow(1).gap(8).align("stretch").children(cell(h, "#0000FF"), cell(h, "#FFFF00")),
      ),
})

it.effect("lays a grid of growing cells out in a box, at 16:9 and 9:16 by its size alone", () =>
  Effect.gen(function* () {
    const at = (size: { readonly width: number; readonly height: number }) =>
      VideoUI.prerender(Grid, size, size).pipe(Effect.flatMap(({ scene }) => drawn(scene)))
    const wide = yield* at({ width: 320, height: 180 })
    // Inside the padding, 304 × 164: two rows of 78 a gap apart; the first row's cells take 1 and 3
    // shares of the 296 the gap leaves.
    expect(wide.boxOf("#202020")).toEqual({ left: 0, top: 0, right: 320, bottom: 180 })
    expect(wide.boxOf("#FF0000")).toEqual({ left: 8, top: 8, right: 82, bottom: 86 })
    expect(wide.boxOf("#00FF00")).toEqual({ left: 90, top: 8, right: 312, bottom: 86 })
    expect(wide.boxOf("#0000FF")).toEqual({ left: 8, top: 94, right: 156, bottom: 172 })
    expect(wide.boxOf("#FFFF00")).toEqual({ left: 164, top: 94, right: 312, bottom: 172 })

    const tall = yield* at({ width: 180, height: 320 })
    expect(tall.boxOf("#0000FF")).toEqual({ left: 8, top: 164, right: 86, bottom: 312 })
    expect(tall.boxOf("#FFFF00")).toEqual({ left: 94, top: 164, right: 172, bottom: 312 })
  }).pipe(Effect.provide(services)),
)

const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ ...Size.fields, title: Schema.String }),
  view: (h, { width, height, title }) =>
    // Centered, the box is centered on its origin, as a centered stack without a size is.
    h.stack
      .size({ width, height })
      .translateBy({ x: width / 2, y: height / 2 })
      .padding(16)
      .gap(10)
      .align("center")
      .justify("center")
      .children(
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 28, fill: "#FFFFFF", anchor: "middle" }).children(title),
        h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 14, fill: "#00FFFF" }).children("one file, one film"),
        h.stack
          .row()
          .padding({ x: 12, y: 6 })
          .box({ fill: "#FF0000" })
          .children(h.label.geometry({ x: 0, y: 0 }).style({ fontSize: 14, fill: "#000000" }).children("Start")),
      ),
})

it.effect("lays the same view out at 16:9 and at 9:16, from the frame's size it reads", () =>
  Effect.gen(function* () {
    // The grid above, sized by the frame it's drawn in instead of by its props.
    const Framed = Video.view({
      name: "Framed",
      reads: { size: Video.Size },
      view: (h) => Grid(h, { props: h.reads.size }),
    })
    const still = (width: number, height: number) =>
      Composition.prepare(
        Film.composition({
          video: { width, height, fps: 10 },
          assets,
          timeline: () => Film.shot(Framed, Effect.sleep("1 second")),
        }),
      ).pipe(Effect.flatMap((prepared) => Film.still(prepared, Framed)))
    for (const [width, height] of [
      [320, 180],
      [180, 320],
    ] as const) {
      const framed = yield* drawn(yield* still(width, height))
      // Where each cell lands is where it does in the grid given that size as props.
      const given = yield* VideoUI.prerender(Grid, { width, height }, { width, height }).pipe(
        Effect.flatMap(({ scene }) => drawn(scene)),
      )
      for (const color of ["#FF0000", "#00FF00", "#0000FF", "#FFFF00"]) {
        expect(framed.boxOf(color)).toEqual(given.boxOf(color))
      }
      expect(framed.boxOf("#00FF00")?.right).toBe(width - 8)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("centers a title, a subtitle and a button in a box, wrapping the title at its width", () =>
  Effect.gen(function* () {
    const at = (width: number, height: number, title: string) =>
      VideoUI.prerender(Card, { width, height, title }, { width, height }).pipe(
        Effect.flatMap(({ scene }) => drawn(scene)),
      )
    for (const [width, height] of [
      [320, 180],
      [180, 320],
    ] as const) {
      const card = yield* at(width, height, "Films from words")
      const [title, subtitle, button] = ["#FFFFFF", "#00FFFF", "#FF0000"].map((color) => card.boxOf(color))
      if (title === undefined || subtitle === undefined || button === undefined) {
        return yield* Effect.die("a part of the card isn't drawn")
      }
      // Each centered across the box, one under the other, the three centered down it.
      for (const { left, right } of [title, button]) expect(Math.abs((left + right) / 2 - width / 2)).toBeLessThan(2)
      expect(title.bottom).toBeLessThan(subtitle.top)
      expect(subtitle.bottom).toBeLessThan(button.top)
      expect(Math.abs((title.top + button.bottom) / 2 - height / 2)).toBeLessThan(6)
      // The title wraps where the box is narrower than it: two lines in 148 pixels, one in 288.
      expect(title.bottom - title.top > 40).toBe(width === 180)
    }
    // A longer title in the same box: the button moves down, nothing else changes.
    const short = yield* at(180, 320, "Films")
    const long = yield* at(180, 320, "Films from words, made by agents")
    expect(long.boxOf("#FF0000")?.top ?? 0).toBeGreaterThan(short.boxOf("#FF0000")?.bottom ?? Infinity)
  }).pipe(Effect.provide(services)),
)

it.effect("shrinks a long title to fit its box, down to its smallest size, past which it overflows", () =>
  Effect.gen(function* () {
    const title = (style: Partial<Scene.TextStyle>, text: string) =>
      Scene.Frame({
        width: 320,
        height: 180,
        root: Scene.Group({
          children: [
            Scene.Text({
              x: 20,
              y: 40,
              fontSize: 48,
              fill: "#FFFFFF",
              family: mono.family,
              maxWidth: 200,
              ...style,
              text: text,
            }),
          ],
        }),
      })
    const fitted = yield* drawn(title({ maxHeight: 64 }, "a title much too long"))
    const size = Number(/font-size="([\d.]+)"/.exec(fitted.svg)?.[1])
    expect(size).toBeLessThan(48)
    expect(size).toBeGreaterThanOrEqual(24)
    const ink = fitted.boxOf("#FFFFFF")
    expect(ink === undefined ? Infinity : ink.bottom - ink.top).toBeLessThanOrEqual(64)
    expect(ink === undefined ? Infinity : ink.right - ink.left).toBeLessThanOrEqual(200)

    // Not below its smallest size: there it overflows.
    const over = yield* drawn(title({ maxHeight: 64, minFontSize: 40 }, "a title much too long"))
    expect(over.svg).toContain('font-size="40"')
    const overInk = over.boxOf("#FFFFFF")
    expect(overInk === undefined ? 0 : overInk.bottom - overInk.top).toBeGreaterThan(64)

    // A word wider than the width shrinks to fit it, with no height to fit: 0.6 em a letter.
    const word = yield* drawn(title({ minFontSize: 10 }, "Supercalifragilistic"))
    const wordInk = word.boxOf("#FFFFFF")
    expect(wordInk === undefined ? Infinity : wordInk.right - wordInk.left).toBeLessThanOrEqual(200)
    expect(Number(/font-size="([\d.]+)"/.exec(word.svg)?.[1])).toBeCloseTo(200 / 20 / 0.6, 1)
  }).pipe(Effect.provide(services)),
)

it.effect("lays out inside transformed groups, and moves a child by its own transforms without moving the rest", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Nested",
      props: Schema.Struct({}),
      view: (h) =>
        h.group(
          h.group
            .translateBy({ x: 40, y: 20 })
            .transform({ scale: 2 })
            .children(
              h.stack
                .row()
                .size({ width: 100, height: 40 })
                .align("stretch")
                .children(cell(h, "#FF0000"), cell(h, "#00FF00")),
            ),
          h.stack
            .row()
            .gap(10)
            .translateBy({ x: 10, y: 120 })
            .children(
              h.stack.size({ width: 20, height: 30 }).transform({ rotation: 90 }).box({ fill: "#0000FF" }),
              h.stack.size({ width: 30, height: 10 }).box({ fill: "#FFFF00" }),
              h.stack.size({ width: 20, height: 20 }).translateBy({ x: 0, y: 30 }).box({ fill: "#FF00FF" }),
              h.stack.size({ width: 20, height: 20 }).transform({ scale: 0.5 }).box({ fill: "#00FFFF" }),
              h.stack.size({ width: 20, height: 20 }).box({ fill: "#FFFFFF" }),
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 320, height: 180 })
    const nested = yield* drawn(scene)
    expect(nested.boxOf("#FF0000")).toEqual({ left: 40, top: 20, right: 140, bottom: 100 })
    expect(nested.boxOf("#00FF00")).toEqual({ left: 140, top: 20, right: 240, bottom: 100 })
    // Each in its own place, 10 apart: 10, 40, 80, 110, 140. Turned a quarter about its middle, the
    // 20 × 30 box lies 30 × 20 over its place; moved down, one moves alone; scaled to half about its
    // middle, one shrinks in its place; the others stay where they would have been.
    expect(nested.boxOf("#0000FF")).toEqual({ left: 5, top: 125, right: 35, bottom: 145 })
    expect(nested.boxOf("#FFFF00")).toEqual({ left: 40, top: 120, right: 70, bottom: 130 })
    expect(nested.boxOf("#FF00FF")).toEqual({ left: 80, top: 150, right: 100, bottom: 170 })
    expect(nested.boxOf("#00FFFF")).toEqual({ left: 115, top: 125, right: 125, bottom: 135 })
    expect(nested.boxOf("#FFFFFF")).toEqual({ left: 140, top: 120, right: 160, bottom: 140 })
  }).pipe(Effect.provide(services)),
)

it.effect("spreads children over the space left, and lets what doesn't fit overflow", () =>
  Effect.gen(function* () {
    const row = (justify: "between" | "around" | "evenly") =>
      Video.view({
        name: "Spread",
        props: Schema.Struct({}),
        view: (h) =>
          h.stack
            .row()
            .size({ width: 220, height: 20 })
            .justify(justify)
            .children(
              h.stack.size({ width: 20, height: 20 }).box({ fill: "#FF0000" }),
              h.stack.size({ width: 20, height: 20 }).box({ fill: "#00FF00" }),
            ),
      })
    const lefts = Effect.fnUntraced(function* (justify: "between" | "around" | "evenly") {
      const { scene } = yield* VideoUI.prerender(row(justify), {}, { width: 240, height: 40 })
      const spread = yield* drawn(scene)
      return [spread.boxOf("#FF0000")?.left, spread.boxOf("#00FF00")?.left]
    })
    expect(yield* lefts("between")).toEqual([0, 200])
    expect(yield* lefts("around")).toEqual([45, 155])
    expect(yield* lefts("evenly")).toEqual([60, 140])

    // Growing cells split the space by their shares whatever they hold: a long text wraps in its own.
    const Shares = Video.view({
      name: "Shares",
      props: Schema.Struct({}),
      view: (h) =>
        h.stack
          .row()
          .size({ width: 220, height: 60 })
          .align("stretch")
          .children(
            cell(h, "#FF0000").children(
              h.label
                .geometry({ x: 0, y: 0 })
                .style({ fontSize: 14, fill: "#000000" })
                .children("a text far wider than half the row, which wraps in its cell"),
            ),
            cell(h, "#00FF00"),
          ),
    })
    const shared = yield* VideoUI.prerender(Shares, {}, { width: 240, height: 80 }).pipe(
      Effect.flatMap(({ scene }) => drawn(scene)),
    )
    expect(shared.boxOf("#FF0000")).toEqual({ left: 0, top: 0, right: 110, bottom: 60 })
    expect(shared.boxOf("#00FF00")).toEqual({ left: 110, top: 0, right: 220, bottom: 60 })

    // Wider than its box, a child overflows it, from where the stack puts it; a padded box without
    // a size is as big as what it holds and its padding, from its origin.
    const Over = Video.view({
      name: "Over",
      props: Schema.Struct({}),
      view: (h) =>
        h.group(
          h.stack
            .size({ width: 100, height: 40 })
            .translateBy({ x: 10, y: 0 })
            .children(h.rect.geometry({ x: 0, y: 0, width: 200, height: 10 }).style({ fill: "#FF0000" })),
          h.stack
            .padding(4)
            .translateBy({ x: 20, y: 60 })
            .box({ fill: "#0000FF" })
            .children(h.rect.geometry({ x: 0, y: 0, width: 10, height: 10 }).style({ fill: "#00FF00" })),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Over, {}, { width: 240, height: 80 })
    const over = yield* drawn(scene)
    expect(over.boxOf("#FF0000")).toEqual({ left: 10, top: 0, right: 210, bottom: 10 })
    expect(over.boxOf("#0000FF")).toEqual({ left: 20, top: 60, right: 38, bottom: 78 })
    expect(over.boxOf("#00FF00")).toEqual({ left: 24, top: 64, right: 34, bottom: 74 })
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a centered stack's middle where it was when it's given a size", () =>
  Effect.gen(function* () {
    const Centered = Video.view({
      name: "Centered",
      props: Schema.Struct({ sized: Schema.Boolean }),
      view: (h, { sized }) => {
        const stack = h.stack.align("center").justify("center").translateBy({ x: 160, y: 90 })
        return (sized ? stack.size({ width: 320, height: 180 }).box({ fill: "#202020" }) : stack).children(
          h.rect.geometry({ x: 0, y: 0, width: 20, height: 40 }).style({ fill: "#FF0000" }),
        )
      },
    })
    for (const sized of [false, true]) {
      const { scene } = yield* VideoUI.prerender(Centered, { sized }, { width: 320, height: 180 })
      const centered = yield* drawn(scene)
      expect(centered.boxOf("#FF0000")).toEqual({ left: 150, top: 70, right: 170, bottom: 110 })
      if (sized) expect(centered.boxOf("#202020")).toEqual({ left: 0, top: 0, right: 320, bottom: 180 })
    }
  }).pipe(Effect.provide(services)),
)

it.effect("merges sizes and boxes as styles merge, pads by side, and stretches rects", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Merged",
      props: Schema.Struct({}),
      view: (h) =>
        h.group(
          h.stack
            .size({ width: 100 })
            .size({ height: 50 })
            .box({ fill: "#FF0000" })
            .box({ radius: 0 })
            .padding({ top: 10, x: 5 })
            .align("stretch")
            .children(h.rect.geometry({ x: 0, y: 0, width: 1, height: 4 }).style({ fill: "#00FF00" })),
        ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 120, height: 60 })
    const merged = yield* drawn(scene)
    expect(merged.boxOf("#FF0000")).toEqual({ left: 0, top: 0, right: 100, bottom: 50 })
    // Stretched across the box less its padding: 5 on either side, 10 above.
    expect(merged.boxOf("#00FF00")).toEqual({ left: 5, top: 10, right: 95, bottom: 14 })
  }).pipe(Effect.provide(services)),
)

it.effect("fits text with a smallest size to the height the rest of its column leaves it", () =>
  Effect.gen(function* () {
    const Fitted = Video.view({
      name: "Fitted",
      props: Size,
      view: (h, { width, height }) =>
        h.stack
          .size({ width, height })
          .padding(10)
          .gap(10)
          .align("stretch")
          .children(
            h.label
              .geometry({ x: 0, y: 0 })
              .style({ fontSize: 60, fill: "#FFFFFF", font: Mono, minFontSize: 8 })
              .children("a title that has to fit"),
            h.stack.size({ height: 40 }).box({ fill: "#FF0000" }),
          ),
    })
    for (const [width, height] of [
      [320, 180],
      [180, 320],
    ] as const) {
      const { scene } = yield* VideoUI.prerender(Fitted, { width, height }, { width, height })
      const fitted = yield* drawn(scene)
      const title = fitted.boxOf("#FFFFFF")
      const bar = fitted.boxOf("#FF0000")
      if (title === undefined || bar === undefined) return yield* Effect.die("the title or the bar isn't drawn")
      // Inside the padding and above the bar, which sits under it, 10 apart.
      expect(title.top).toBeGreaterThanOrEqual(10)
      expect(title.right).toBeLessThanOrEqual(width - 10)
      expect(title.bottom).toBeLessThanOrEqual(height - 10 - 40 - 10)
      expect(bar.top).toBeGreaterThan(title.bottom)
      expect(bar.bottom).toBeLessThanOrEqual(height - 10)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("says where each node lands, the size its text is drawn at, and what doesn't fit its box", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const View = Video.view({
      name: "Laid",
      props: Schema.Struct({}),
      view: (h) =>
        h.stack
          .size({ width: 200, height: 60 })
          .translateBy({ x: 20, y: 10 })
          .padding(10)
          .children(
            h.label
              .geometry({ x: 0, y: 0 })
              .style({ fontSize: 40, fill: "#FFFFFF", font: Mono, maxHeight: 30, minFontSize: 30 })
              .children("much too long to fit"),
            h.rect.geometry({ x: 0, y: 0, width: 50, height: 10 }).style({ fill: "#FF0000" }),
          ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 320, height: 180 })
    const laid = Svg.layout(scene, loaded.fonts)
    const stack = laid.find(({ node }) => node === "r")
    const title = laid.find(({ kind }) => kind === "Text")
    const rect = laid.find(({ kind }) => kind === "Rect")
    // The box, in the frame's pixels; what it holds runs past it.
    expect(stack?.stack).toEqual({ box: { left: 20, top: 10, right: 220, bottom: 70 }, overflows: true })
    // Wrapped at the box's width less its padding, it can't shrink below 30 px: it doesn't fit.
    expect(title?.text).toEqual({
      text: "much too long to fit",
      fontSize: 30,
      fits: false,
      // Its lines, past the bottom of the stack's box (it has no box of its own to pad them).
      lines: { left: 30, top: 20, right: 174, bottom: 131.6 },
      // Nothing clips them: whole, they're the same.
      whole: { left: 30, top: 20, right: 174, bottom: 131.6 },
    })
    expect(title?.box?.left).toBe(30)
    // Under the title, where the stack puts it.
    expect(rect?.box?.left).toBe(30)
    expect(rect?.box?.top).toBe(title?.box?.bottom)
  }).pipe(Effect.provide(services)),
)

it.effect("lays out nothing under a mask that lets nothing through, and what its stroke lets through", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const View = Video.view({
      name: "Overflowing",
      props: Schema.Struct({}),
      view: (h) =>
        h.stack
          .size({ width: 100, height: 40 })
          .children(h.rect.geometry({ x: 0, y: 0, width: 100, height: 100 }).style({ fill: "#FFFFFF" })),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 320, height: 180 })
    expect(Svg.layout(scene, loaded.fonts).some(({ stack }) => stack?.overflows === true)).toBe(true)
    const masked = Scene.Frame({ width: 320, height: 180, root: { _tag: "Group", mask: [], children: [scene.root] } })
    expect(Svg.layout(masked, loaded.fonts)).toEqual([])
    // A mask whose shape lies past the clip, but whose stroke reaches into it, lets that much through.
    const stroked = Scene.Frame({
      width: 320,
      height: 180,
      root: {
        _tag: "Group",
        clip: { x: 0, y: 0, width: 100, height: 180 },
        mask: [
          Scene.Rect({
            x: 110,
            y: 0,
            width: 10,
            height: 100,
            fill: "#FFFFFF",
            stroke: { color: "#FFFFFF", width: 40 },
          }),
        ],
        children: [scene.root],
      },
    })
    expect(Svg.layout(stroked, loaded.fonts).some(({ stack }) => stack?.overflows === true)).toBe(true)
    const shown = (yield* drawn(stroked)).boxOf("#FFFFFF")
    expect(shown?.left).toBe(90)
    expect(shown?.right).toBe(100)
    // So does a shape past the clip whose group casts a shadow into it.
    const shadowed = Scene.Frame({
      width: 320,
      height: 180,
      root: {
        _tag: "Group",
        clip: { x: 0, y: 0, width: 100, height: 180 },
        mask: [
          {
            _tag: "Group",
            shadow: { x: -30, y: 0, blur: 0, color: "#FFFFFF" },
            children: [Scene.Rect({ x: 110, y: 0, width: 10, height: 100, fill: "#FFFFFF" })],
          },
        ],
        children: [scene.root],
      },
    })
    expect(Svg.layout(shadowed, loaded.fonts).some(({ stack }) => stack?.overflows === true)).toBe(true)
    const cast = (yield* drawn(shadowed)).boxOf("#FFFFFF")
    expect(cast?.left).toBe(80)
    expect(cast?.right ?? 0).toBeGreaterThanOrEqual(90)
    expect(cast?.right ?? Infinity).toBeLessThanOrEqual(91)
  }).pipe(Effect.provide(services)),
)
it.effect("keeps a stack's size when its padding is wider than it", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const View = Video.view({
      name: "Padded",
      props: Schema.Struct({}),
      view: (h) =>
        h.stack
          .size({ width: 100, height: 40 })
          .padding(60)
          .box({ fill: "#FF0000" })
          .children(h.rect.geometry({ x: 0, y: 0, width: 10, height: 10 }).style({ fill: "#00FF00" })),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 320, height: 180 })
    const stack = Svg.layout(scene, loaded.fonts).find(({ node }) => node === "r")
    // The size it's given, whatever its padding leaves inside: what it holds overflows it.
    expect(stack?.stack).toEqual({ box: { left: 0, top: 0, right: 100, bottom: 40 }, overflows: true })
    const padded = yield* drawn(scene)
    expect(padded.boxOf("#FF0000")).toEqual({ left: 0, top: 0, right: 100, bottom: 40 })
  }).pipe(Effect.provide(services)),
)

it.effect("says a stack overflows when a child it holds is moved out of it", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const View = Video.view({
      name: "Moved",
      props: Schema.Struct({}),
      view: (h) =>
        h.stack
          .size({ width: 100, height: 100 })
          .children(h.stack.size({ width: 20, height: 20 }).translateBy({ x: 200, y: 0 }).box({ fill: "#FF0000" })),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 320, height: 180 })
    const laid = Svg.layout(scene, loaded.fonts)
    // Drawn from 200 to 220, out of the box it's in.
    expect(laid.find(({ node }) => node === "r.0")?.stack?.box).toEqual({ left: 200, top: 0, right: 220, bottom: 20 })
    expect(laid.find(({ node }) => node === "r")?.stack?.overflows).toBe(true)
    // Moved inside a stack with no size of its own, which can't overflow: the outer one does.
    const Nested = Video.view({
      name: "Nested",
      props: Schema.Struct({}),
      view: (h) =>
        h.stack
          .size({ width: 100, height: 100 })
          .children(
            h.stack.children(
              h.stack.size({ width: 20, height: 20 }).translateBy({ x: 200, y: 0 }).box({ fill: "#FF0000" }),
            ),
          ),
    })
    const nested = yield* VideoUI.prerender(Nested, {}, { width: 320, height: 180 })
    expect(Svg.layout(nested.scene, loaded.fonts).find(({ node }) => node === "r")?.stack?.overflows).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect("gives no gap to text at no size in a column", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const hidden = Scene.Text({
      x: 0,
      y: 0,
      fontSize: 0,
      fill: "#FFFFFF",
      family: mono.family,
      minFontSize: 1,
      text: "gone",
    })
    const cell: Scene.Node = { _tag: "Group", stack: { grow: 1 }, children: [] }
    const scene = Scene.Frame({
      width: 200,
      height: 200,
      root: Scene.Group({
        children: [
          { _tag: "Group", stack: { height: 100, gap: 10, align: "stretch", width: 50 }, children: [hidden, cell] },
        ],
      }),
    })
    // The cell takes the whole height, as it does without the text.
    expect(Svg.layout(scene, loaded.fonts).find(({ node }) => node === "r.0.1")?.stack?.box).toMatchObject({
      top: 0,
      bottom: 100,
    })
  }).pipe(Effect.provide(services)),
)

it.effect("gives text that fits the height another fitting text in its column doesn't need", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const View = Video.view({
      name: "Shared",
      props: Schema.Struct({}),
      view: (h) =>
        h.stack
          .size({ width: 400, height: 120 })
          .children(
            h.label
              .geometry({ x: 0, y: 0 })
              .style({ fontSize: 20, fill: "#FFFFFF", font: Mono, minFontSize: 10 })
              .children("small"),
            h.label
              .geometry({ x: 0, y: 0 })
              .style({ fontSize: 60, fill: "#FFFFFF", font: Mono, minFontSize: 50 })
              .children("large"),
          ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 400, height: 120 })
    const laid = Svg.layout(scene, loaded.fonts)
    // Both fit at their own sizes: half the column each would shrink the large one.
    expect(laid.flatMap(({ text }) => (text === undefined ? [] : [text]))).toMatchObject([
      { text: "small", fontSize: 20, fits: true },
      { text: "large", fontSize: 60, fits: true },
    ])
    expect(laid.find(({ node }) => node === "r")?.stack?.overflows).toBe(false)
  }).pipe(Effect.provide(services)),
)

it.effect("stretches children to the size across that what a stack holds gives it, when it has none", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Intrinsic",
      props: Schema.Struct({}),
      view: (h) =>
        h.group(
          h.stack
            .align("stretch")
            .children(
              h.rect.geometry({ x: 0, y: 0, width: 100, height: 10 }).style({ fill: "#FF0000" }),
              h.rect.geometry({ x: 0, y: 0, width: 20, height: 10 }).style({ fill: "#00FF00" }),
            ),
          h.stack
            .row()
            .align("stretch")
            .translateBy({ x: 0, y: 40 })
            .children(
              h.rect.geometry({ x: 0, y: 0, width: 10, height: 100 }).style({ fill: "#0000FF" }),
              h.rect.geometry({ x: 0, y: 0, width: 10, height: 20 }).style({ fill: "#FFFF00" }),
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 160, height: 160 })
    const stretched = yield* drawn(scene)
    // As wide as the widest in a column, as tall as the tallest in a row.
    expect(stretched.boxOf("#00FF00")).toEqual({ left: 0, top: 10, right: 100, bottom: 20 })
    expect(stretched.boxOf("#FFFF00")).toEqual({ left: 10, top: 40, right: 20, bottom: 140 })
  }).pipe(Effect.provide(services)),
)

it.effect("fits a label to its height with its badges' padding", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const label: Scene.Node = {
      ...Scene.Text({
        x: 0,
        y: 40,
        fontSize: 20,
        fill: "#FFFFFF",
        family: mono.family,
        maxHeight: 50,
        minFontSize: 1,
        text: "a",
      }),
      runs: [{ text: "a", box: { fill: "#FF0000", padding: { x: 4, y: 20 } } }],
    }
    const laid = Svg.layout(
      Scene.Frame({ width: 160, height: 160, root: Scene.Group({ children: [label] }) }),
      loaded.fonts,
    ).find(({ kind }) => kind === "Text")
    // The badge is 40 pixels of padding and a line: the line shrinks to the 10 left.
    expect(laid?.text?.fits).toBe(true)
    expect(laid?.text?.fontSize ?? Infinity).toBeLessThan(10)
    const box = laid?.box
    expect(box === undefined ? Infinity : box.bottom - box.top).toBeLessThanOrEqual(50 + 1e-6)
    expect(box === undefined ? 0 : box.bottom - box.top).toBeGreaterThan(48)
  }).pipe(Effect.provide(services)),
)

it.effect("gives text that fits the height another fitting text's smallest size leaves it", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const View = Video.view({
      name: "Floors",
      props: Schema.Struct({}),
      view: (h) =>
        h.stack
          .size({ width: 1000, height: 150 })
          .children(
            h.label
              .geometry({ x: 0, y: 0 })
              .style({ fontSize: 100, fill: "#FFFFFF", font: Mono, minFontSize: 80 })
              .children("a"),
            h.label
              .geometry({ x: 0, y: 0 })
              .style({ fontSize: 100, fill: "#FFFFFF", font: Mono, minFontSize: 10 })
              .children("b"),
          ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 1000, height: 150 })
    const laid = Svg.layout(scene, loaded.fonts)
    const [first, second] = laid.flatMap(({ text }) => (text === undefined ? [] : [text]))
    // The first can't go below 80 px; the second takes what that leaves, and both fit.
    expect(first).toMatchObject({ text: "a", fontSize: 80, fits: true })
    expect(second?.fits).toBe(true)
    expect(second?.fontSize ?? 0).toBeGreaterThan(20)
    expect(laid.find(({ node }) => node === "r")?.stack?.overflows).toBe(false)
  }).pipe(Effect.provide(services)),
)

it.effect("says where a mask's nodes land and the size its text is drawn at", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const title = Scene.Text({
      x: 0,
      y: 40,
      fontSize: 40,
      fill: "#FFFFFF",
      family: mono.family,
      maxHeight: 30,
      minFontSize: 30,
      text: "masked",
    })
    const scene = Scene.Frame({
      width: 320,
      height: 180,
      root: Scene.Group({
        children: [
          {
            _tag: "Group",
            translate: { x: 10, y: 0 },
            mask: [title],
            children: [Scene.Rect({ x: 0, y: 0, width: 200, height: 60, fill: "#FF0000" })],
          },
          {
            _tag: "Group",
            translate: { x: 20, y: 0 },
            stack: { width: 200, height: 60 },
            mask: [title],
            children: [Scene.Rect({ x: 0, y: 0, width: 200, height: 60, fill: "#FF0000" })],
          },
        ],
      }),
    })
    const laid = Svg.layout(scene, loaded.fonts)
    // In the group's coordinates, as it's drawn: it can't shrink below 30 px to fit.
    for (const [node, left] of [
      ["r.0~0", 10],
      ["r.1~0", 20],
    ] as const) {
      const masked = laid.find((entry) => entry.node === node)
      expect(masked?.text).toMatchObject({ text: "masked", fontSize: 30, fits: false })
      expect(masked?.box?.left).toBe(left)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("wraps a boxed label in a column inside its box's padding, and keeps the spaces it starts with", () =>
  Effect.gen(function* () {
    const { loaded } = yield* resvg()
    const column = (width: number, text: Scene.Node): Scene.Frame =>
      Scene.Frame({
        width: 200,
        height: 200,
        root: Scene.Group({ children: [{ _tag: "Group", stack: { width }, children: [text] }] }),
      })
    const style = { x: 0, y: 40, fontSize: 20, fill: "#FFFFFF", family: mono.family }
    const textBox = (scene: Scene.Frame) => Svg.layout(scene, loaded.fonts).find(({ kind }) => kind === "Text")?.box
    // 0.6 em a letter: "aaaa aaaa" is 108 px, and 128 with its padding, too wide for 110.
    const boxed = textBox(
      column(110, Scene.Text({ ...style, box: { fill: "#FF0000", padding: 10 }, text: "aaaa aaaa" })),
    )
    expect(boxed === undefined ? Infinity : boxed.right - boxed.left).toBeLessThanOrEqual(110)
    expect(boxed === undefined ? 0 : boxed.bottom - boxed.top).toBeGreaterThan(48)
    // Four spaces and a letter are drawn 60 px wide, and measured so.
    const spaced = textBox(column(100, Scene.Text({ ...style, text: "    a" })))
    expect(spaced === undefined ? 0 : spaced.right - spaced.left).toBeCloseTo(60, 6)
    // Where the text wraps, the spaces at the break belong to neither line.
    const wrapped = textBox(column(100, Scene.Text({ ...style, text: "  aaaa      aaaa" })))
    expect(wrapped === undefined ? 0 : wrapped.right - wrapped.left).toBeCloseTo(72, 6)
  }).pipe(Effect.provide(services)),
)

it.effect(
  "tells a stack overflows by what its children show, turned or not: a line, not what a mask or a clip hides",
  () =>
    Effect.gen(function* () {
      const { loaded } = yield* resvg()
      const overflows = (child: Scene.Node) =>
        Svg.layout(
          Scene.Frame({
            width: 320,
            height: 180,
            root: Scene.Group({
              children: [{ _tag: "Group", stack: { direction: "row", width: 100, height: 40 }, children: [child] }],
            }),
          }),
          loaded.fonts,
        ).find(({ node }) => node === "r.0")?.stack?.overflows
      // A line has no area, but runs 100 px past the stack. Its stroke is left out, as the stack leaves
      // it out placing the line on its top edge.
      expect(overflows(Scene.Path({ d: "M0 0 H200", stroke: { color: "#FFFFFF", width: 4 } }))).toBe(true)
      expect(overflows(Scene.Path({ d: "M0 20 H90", stroke: { color: "#FFFFFF", width: 4 } }))).toBe(false)
      // A square past the stack, under a mask that paints nothing, or only within the stack.
      const square = Scene.Rect({ x: 0, y: 0, width: 100, height: 100, fill: "#FFFFFF" })
      const under = (mask: ReadonlyArray<Scene.Node>): Scene.Node => ({ _tag: "Group", mask, children: [square] })
      expect(overflows(under([]))).toBe(false)
      expect(overflows(under([Scene.Rect({ x: 0, y: 0, width: 100, height: 40, fill: "#FFFFFF" })]))).toBe(false)
      expect(overflows(under([Scene.Rect({ x: 0, y: 0, width: 100, height: 80, fill: "#FFFFFF" })]))).toBe(true)
      // A square with neither fill nor stroke paints nothing, though it takes its place.
      expect(overflows(Scene.Rect({ x: 0, y: 0, width: 100, height: 100 }))).toBe(false)
      // A stack clipped to its box, turned: what its clip cuts away doesn't show, however it's turned.
      const turned = (rotation: number) =>
        Svg.layout(
          Scene.Frame({
            width: 320,
            height: 180,
            root: Scene.Group({
              children: [
                {
                  _tag: "Group",
                  translate: { x: 100, y: 60 },
                  ...(rotation === 0 ? {} : { transform: { rotation } }),
                  clip: { x: 0, y: 0, width: 100, height: 40 },
                  stack: { width: 100, height: 40 },
                  children: [square],
                },
              ],
            }),
          }),
          loaded.fonts,
        ).find(({ node }) => node === "r.0")?.stack?.overflows
      expect(turned(0)).toBe(false)
      expect(turned(45)).toBe(false)
      // A stack masked to its box, or inside a group masked so: the mask hides what runs past it.
      const box = Scene.Rect({ x: 0, y: 0, width: 100, height: 40, fill: "#FFFFFF" })
      const stack = (extra: Partial<Scene.Group>): Scene.Node => ({
        _tag: "Group",
        stack: { width: 100, height: 40 },
        children: [square],
        ...extra,
      })
      const of = (root: Scene.Node, node: string) =>
        Svg.layout(
          Scene.Frame({ width: 320, height: 180, root: Scene.Group({ children: [root] }) }),
          loaded.fonts,
        ).find((entry) => entry.node === node)?.stack?.overflows
      expect(of(stack({ mask: [box] }), "r.0")).toBe(false)
      expect(of({ _tag: "Group", mask: [box], children: [stack({})] }, "r.0.0")).toBe(false)
      expect(of(stack({ mask: [Scene.Rect({ x: 0, y: 0, width: 100, height: 80, fill: "#FFFFFF" })] }), "r.0")).toBe(
        true,
      )
      // A line past a row stack still overflows it once the stack is turned.
      const line = Scene.Path({ d: "M0 0 H200", stroke: { color: "#FFFFFF", width: 4 } })
      for (const rotation of [0, 90, 30]) {
        expect(
          of(
            {
              _tag: "Group",
              translate: { x: 160, y: 20 },
              transform: { rotation },
              stack: { direction: "row", width: 100, height: 40 },
              children: [line],
            },
            "r.0",
          ),
        ).toBe(true)
      }
      // A group in it clipped to its box, by a rectangle or a path, shows nothing past it.
      expect(overflows({ _tag: "Group", clip: { x: 0, y: 0, width: 100, height: 40 }, children: [square] })).toBe(false)
      expect(overflows({ _tag: "Group", clip: { d: "M0 0H100V40H0Z" }, children: [square] })).toBe(false)
      // A group squashed to nothing in it draws nothing, so runs past nothing.
      expect(overflows({ _tag: "Group", transform: { scaleX: 0 }, children: [square] })).toBe(false)
    }).pipe(Effect.provide(services)),
)
