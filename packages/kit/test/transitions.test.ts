import { expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import type { Component } from "effect/ui"
import { expectTypeOf } from "vitest"
import { Assets, Path, Scene, Text, Video, VideoUI } from "corte-video"
import { Typography } from "corte-video/kit"
import { services, skia } from "../../../tests/support.ts"

const size = { width: 540, height: 300 }
const fill = "#FFFFFF"
const region = Schema.decodeSync(Path.Region)
const ring = region("M-110 -80H90V40H-110Z M-60 -50V10H40V-50Z")
const same = (a: Uint8Array, b: Uint8Array) => a.every((byte, i) => byte === b[i])

it("keeps the reads of a patterned fill on both groups", () => {
  const Motif = Video.view({
    name: "Clock",
    reads: { time: Video.Time },
    view: (h) => h.rect.style({ opacity: h.reads.time.age }),
  })
  const title = (from: Text.Layout) =>
    Video.view({
      name: "Title",
      view: (h) => {
        const tile = h.pattern.geometry({ width: 12, height: 12 }).children(Motif(h, {}))
        return Typography.Rearrange(h, { from, to: from, progress: 0.4, fill: tile })
      },
    })
  const mark = Video.view({
    name: "Mark",
    view: (h) => {
      const tile = h.pattern.geometry({ width: 12, height: 12 }).children(Motif(h, {}))
      return Typography.ParticleMorph(h, { from: ring, to: ring, progress: 0.5, fill: tile })
    },
  })
  expectTypeOf<Component.Requirements<ReturnType<typeof title>>>().toEqualTypeOf<Component.Shared<"TimeProvider">>()
  expectTypeOf<Component.Requirements<typeof mark>>().toEqualTypeOf<Component.Shared<"TimeProvider">>()
})

it.effect("returns to the exact wrapped labels after a seek, with repeated ligatures, new letters and accents", () =>
  Effect.gen(function* () {
    const face = Assets.font(
      "Fell",
      new URL("../../../examples/cuadro/assets/fonts/IMFellEnglish-Italic.ttf", import.meta.url),
    )
    const { canvas, loaded } = yield* skia({ fonts: [face] })
    for (const width of [160, 400]) {
      const layout = (text: string) =>
        Result.getOrThrow(Text.layout(text, { fonts: loaded.fonts, fontSize: 50, width, textAlign: "center" }))
      const from = layout("office office")
      const to = layout("¡café!\noffice")
      expect(from.clusters.some((c) => c.end - c.start > 1)).toBe(true)
      const frame = (progress: number | Text.Layout) =>
        VideoUI.prerender(
          Video.view({
            name: "Title",
            view: (h) =>
              typeof progress === "number"
                ? Typography.Rearrange(h, { from, to, progress, fill }).geometry({ align: "center" })
                : h.label.layout(progress).geometry({ align: "center" }).style({ fill }),
          }),
          {},
          size,
        ).pipe(Effect.flatMap(({ scene }) => canvas.rgba(scene)))
      const mid = yield* frame(0.5)
      expect(mid.some((byte) => byte > 0)).toBe(true)
      expect(same(yield* frame(-1), yield* frame(from))).toBe(true)
      expect(same(yield* frame(2), yield* frame(to))).toBe(true)
      expect(same(mid, yield* frame(0))).toBe(false)
      expect(same(mid, yield* frame(0.5))).toBe(true)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("pairs each repeated letter once and lifts the crossing letters in opposite directions", () =>
  Effect.gen(function* () {
    const { loaded, look } = yield* skia()
    const layout = (text: string) => Result.getOrThrow(Text.layout(text, { fonts: loaded.fonts, fontSize: 48 }))
    const from = layout("AAB")
    const to = layout("BAA")
    const middle = (arc: number) =>
      VideoUI.prerender(
        Video.view({
          name: "Crossing",
          view: (h) => Typography.Rearrange(h, { from, to, progress: 0.5, fill, arc }).geometry({ align: "center" }),
        }),
        {},
        size,
      ).pipe(Effect.flatMap(({ scene }) => look(scene)))
    const flat = (yield* middle(0)).inkRows()
    const lifted = (yield* middle(45)).inkRows()
    expect(lifted[0]).toBeLessThan(Number(flat[0]))
    expect(lifted.at(-1)).toBeGreaterThan(Number(flat.at(-1)))
  }).pipe(Effect.provide(services)),
)

it.effect("centers negative shape coordinates, preserves a hole and retraces a seeded flight", () =>
  Effect.gen(function* () {
    const { loaded, canvas } = yield* skia()
    const from = Result.getOrThrow(Text.layout("LUNA", { fonts: loaded.fonts, fontSize: 94 }))
    const frame = (progress: number, seed = 42) =>
      VideoUI.prerender(
        Video.view({
          name: "Logo",
          view: (h) =>
            Typography.ParticleMorph(h, { from, to: ring, progress, seed, fill, spacing: 5 }).geometry({
              align: "center",
            }),
        }),
        {},
        size,
      ).pipe(Effect.flatMap(({ scene }) => canvas.rgba(scene)))
    const mid = yield* frame(0.5)
    const end = yield* frame(1)
    const red = (x: number, y: number) => end[(y * size.width + x) * 4]
    expect(red(270, 150)).toBe(0)
    expect(red(180, 150)).toBe(255)
    expect(red(360, 150)).toBe(255)
    expect(red(370, 150)).toBe(0)
    expect(same(mid, end)).toBe(false)
    expect(same(mid, yield* frame(0))).toBe(false)
    expect(same(mid, yield* frame(0.5, 43))).toBe(false)
    expect(same(mid, yield* frame(0.5))).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the default grid within the sampling budget for an 8K mark with a large hole", () =>
  Effect.gen(function* () {
    const outline = region("M0 0H7680V4320H0Z M24 24V4296H7656V24Z")
    const blank = Result.getOrThrow(Text.layout(" ", { fonts: (yield* skia()).loaded.fonts, fontSize: 60 }))
    const { scene } = yield* VideoUI.prerender(
      Video.view({
        name: "Wide",
        view: (h) => Typography.ParticleMorph(h, { from: blank, to: outline, progress: 0.5, fill }),
      }),
      {},
      size,
    )
    expect(scene.root.children[0]?._tag).toBe("Instances")
  }).pipe(Effect.provide(services)),
)

it.effect("paints a shared translucent letter once even when a new layout moves it", () =>
  Effect.gen(function* () {
    const { loaded, canvas } = yield* skia()
    const layout = (text: string) => Result.getOrThrow(Text.layout(text, { fonts: loaded.fonts, fontSize: 98 }))
    const from = layout("B")
    for (const to of [layout("B"), layout("    B")]) {
      for (const progress of [0.25, 0.5, 0.75]) {
        const { scene } = yield* VideoUI.prerender(
          Video.view({
            name: "Shared",
            view: (h) => Typography.Rearrange(h, { from, to, progress, fill: "#FFFFFF80" }),
          }),
          {},
          size,
        )
        const pixels = yield* canvas.rgba(scene)
        expect(pixels.reduce((peak, byte, i) => (i % 4 === 3 ? Math.max(peak, byte) : peak), 0)).toBe(128)
        expect(scene.root.children.filter((node) => node._tag === "Path" && node.opacity === 1)).toHaveLength(1)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect("mixes changing outlines without brightening their overlap or adding to the background", () =>
  Effect.gen(function* () {
    const { loaded, canvas } = yield* skia()
    const layout = (fontSize: number) => Result.getOrThrow(Text.layout("H", { fonts: loaded.fonts, fontSize }))
    const from = layout(90)
    const to = layout(104)
    for (const progress of [0.25, 0.5, 0.75]) {
      const { scene } = yield* VideoUI.prerender(
        Video.view({
          name: "Change",
          view: (h) =>
            h.group
              .style({ fill: "#0000FF" })
              .children(
                Typography.Rearrange(h, { from, to, progress, fill: "#FF000080", arc: 0 }).geometry({
                  align: "center",
                }),
              ),
        }),
        {},
        size,
      )
      const pixels = yield* canvas.rgba(scene)
      let peak = 0
      let error = 0
      for (let i = 0; i < pixels.length; i += 4) {
        const red = pixels[i] ?? 0
        if (red > peak) peak = red
        error = Math.max(error, Math.abs(red + (pixels[i + 2] ?? 0) - 255))
      }
      expect(error).toBeLessThanOrEqual(2)
      expect(peak).toBeGreaterThanOrEqual(127)
      expect(peak).toBeLessThanOrEqual(129)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a gradient across the whole title and follows a change in its width", () =>
  Effect.gen(function* () {
    const { loaded, canvas } = yield* skia()
    const layout = (width: number) =>
      Result.getOrThrow(Text.layout("HH", { fonts: loaded.fonts, fontSize: 100, width }))
    const from = layout(200)
    const gradient = Scene.Paint.Linear({
      from: { x: 0, y: 0 },
      to: { x: "100%", y: 0 },
      stops: [
        { offset: 0, color: "#000000" },
        { offset: 1, color: "#FFFFFF" },
      ],
    })
    const shade = (to: Text.Layout, progress: number) =>
      VideoUI.prerender(
        Video.view({
          name: "Gradient",
          view: (h) =>
            Typography.Rearrange(h, { from, to, progress, fill: gradient, arc: 0 }).geometry({ align: "center" }),
        }),
        {},
        size,
      ).pipe(
        Effect.flatMap(({ scene }) => canvas.rgba(scene)),
        Effect.map((pixels) => {
          let total = 0
          let count = 0
          for (let i = 0; i < pixels.length; i += 4) {
            if ((pixels[i + 3] ?? 0) < 250) continue
            total += pixels[i] ?? 0
            count++
          }
          return total / count
        }),
      )
    for (const to of [layout(200), layout(400)]) {
      const a = yield* shade(to, 0)
      const b = yield* shade(to, 1)
      for (const p of [0.01, 0.5, 0.99]) {
        const actual = yield* shade(to, p)
        expect(Math.abs(actual - (a * (1 - p) + b * p))).toBeLessThan(3)
      }
    }
  }).pipe(Effect.provide(services)),
)
