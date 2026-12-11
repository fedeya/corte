import { expect, it } from "@effect/vitest"
import { Effect, Predicate } from "effect"
import { Video, VideoUI } from "corte-video"
import { services } from "../../../tests/support.ts"

const viewport = { width: 600, height: 300 }

/** Every rect in a scene, depth first, with the width and height it was given. */
const rects = (node: unknown): ReadonlyArray<{ readonly width: unknown; readonly height: unknown }> => {
  const own =
    Predicate.isTagged(node, "Rect") && Predicate.hasProperty(node, "width") && Predicate.hasProperty(node, "height")
      ? [{ width: node.width, height: node.height }]
      : []
  const children = Predicate.hasProperty(node, "children") && Array.isArray(node.children) ? node.children : []
  return [...own, ...children.flatMap(rects)]
}

it.effect("gives a room the cell it's in, and draws again with it", () =>
  Effect.gen(function* () {
    // A swatch as wide as a tenth of its room, whichever grid it's in.
    const Swatch = Video.view({
      name: "Swatch",
      view: (h) => Video.room(h, (room) => h.rect.geometry({ width: room.width / 10, height: room.height / 10 })),
    })
    const Grid = Video.view({
      name: "Grid",
      view: (h) =>
        h.group
          .grid({ columns: 3 })
          .children(Swatch(h, { key: "a" }), Swatch(h, { key: "b" }), Swatch(h, { key: "c" })),
    })
    const { scene } = yield* VideoUI.prerender(Grid, {}, viewport)
    expect(rects(scene.root).map(({ width, height }) => `${String(width)}×${String(height)}`)).toEqual([
      "20×30",
      "20×30",
      "20×30",
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a room the size it was offered, whatever it draws", () =>
  Effect.gen(function* () {
    const Spill = Video.view({
      name: "Spill",
      view: (h) =>
        h.group.column().children(
          Video.room(h, (room) => h.rect.geometry({ width: room.width * 4, height: 40 })),
          h.rect.geometry({ width: 10, height: 10 }),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Spill, {}, viewport)
    // The room is the column's width: what it draws is four times that, and doesn't move the room.
    expect(rects(scene.root)[0]?.width).toBe(2400)
  }).pipe(Effect.provide(services)),
)

it.effect("lays out a room inside a room, a layout for each", () =>
  Effect.gen(function* () {
    const Nested = Video.view({
      name: "Nested",
      view: (h) =>
        Video.room(h, (outer) =>
          h.group
            .row()
            .geometry({ width: outer.width / 2, height: outer.height })
            .children(
              h.group
                .geometry({ grow: 1, height: "fill" })
                .children(Video.room(h, (inner) => h.rect.geometry({ width: inner.width, height: inner.height }))),
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Nested, {}, viewport)
    expect(rects(scene.root).map(({ width, height }) => `${String(width)}×${String(height)}`)).toEqual(["300×300"])
  }).pipe(Effect.provide(services)),
)

it.effect("names paths as the view drawn at the root when it fails", () =>
  Effect.gen(function* () {
    const Swatch = Video.view({ name: "Swatch", view: (h) => Video.room(h, () => h.rect) })
    const Grid = Video.view({
      name: "Grid",
      view: (h) => h.group.grid({ columns: 2 }).children(Swatch(h, {}), Swatch(h, {})),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Grid, {}, viewport))
    expect(error.message).toContain("/Grid")
    expect(error.message).not.toContain("Rooms")
  }).pipe(Effect.provide(services)),
)

it.effect("fills what a row leaves, as a node with a fill size does", () =>
  Effect.gen(function* () {
    const Beside = Video.view({
      name: "Beside",
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill" })
          .children(
            h.rect.geometry({ width: 100, height: 5 }),
            Video.room(h, (room) => h.rect.geometry({ width: room.width, height: 5 })),
          ),
    })
    const { scene } = yield* VideoUI.prerender(Beside, {}, viewport)
    expect(rects(scene.root).map(({ width }) => width)).toEqual([100, 500])
  }).pipe(Effect.provide(services)),
)

it.effect("tells two rooms in one view apart by their keys", () =>
  Effect.gen(function* () {
    const Split = Video.view({
      name: "Split",
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.group
              .geometry({ width: 200, height: "fill" })
              .children(Video.room(h, { key: "left" }, (room) => h.rect.geometry({ width: room.width, height: 1 }))),
            h.group
              .geometry({ width: 400, height: "fill" })
              .children(Video.room(h, { key: "right" }, (room) => h.rect.geometry({ width: room.width, height: 1 }))),
          ),
    })
    const { scene } = yield* VideoUI.prerender(Split, {}, viewport)
    expect(rects(scene.root).map(({ width }) => width)).toEqual([200, 400])
  }).pipe(Effect.provide(services)),
)

it.effect("gives a view that reads Video.Size the room it's in, a fraction of a pixel too", () =>
  Effect.gen(function* () {
    // Sized by what it's drawn in: the frame, or the room it's put in.
    const Bar = Video.view({
      name: "Bar",
      reads: { size: Video.Size },
      view: (h) => h.rect.geometry({ width: h.reads.size.width, height: h.reads.size.height / 10 }),
    })
    const Thirds = Video.view({
      name: "Thirds",
      view: (h) =>
        h.group.grid({ columns: 3 }).children(
          Video.room(h, { key: "a" }, () => Bar(h, {})),
          Video.room(h, { key: "b" }, () => Bar(h, {})),
          Video.room(h, { key: "c" }, () => Bar(h, {})),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Thirds, {}, { width: 700, height: 300 })
    const bars = rects(scene.root)
    expect(bars).toHaveLength(3)
    for (const { width, height } of bars) {
      expect(width).toBeCloseTo(700 / 3, 9)
      expect(height).toBe(30)
    }
  }).pipe(Effect.provide(services)),
)
