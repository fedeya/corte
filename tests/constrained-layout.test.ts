import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Scene, Video, VideoUI } from "corte"
import { mono, resvg } from "./support.ts"

const Size = Schema.Struct({ width: Schema.Finite, height: Schema.Finite })

/** A scene drawn over black, and where each color lands: the box around its pixels. */
const drawn = Effect.fnUntraced(function* (scene: Scene.Frame) {
  const { look } = yield* resvg()
  const viewport = { width: scene.width, height: scene.height }
  const backdrop = Scene.rect({ x: 0, y: 0, width: viewport.width, height: viewport.height, fill: "#000000" })
  const frame = Scene.frame(viewport, Scene.group([backdrop, scene.root]))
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
  }).pipe(Effect.provide(BunServices.layer)),
)

const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ ...Size.fields, title: Schema.String }),
  view: (h, { width, height, title }) =>
    h.stack
      .size({ width, height })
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
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("shrinks a long title to fit its box, down to its smallest size, past which it overflows", () =>
  Effect.gen(function* () {
    const title = (style: Partial<Scene.TextStyle>, text: string) =>
      Scene.frame(
        { width: 320, height: 180 },
        Scene.group([
          Scene.text(
            { x: 20, y: 40, fontSize: 48, fill: "#FFFFFF", family: mono.family, maxWidth: 200, ...style },
            text,
          ),
        ]),
      )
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
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("lays out inside transformed groups, and a turned stack by the box it takes turned", () =>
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
            .translateBy({ x: 10, y: 140 })
            .children(
              h.stack.size({ width: 20, height: 30 }).transform({ rotation: 90 }).box({ fill: "#0000FF" }),
              h.stack.size({ width: 30, height: 10 }).box({ fill: "#FFFF00" }),
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, { width: 320, height: 180 })
    const nested = yield* drawn(scene)
    expect(nested.boxOf("#FF0000")).toEqual({ left: 40, top: 20, right: 140, bottom: 100 })
    expect(nested.boxOf("#00FF00")).toEqual({ left: 140, top: 20, right: 240, bottom: 100 })
    // Turned a quarter, the 20 × 30 box takes 30 × 20, and the next one starts after it.
    expect(nested.boxOf("#0000FF")).toEqual({ left: 10, top: 140, right: 40, bottom: 160 })
    expect(nested.boxOf("#FFFF00")).toEqual({ left: 40, top: 140, right: 70, bottom: 150 })
  }).pipe(Effect.provide(BunServices.layer)),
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
    // a size is drawn around its children.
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
    expect(over.boxOf("#0000FF")).toEqual({ left: 16, top: 56, right: 34, bottom: 74 })
    expect(over.boxOf("#00FF00")).toEqual({ left: 20, top: 60, right: 30, bottom: 70 })
  }).pipe(Effect.provide(BunServices.layer)),
)
