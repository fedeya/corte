import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Composition, Film, Scene, Video, VideoUI } from "corte-video"
import * as Layout from "../src/render/layout.ts"
import * as Inspect from "../src/render/inspect.ts"
import { assets } from "../../../examples/hello-video/settings.ts"
import { Mono, mono, skia, services } from "../../../tests/support.ts"

const Size = Schema.Struct({ width: Schema.Finite, height: Schema.Finite })

/** A scene drawn over black, and where each color lands: the box around its pixels. */
const drawn = Effect.fnUntraced(function* (scene: Scene.Frame) {
  const { look } = yield* skia()
  const viewport = { width: scene.width, height: scene.height }
  const backdrop = Scene.Rect({ at: { x: 0, y: 0 }, width: viewport.width, height: viewport.height, fill: "#000000" })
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

/** A cell that takes `share` of what its row leaves, as tall as the row. */
const cell = (h: Video.H, color: string, share = 1) =>
  h.group.column().geometry({ grow: share, height: "fill" }).style({ fill: color })

const Grid = Video.view({
  name: "Grid",
  props: Size,
  view: (h) => {
    const { width, height } = h.props
    return h.group
      .column({ padding: 8, gap: 8 })
      .geometry({ width, height })
      .style({ fill: "#202020" })
      .children(
        h.group
          .row({ gap: 8 })
          .geometry({ grow: 1, width: "fill" })
          .children(cell(h, "#FF0000"), cell(h, "#00FF00", 3)),
        h.group.row({ gap: 8 }).geometry({ grow: 1, width: "fill" }).children(cell(h, "#0000FF"), cell(h, "#FFFF00")),
      )
  },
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
  view: (h) => {
    const { width, height, title } = h.props
    return h.group
      .column({ padding: 16, gap: 10, align: "center", justify: "center" })
      .geometry({ at: { x: width / 2, y: height / 2 }, anchor: "center", width, height })
      .children(
        h.label.style({ fontSize: 28, fill: "#FFFFFF", textAlign: "center" }).children(title),
        h.label.style({ fontSize: 14, fill: "#00FFFF" }).children("one file, one film"),
        h.group
          .row({ padding: { x: 12, y: 6 } })
          .style({ fill: "#FF0000" })
          .children(h.label.style({ fontSize: 14, fill: "#000000" }).children("Start")),
      )
  },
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
    const title = (style: Partial<Scene.TextStyle & Scene.Geometry>, text: string) =>
      Scene.Frame({
        width: 320,
        height: 180,
        root: Scene.Group({
          children: [
            Scene.Text({
              at: { x: 20, y: 40 },
              anchor: { y: "baseline" },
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
    const { loaded } = yield* skia()
    const fontSizeOf = (scene: Scene.Frame) =>
      Inspect.layout(scene, loaded.fonts, new Map()).find((n) => n.text)?.text?.fontSize
    const fittedScene = title({ maxHeight: 64, minFontSize: 24 }, "a title much too long")
    const fitted = yield* drawn(fittedScene)
    const size = fontSizeOf(fittedScene) ?? 0
    expect(size).toBeLessThan(48)
    expect(size).toBeGreaterThanOrEqual(24)
    const ink = fitted.boxOf("#FFFFFF")
    expect(ink === undefined ? Infinity : ink.bottom - ink.top).toBeLessThanOrEqual(64)
    expect(ink === undefined ? Infinity : ink.right - ink.left).toBeLessThanOrEqual(200)

    // Not below its smallest size: there it overflows.
    const overScene = title({ maxHeight: 64, minFontSize: 40 }, "a title much too long")
    const over = yield* drawn(overScene)
    expect(fontSizeOf(overScene)).toBe(40)
    const overInk = over.boxOf("#FFFFFF")
    expect(overInk === undefined ? 0 : overInk.bottom - overInk.top).toBeGreaterThan(64)

    // A word wider than the width shrinks to fit it, with no height to fit: 0.6 em a letter.
    const wordScene = title({ minFontSize: 10 }, "Supercalifragilistic")
    const word = yield* drawn(wordScene)
    const wordInk = word.boxOf("#FFFFFF")
    expect(wordInk === undefined ? Infinity : wordInk.right - wordInk.left).toBeLessThanOrEqual(200)
    expect(fontSizeOf(wordScene)).toBeCloseTo(200 / 20 / 0.6, 1)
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
            .geometry({ at: { x: 40, y: 20 } })
            .style({ transform: { origin: { x: 0, y: 0 }, scale: 2 } })
            .children(
              h.group.row().geometry({ width: 100, height: 40 }).children(cell(h, "#FF0000"), cell(h, "#00FF00")),
            ),
          h.group
            .row({ gap: 10 })
            .geometry({ at: { x: 10, y: 120 } })
            .children(
              h.group
                .column()
                .geometry({ width: 20, height: 30 })
                .style({ transform: { rotation: 90 }, fill: "#0000FF" }),
              h.group.column().geometry({ width: 30, height: 10 }).style({ fill: "#FFFF00" }),
              h.group
                .column()
                .geometry({ width: 20, height: 20 })
                .style({ translate: { x: 0, y: 30 }, fill: "#FF00FF" }),
              h.group
                .column()
                .geometry({ width: 20, height: 20 })
                .style({ transform: { scale: 0.5 }, fill: "#00FFFF" }),
              h.group.column().geometry({ width: 20, height: 20 }).style({ fill: "#FFFFFF" }),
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
          h.group
            .row({ justify: justify })
            .geometry({ width: 220, height: 20 })
            .children(
              h.group.column().geometry({ width: 20, height: 20 }).style({ fill: "#FF0000" }),
              h.group.column().geometry({ width: 20, height: 20 }).style({ fill: "#00FF00" }),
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
        h.group
          .row()
          .geometry({ width: 220, height: 60 })
          .children(
            cell(h, "#FF0000").children(
              h.label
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
          h.group
            .column()
            .geometry({ at: { x: 10, y: 0 }, width: 100, height: 40 })
            .children(h.rect.geometry({ width: 200, height: 10 }).style({ fill: "#FF0000" })),
          h.group
            .column({ padding: 4 })
            .geometry({ at: { x: 20, y: 60 } })
            .style({ fill: "#0000FF" })
            .children(h.rect.geometry({ width: 10, height: 10 }).style({ fill: "#00FF00" })),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Over, {}, { width: 240, height: 80 })
    const over = yield* drawn(scene)
    expect(over.boxOf("#FF0000")).toEqual({ left: 10, top: 0, right: 210, bottom: 10 })
    expect(over.boxOf("#0000FF")).toEqual({ left: 20, top: 60, right: 38, bottom: 78 })
    expect(over.boxOf("#00FF00")).toEqual({ left: 24, top: 64, right: 34, bottom: 74 })
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a centered column's middle where it was when it's given a size", () =>
  Effect.gen(function* () {
    const Centered = Video.view({
      name: "Centered",
      props: Schema.Struct({ sized: Schema.Boolean }),
      view: (h) => {
        const { sized } = h.props
        const column = h.group
          .column({ align: "center", justify: "center" })
          .geometry({ at: { x: 160, y: 90 }, anchor: "center", ...(sized ? { width: 320, height: 180 } : {}) })
        return (sized ? column.style({ fill: "#202020" }) : column).children(
          h.rect.geometry({ width: 20, height: 40 }).style({ fill: "#FF0000" }),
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

it.effect("pads a column by side, and fills a child across inside its padding", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Merged",
      props: Schema.Struct({}),
      view: (h) =>
        h.group(
          h.group
            .column({ padding: { top: 10, x: 5 } })
            .geometry({ width: 100, height: 50 })
            .style({ fill: "#FF0000", radius: 0 })
            .children(h.rect.geometry({ width: "fill", height: 4 }).style({ fill: "#00FF00" })),
        ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 120, height: 60 })
    const merged = yield* drawn(scene)
    expect(merged.boxOf("#FF0000")).toEqual({ left: 0, top: 0, right: 100, bottom: 50 })
    // Filling the box across less its padding: 5 on either side, 10 above.
    expect(merged.boxOf("#00FF00")).toEqual({ left: 5, top: 10, right: 95, bottom: 14 })
  }).pipe(Effect.provide(services)),
)

it.effect("fits text with a smallest size to the height the rest of its column leaves it", () =>
  Effect.gen(function* () {
    const Fitted = Video.view({
      name: "Fitted",
      props: Size,
      view: (h) => {
        const { width, height } = h.props
        return h.group
          .column({ padding: 10, gap: 10 })
          .geometry({ width, height })
          .children(
            h.label
              .style({ fontSize: 60, fill: "#FFFFFF", font: Mono, minFontSize: 8 })
              .children("a title that has to fit"),
            h.group.column().geometry({ height: 40, width: "fill" }).style({ fill: "#FF0000" }),
          )
      },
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

/** A frame laid out: each node as `Inspect.layout` says it lands, and what layout found. */
const laidOf = Effect.fnUntraced(function* (scene: Scene.Frame) {
  const { loaded } = yield* skia()
  const laid = Inspect.layout(scene, loaded.fonts, new Map())
  return {
    laid,
    findings: Layout.lay(scene, loaded.fonts, new Map()).findings,
    at: (node: string) => laid.find((entry) => entry.node === node),
  }
})

it.effect("says where each node lands, the size its text is drawn at, and what doesn't fit its box", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Laid",
      props: Schema.Struct({}),
      view: (h) =>
        h.group
          .column({ padding: 10 })
          .geometry({ at: { x: 20, y: 10 }, width: 200, height: 60 })
          .children(
            h.label
              .geometry({ maxHeight: 30 })
              .style({ fontSize: 40, fill: "#FFFFFF", font: Mono, minFontSize: 30 })
              .children("much too long to fit"),
            h.rect.geometry({ width: 50, height: 10 }).style({ fill: "#FF0000" }),
          ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 320, height: 180 })
    const { laid, findings, at } = yield* laidOf(scene)
    const title = laid.find(({ kind }) => kind === "Text")
    const rect = laid.find(({ kind }) => kind === "Rect")
    // The column, in the frame's pixels.
    expect(at("r")?.place).toEqual({ left: 20, top: 10, right: 220, bottom: 70 })
    // Wrapped at the column's width less its padding, it can't shrink below 30 px: its lines run
    // past the 30 it may take, which layout says.
    expect(title?.text).toMatchObject({ text: "much too long to fit", fontSize: 30, fits: true })
    expect(title?.text?.lines?.bottom ?? 0).toBeGreaterThan(70)
    expect(findings).toMatchObject([{ kind: "overflow", node: title?.node }])
    expect(title?.place).toMatchObject({ left: 30, top: 20, bottom: 50 })
    // Under the title's box, where the column puts it.
    expect(rect?.place).toEqual({ left: 30, top: 50, right: 80, bottom: 60 })
  }).pipe(Effect.provide(services)),
)

it.effect("lays out nothing under a mask that lets nothing through, and what its stroke lets through", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Overflowing",
      props: Schema.Struct({}),
      view: (h) =>
        h.group
          .column()
          .geometry({ width: 100, height: 40 })
          .children(h.rect.geometry({ width: 100, height: 100 }).style({ fill: "#FFFFFF" })),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 320, height: 180 })
    const overflowing = (frame: Scene.Frame) =>
      laidOf(frame).pipe(Effect.map(({ laid }) => laid.some(({ overflows }) => overflows !== undefined)))
    expect(yield* overflowing(scene)).toBe(true)
    const masked = Scene.Frame({ width: 320, height: 180, root: { _tag: "Group", mask: [], children: [scene.root] } })
    expect((yield* laidOf(masked)).laid).toEqual([])
    // A mask whose shape lies past the clip, but whose stroke reaches into it, lets that much through.
    const stroked = Scene.Frame({
      width: 320,
      height: 180,
      root: {
        _tag: "Group",
        clip: { x: 0, y: 0, width: 100, height: 180 },
        mask: [
          Scene.Rect({
            at: { x: 110, y: 0 },
            width: 10,
            height: 100,
            fill: "#FFFFFF",
            stroke: { color: "#FFFFFF", width: 40 },
          }),
        ],
        children: [scene.root],
      },
    })
    expect(yield* overflowing(stroked)).toBe(true)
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
            children: [Scene.Rect({ at: { x: 110, y: 0 }, width: 10, height: 100, fill: "#FFFFFF" })],
          },
        ],
        children: [scene.root],
      },
    })
    expect(yield* overflowing(shadowed)).toBe(true)
    const cast = (yield* drawn(shadowed)).boxOf("#FFFFFF")
    expect(cast?.left).toBe(80)
    expect(cast?.right ?? 0).toBeGreaterThanOrEqual(90)
    expect(cast?.right ?? Infinity).toBeLessThanOrEqual(91)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a column's size when its padding is bigger than it, and says so", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Padded",
      props: Schema.Struct({}),
      view: (h) =>
        h.group
          .column({ padding: 60 })
          .geometry({ width: 100, height: 40 })
          .style({ fill: "#FF0000" })
          .children(h.rect.geometry({ width: 10, height: 10 }).style({ fill: "#00FF00" })),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 320, height: 180 })
    const { findings, at } = yield* laidOf(scene)
    // The size it's given, whatever its padding leaves inside: what it holds runs past it.
    expect(at("r")?.place).toEqual({ left: 0, top: 0, right: 100, bottom: 40 })
    expect(findings.map(({ kind, node }) => [kind, node])).toEqual([
      ["overflow", "r"],
      ["overflow", "r.0"],
    ])
    expect(at("r.0")?.overflows).toEqual({ left: 0, top: 0, right: 100, bottom: 40 })
    const padded = yield* drawn(scene)
    expect(padded.boxOf("#FF0000")).toEqual({ left: 0, top: 0, right: 100, bottom: 40 })
  }).pipe(Effect.provide(services)),
)

it.effect("moves a child by its translate, not its place, and leaves where it's moved to its author", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Moved",
      props: Schema.Struct({}),
      view: (h) =>
        h.group
          .column()
          .geometry({ width: 100, height: 100 })
          .children(
            h.group
              .column()
              .geometry({ width: 20, height: 20 })
              .style({ translate: { x: 200, y: 0 }, fill: "#FF0000" }),
          ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 320, height: 180 })
    const { findings, at } = yield* laidOf(scene)
    // Placed at the column's top-left, drawn from 200 to 220: a move, as a slide in is, isn't overflow.
    expect(at("r.0")?.place).toEqual({ left: 0, top: 0, right: 20, bottom: 20 })
    expect(at("r.0")?.box).toEqual({ left: 200, top: 0, right: 220, bottom: 20 })
    expect(at("r.0")?.overflows).toBeUndefined()
    expect(findings).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("gives no gap to text at no size in a column", () =>
  Effect.gen(function* () {
    const hidden = Scene.Text({ fontSize: 0, fill: "#FFFFFF", family: mono.family, minFontSize: 1, text: "gone" })
    const cell: Scene.Node = { _tag: "Group", layout: { direction: "column" }, grow: 1, children: [] }
    const scene = Scene.Frame({
      width: 200,
      height: 200,
      root: Scene.Group({
        children: [
          { _tag: "Group", layout: { direction: "column", gap: 10 }, width: 50, height: 100, children: [hidden, cell] },
        ],
      }),
    })
    // The cell takes the whole height, as it does without the text.
    expect((yield* laidOf(scene)).at("r.0.1")?.place).toMatchObject({ top: 0, bottom: 100 })
  }).pipe(Effect.provide(services)),
)

it.effect("gives text that fits the height another fitting text in its column doesn't need", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Shared",
      props: Schema.Struct({}),
      view: (h) =>
        h.group
          .column()
          .geometry({ width: 400, height: 120 })
          .children(
            h.label.style({ fontSize: 20, fill: "#FFFFFF", font: Mono, minFontSize: 10 }).children("small"),
            h.label.style({ fontSize: 60, fill: "#FFFFFF", font: Mono, minFontSize: 50 }).children("large"),
          ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 400, height: 120 })
    const { laid, findings } = yield* laidOf(scene)
    // Both fit at their own sizes: half the column each would shrink the large one.
    expect(laid.flatMap(({ text }) => (text === undefined ? [] : [text]))).toMatchObject([
      { text: "small", fontSize: 20, fits: true },
      { text: "large", fontSize: 60, fits: true },
    ])
    expect(findings).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("fills children across to what the widest or the tallest gives a column or a row without a size", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Intrinsic",
      props: Schema.Struct({}),
      view: (h) =>
        h.group(
          h.group
            .column()
            .children(
              h.rect.geometry({ width: 100, height: 10 }).style({ fill: "#FF0000" }),
              h.rect.geometry({ width: "fill", height: 10 }).style({ fill: "#00FF00" }),
            ),
          h.group
            .row()
            .geometry({ at: { x: 0, y: 40 } })
            .children(
              h.rect.geometry({ width: 10, height: 100 }).style({ fill: "#0000FF" }),
              h.rect.geometry({ width: 10, height: "fill" }).style({ fill: "#FFFF00" }),
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 160, height: 160 })
    const filled = yield* drawn(scene)
    // As wide as the widest in a column, as tall as the tallest in a row.
    expect(filled.boxOf("#00FF00")).toEqual({ left: 0, top: 10, right: 100, bottom: 20 })
    expect(filled.boxOf("#FFFF00")).toEqual({ left: 10, top: 40, right: 20, bottom: 140 })
  }).pipe(Effect.provide(services)),
)

it.effect("fits a label to its height with its badges' padding", () =>
  Effect.gen(function* () {
    const label: Scene.Node = {
      ...Scene.Text({
        at: { x: 0, y: 40 },
        anchor: { y: "baseline" },
        fontSize: 20,
        fill: "#FFFFFF",
        family: mono.family,
        maxHeight: 50,
        minFontSize: 1,
        text: "a",
      }),
      runs: [{ text: "a", box: { fill: "#FF0000", padding: { x: 4, y: 20 } } }],
    }
    const { laid, findings } = yield* laidOf(
      Scene.Frame({ width: 160, height: 160, root: Scene.Group({ children: [label] }) }),
    )
    const text = laid.find(({ kind }) => kind === "Text")
    // The badge is 40 pixels of padding and a line: the line shrinks to the 10 left.
    expect(findings).toEqual([])
    expect(text?.text?.fontSize ?? Infinity).toBeLessThan(10)
    const box = text?.box
    expect(box === undefined ? Infinity : box.bottom - box.top).toBeLessThanOrEqual(50 + 1e-6)
    expect(box === undefined ? 0 : box.bottom - box.top).toBeGreaterThan(48)
  }).pipe(Effect.provide(services)),
)

it.effect("gives text that fits the height another fitting text's smallest size leaves it", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Floors",
      props: Schema.Struct({}),
      view: (h) =>
        h.group
          .column()
          .geometry({ width: 1000, height: 150 })
          .children(
            h.label.style({ fontSize: 100, fill: "#FFFFFF", font: Mono, minFontSize: 80 }).children("a"),
            h.label.style({ fontSize: 100, fill: "#FFFFFF", font: Mono, minFontSize: 10 }).children("b"),
          ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 1000, height: 150 })
    const { laid, findings } = yield* laidOf(scene)
    const [first, second] = laid.flatMap(({ text }) => (text === undefined ? [] : [text]))
    // The first can't go below 80 px; the second takes what that leaves, and both fit.
    expect(first).toMatchObject({ text: "a", fontSize: 80, fits: true })
    expect(second?.fits).toBe(true)
    expect(second?.fontSize ?? 0).toBeGreaterThan(20)
    expect(findings).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("says where a mask's nodes land and the size its text is drawn at", () =>
  Effect.gen(function* () {
    const title = Scene.Text({
      at: { x: 0, y: 40 },
      anchor: { y: "baseline" },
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
            at: { x: 10, y: 0 },
            mask: [title],
            children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 200, height: 60, fill: "#FF0000" })],
          },
          {
            _tag: "Group",
            at: { x: 20, y: 0 },
            mask: [title],
            layout: { direction: "column" },
            width: 200,
            height: 60,
            children: [Scene.Rect({ width: 200, height: 60, fill: "#FF0000" })],
          },
        ],
      }),
    })
    const { findings, at } = yield* laidOf(scene)
    // In the group's coordinates, as it's drawn: it can't shrink below 30 px to fit its 30 high.
    for (const [node, left] of [
      ["r.0~0", 10],
      ["r.1~0", 20],
    ] as const) {
      const masked = at(node)
      expect(masked?.text).toMatchObject({ text: "masked", fontSize: 30 })
      expect(masked?.box?.left).toBe(left)
    }
    expect(findings.map(({ kind, node }) => [kind, node])).toEqual([
      ["overflow", "r.0~0"],
      ["overflow", "r.1~0"],
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("wraps a boxed label in a column inside its group's padding, and keeps the spaces it starts with", () =>
  Effect.gen(function* () {
    const column = (width: number, text: Scene.Node): Scene.Frame =>
      Scene.Frame({
        width: 200,
        height: 200,
        root: Scene.Group({
          children: [{ _tag: "Group", layout: { direction: "column" }, width: width, children: [text] }],
        }),
      })
    const style = { fontSize: 20, fill: "#FFFFFF", family: mono.family }
    const placeOf = (scene: Scene.Frame, node: string) => laidOf(scene).pipe(Effect.map(({ at }) => at(node)?.place))
    // 0.6 em a letter: "aaaa aaaa" is 108 px, and 128 with its padding, too wide for 110.
    const boxed = yield* placeOf(
      column(
        110,
        Scene.Group({
          layout: { direction: "overlap", padding: 10 },
          fill: "#FF0000",
          children: [Scene.Text({ ...style, text: "aaaa aaaa" })],
        }),
      ),
      "r.0.0",
    )
    expect(boxed === undefined ? Infinity : boxed.right - boxed.left).toBeLessThanOrEqual(110)
    expect(boxed === undefined ? 0 : boxed.bottom - boxed.top).toBeGreaterThan(68)
    // Four spaces and a letter are drawn 60 px wide, and measured so.
    const spaced = yield* placeOf(column(100, Scene.Text({ ...style, text: "    a" })), "r.0.0")
    expect(spaced === undefined ? 0 : spaced.right - spaced.left).toBeCloseTo(60, 6)
    // Where the text wraps, the spaces at the break belong to neither line.
    const wrapped = yield* placeOf(column(100, Scene.Text({ ...style, text: "  aaaa      aaaa" })), "r.0.0")
    expect(wrapped === undefined ? 0 : wrapped.right - wrapped.left).toBeCloseTo(72, 6)
  }).pipe(Effect.provide(services)),
)

it.effect(
  "tells what a row or a column places past its box by what shows, turned or not: a line, not what a mask or a clip hides",
  () =>
    Effect.gen(function* () {
      const past = (root: Scene.Node, node: string) =>
        laidOf(Scene.Frame({ width: 320, height: 180, root: Scene.Group({ children: [root] }) })).pipe(
          Effect.map(({ at }) => at(node)?.overflows !== undefined),
        )
      const overflows = (child: Scene.Node) =>
        past({ _tag: "Group", layout: { direction: "row" }, width: 100, height: 40, children: [child] }, "r.0.0")
      // A line has no area, but runs 100 px past the row.
      expect(yield* overflows(Scene.Path({ d: "M0 0 H200", stroke: { color: "#FFFFFF", width: 4 } }))).toBe(true)
      expect(yield* overflows(Scene.Path({ d: "M0 20 H90", stroke: { color: "#FFFFFF", width: 4 } }))).toBe(false)
      // A square past the row, under a mask that paints nothing, or only within the row.
      const square = Scene.Rect({ at: { x: 0, y: 0 }, width: 100, height: 100, fill: "#FFFFFF" })
      const under = (mask: ReadonlyArray<Scene.Node>): Scene.Node => ({ _tag: "Group", mask, children: [square] })
      expect(yield* overflows(under([]))).toBe(false)
      expect(
        yield* overflows(under([Scene.Rect({ at: { x: 0, y: 0 }, width: 100, height: 40, fill: "#FFFFFF" })])),
      ).toBe(false)
      expect(
        yield* overflows(under([Scene.Rect({ at: { x: 0, y: 0 }, width: 100, height: 80, fill: "#FFFFFF" })])),
      ).toBe(true)
      // A square with neither fill nor stroke paints nothing, though it takes its place.
      expect(yield* overflows(Scene.Rect({ width: 100, height: 100 }))).toBe(false)
      // A column clipped to its box, turned: what its clip cuts away doesn't show, however it's turned.
      const block = Scene.Rect({ width: 100, height: 100, fill: "#FFFFFF" })
      const column = (extra: Partial<Scene.Group>): Scene.Node => ({
        _tag: "Group",
        ...extra,
        layout: { direction: "column" },
        width: 100,
        height: 40,
        children: [block],
      })
      for (const rotation of [0, 45]) {
        expect(
          yield* past(
            column({
              at: { x: 100, y: 60 },
              ...(rotation === 0 ? {} : { transform: { rotation } }),
              clip: { x: 0, y: 0, width: 100, height: 40 },
            }),
            "r.0.0",
          ),
        ).toBe(false)
      }
      // A column masked to its box, or inside a group masked so: the mask hides what runs past it.
      const box = Scene.Rect({ at: { x: 0, y: 0 }, width: 100, height: 40, fill: "#FFFFFF" })
      expect(yield* past(column({ mask: [box] }), "r.0.0")).toBe(false)
      expect(yield* past({ _tag: "Group", mask: [box], children: [column({})] }, "r.0.0.0")).toBe(false)
      expect(
        yield* past(
          column({ mask: [Scene.Rect({ at: { x: 0, y: 0 }, width: 100, height: 80, fill: "#FFFFFF" })] }),
          "r.0.0",
        ),
      ).toBe(true)
      // A line past a row still runs past it once the row is turned.
      const line = Scene.Path({ d: "M0 0 H200", stroke: { color: "#FFFFFF", width: 4 } })
      for (const rotation of [0, 90, 30]) {
        expect(
          yield* past(
            {
              _tag: "Group",
              at: { x: 160, y: 20 },
              transform: { origin: { x: 0, y: 0 }, rotation },
              layout: { direction: "row" },
              width: 100,
              height: 40,
              children: [line],
            },
            "r.0.0",
          ),
        ).toBe(true)
      }
      // A group in it clipped to its box, by a rectangle or a path, shows nothing past it.
      expect(
        yield* overflows({ _tag: "Group", clip: { x: 0, y: 0, width: 100, height: 40 }, children: [square] }),
      ).toBe(false)
      expect(yield* overflows({ _tag: "Group", clip: { d: "M0 0H100V40H0Z" }, children: [square] })).toBe(false)
      // A group squashed to nothing in it draws nothing, so runs past nothing.
      expect(
        yield* overflows({ _tag: "Group", transform: { origin: { x: 0, y: 0 }, scaleX: 0 }, children: [square] }),
      ).toBe(false)
    }).pipe(Effect.provide(services)),
)
