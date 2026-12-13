import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Movie, Video } from "corte-video"
import * as Direct from "corte-video/Movie"
import { Inter, services } from "../../../tests/support.ts"

const video = { width: 200, height: 100, fps: 10 }
const frame = Film.FrameIndex.make(3)

it.effect("inspects a prepared scene in frame pixels without a rasterizer", () =>
  Effect.gen(function* () {
    const Card = Video.view({
      name: "Card",
      view: (h) =>
        h.group
          .geometry({ width: 100.25, height: 50 })
          .style({ clip: "box" })
          .children(h.rect.id("marker").geometry({ width: 150, height: 30 }).style({ fill: "#ffffff" })),
    })
    const film = Film.make({ video, timeline: () => Film.shot(Card, Effect.sleep("1 second")) })
    const prepared = yield* Film.prepare(film, undefined)
    const inspected: Movie.Inspection = yield* Direct.inspect(prepared, frame)
    expect(inspected.frame).toBe(frame)
    expect(inspected.time).toBe(0.3)
    expect(inspected.scene).toEqual(yield* prepared.sceneAt(frame))
    expect(inspected.errors).toEqual([])
    const marker = inspected.layout.find((node) => node.id === "marker")
    expect(marker?.place?.right).toBe(150)
    expect(marker?.box?.right).toBe(100.25)
    const card = inspected.views.find((entry) => entry.name === "Card")
    expect(card?.box.right).toBe(100.25)
    expect(inspected.layout.find((node) => node.node === card?.node)?.views).toContainEqual({
      name: "Card",
      instance: card?.instance,
    })
    const past = yield* Effect.flip(Movie.inspect(prepared, Film.FrameIndex.make(10)))
    expect(past).toMatchObject({ _tag: "FrameError", reason: { _tag: "FrameOutOfRangeError" } })
  }).pipe(Effect.provide(services)),
)

it.effect("distinguishes line width, truncation and text on a path", () =>
  Effect.gen(function* () {
    const Titles = Video.view({
      name: "Titles",
      view: (h) =>
        h.group(
          h.label
            .id("title")
            .geometry({ width: 80 })
            .style({ fontSize: 20, fill: "#ffffff", maxLines: 1 })
            .children("one two three four"),
          h.label.id("long").geometry({ width: 20 }).style({ fontSize: 20, fill: "#ffffff" }).children("unbreakable"),
          h.label
            .id("arc")
            .geometry({ path: { d: "M 0 40 Q 60 0 120 40" } })
            .style({ fontSize: 20, fill: "#ffffff" })
            .children("arc"),
        ),
    })
    const film = Film.make({ video, defaultFont: Inter, timeline: () => Film.shot(Titles, Effect.sleep("1 second")) })
    const prepared = yield* Film.prepare(film, undefined)
    const { layout, errors, findings } = yield* Movie.inspect(prepared, frame)
    expect(errors).toEqual([])
    const title: Movie.InspectedNode | undefined = layout.find((node) => node.id === "title")
    expect(title?.kind === "Text" && title.text.fits).toBe(true)
    expect(findings).toContainEqual(expect.objectContaining({ kind: "cut", node: title?.node }))
    expect(layout.find((node) => node.id === "long")?.text?.fits).toBe(false)
    const arc = layout.find((node) => node.id === "arc")
    expect(arc).toMatchObject({ kind: "TextPath", text: { text: "arc" } })
    expect(arc?.text?.fits).toBeUndefined()
  }).pipe(Effect.provide(services)),
)

it.effect("returns errors with the requested frame and the rest of the layout", () =>
  Effect.gen(function* () {
    const Missing = Video.view({
      name: "Missing",
      view: (h) =>
        h.group(
          h.rect.id("marker").geometry({ width: 10, height: 10 }).style({ fill: "#ffffff" }),
          h.path
            .moveTo({ x: 0, y: 0 })
            .lineTo(Video.ref("absent").point({ x: "end", y: "end" }))
            .style({ stroke: { paint: "#ffffff", width: 2 } }),
        ),
    })
    const film = Film.make({ video, timeline: () => Film.shot(Missing, Effect.sleep("1 second")) })
    const prepared = yield* Film.prepare(film, undefined)
    const { layout, errors } = yield* Movie.inspect(prepared, frame)
    expect(layout.some((entry) => entry.id === "marker")).toBe(true)
    expect(errors).toHaveLength(1)
    for (const error of errors) {
      const index: Film.FrameIndex = error.frame
      expect(index).toBe(frame)
      expect(error.detail).toContain("absent")
    }
  }).pipe(Effect.provide(services)),
)
