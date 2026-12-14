import { expect, expectTypeOf, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Pixels, Space, Video, VideoUI, Filters } from "corte-video"
import type { View } from "effect/ui"
import { fonts, skia, services } from "../../../tests/support.ts"
import * as Sksl from "../src/pixels/sksl.ts"
import { PrepareId } from "../src/pixels/sources.ts"

const beads = Pixels.input.list("beads", { size: 4, max: 12 })
const value = Pixels.declare`float value(int i) { return ${beads.load}(i).x; }`
const sum = Pixels.declare`float sum() {
  float n=0.;
  for(int i=0; i<${beads.max}; ++i) {
    if (i < ${beads.count}()) n+=${value}(i);
  }
  return n;
}`
const other = Pixels.declare`float value(int i) { return 0.25; }`
const total = Pixels.sksl`${sum}()+${other}(0)`
const Lens = Pixels.source("Lens", {
  sksl: Pixels.sksl`half4 main(float2 p) {
  return half4(${total},${sum}(),${value}(11),1.);
}`,
})
const pack = (count: number) => Pixels.list(Array.from({ length: count }, () => [0.0625, -4, 3, 0]).flat(), { size: 4 })
it.effect("nested declarations share their list, including an empty list and a ninth bead", () =>
  Effect.gen(function* () {
    const drawer = yield* Lens[PrepareId]
    const canvas = { width: 1, height: 1, rgba: new Uint8Array(4) }
    for (const count of [9, 0, 12]) {
      yield* drawer.fill(canvas, Lens.with({ beads: pack(count) }).params)
      expect(canvas.rgba[0]).toBeCloseTo((0.25 + count / 16) * 255, 0)
      expect(canvas.rgba[1]).toBeCloseTo((count / 16) * 255, 0)
      expect(canvas.rgba[2]).toBe(count === 12 ? 16 : 0)
    }
    const failure = yield* Effect.flip(drawer.fill(canvas, Lens.with({ beads: pack(13) }).params))
    expect(failure.message).toMatch(/Lens.*beads.*13.*12/)
  }).pipe(Effect.provide(services)),
)

it.effect("hands one packed buffer to every program reading it and keeps only its key in JSON", () =>
  Effect.gen(function* () {
    const signal = Pixels.input.grid("signal", { dimensions: 1 })
    const Trace = Pixels.source("Trace", {
      sksl: Pixels.sksl`half4 main(float2 p) { return half4(${signal.load}(0)); }`,
    })
    const samples = new Float32Array(4096).fill(0.25)
    const field = Pixels.grid(samples, { cells: [4096], low: [0], high: [1] })
    const { params } = Trace.with({ signal: field })
    samples[0] = 1
    const json = JSON.stringify(params)
    expect(json.length).toBeLessThan(300)
    expect(json).not.toContain("0.25")
    const drawer = yield* Trace[PrepareId]
    const bind = Sksl.preparedSources.get(drawer)
    if (bind === undefined) return expect.unreachable()
    const table = new Sksl.Fields()
    const first = yield* table.register(yield* bind(params, []))
    const next = yield* table.register(yield* bind(Trace.with({ signal: field }).params, []))
    expect(next.images).toEqual(first.images)
    expect(table.buffers).toHaveLength(1)
    expect(table.buffers[0]).toBe(field.values)
    expect(table.buffers[0]?.[0]).toBe(0.25)
    const descriptor = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Json))(json)
    const missing = yield* Effect.flip(table.register(yield* bind(descriptor, [])))
    expect(missing.message).toMatch(/Trace.*signal.*with/)
  }).pipe(Effect.provide(services)),
)

const curve = Pixels.input.grid("curve", { dimensions: 1 })
const map = Pixels.input.grid("map", { dimensions: 2, size: 2, edge: "repeat" })
const noise = Pixels.input.picture("noise")
const sample = Pixels.declare`float shade(float2 uv) { return ${noise.sample}(uv).r; }`
const Tint = Pixels.filter("Tint", {
  params: Schema.Struct({ cell: Schema.Tuple([Schema.Int, Schema.Int]) }),
  sksl: Pixels.sksl`half4 main(float2 p) {
    float2 v=${map.load}(cell);
    return layer.eval(p)*half4(${sample}(p/layerSize), ${curve.sample}(0.25), v.x+v.y, 1.);
  }`,
})
const line = Pixels.grid([0, 1], { cells: [2], low: [0], high: [1], at: "corners" })
const field = Pixels.grid([0, 0, 0, 0, 2, -1.5, 0, 0], { cells: [2, 2], low: [0, 0], high: [1, 1], size: 2 })
const screen = { width: 64, height: 32 }
const Paint = Video.view({
  name: "Paint",
  props: Schema.Struct({ mixed: Schema.Boolean }),
  view: (h) => {
    const mask = Video.texture(
      { width: 2, height: 1 },
      h.group
        .row()
        .children(
          h.rect.geometry({ width: 1, height: 1 }).style({ fill: "white" }),
          h.rect.geometry({ width: 1, height: 1 }).style({ fill: "black" }),
        ),
    )
    return h.layer
      .geometry(screen)
      .style({
        fill: "white",
        filters: [
          Tint.with({ cell: [2, 1], curve: line, map: field, noise: mask }),
          h.props.mixed && Filters.Grain.with({ amount: 0 }),
        ],
      })
  },
})
it.effect("filters read raw signed grid values, corners and a separately sized picture on native and mixed paths", () =>
  Effect.gen(function* () {
    const { look } = yield* skia({ ...fonts, sources: [Tint] })
    for (const mixed of [false, true]) {
      const { scene } = yield* VideoUI.prerender(Paint, { mixed }, screen)
      const picture = yield* look(scene)
      expect(picture.at(4, 5)).toEqual([255, 64, 128])
      expect(picture.at(60, 5)).toEqual([0, 64, 128])
    }
  }).pipe(Effect.provide(services)),
)

it.effect("keeps drawings separate across passes, including a replaced filter chain", () =>
  Effect.gen(function* () {
    const Blend = Pixels.filter("Blend", {
      sksl: Pixels.sksl`half4 main(float2 p) {
        return mix(layer.eval(p), ${noise.sample}(p/layerSize), 0.5);
      }`,
    })
    const Stack = Video.view({
      name: "Stack",
      view: (h) => {
        const pass = (fill: string) => Blend.with({ noise: h.rect.geometry(screen).style({ fill }) })
        return h.layer
          .geometry(screen)
          .style({ fill: "black", filters: [pass("white")] })
          .style({ filters: [pass("red"), false, [pass("blue")]] })
      },
    })
    const { scene } = yield* VideoUI.prerender(Stack, {}, screen)
    const { look } = yield* skia({ ...fonts, sources: [Blend] })
    const pixel = (yield* look(scene)).at(4, 5)
    expect(pixel[0]).toBeCloseTo(64, 0)
    expect(pixel[1]).toBe(0)
    expect(pixel[2]).toBeCloseTo(128, 0)
  }).pipe(Effect.provide(services)),
)

it.effect("refuses two inputs with one name and maps compiler errors to the shared function", () =>
  Effect.gen(function* () {
    const noiseSize = Pixels.input.picture("noiseSize")
    const pair = Pixels.source("Pair", {
      sksl: Pixels.sksl`half4 main(float2 p){return ${noise.sample}(p)+${noiseSize.sample}(p);}`,
    })
    yield* pair[PrepareId]
    const twin = Pixels.input.picture("noise")
    const conflict = Pixels.source("Conflict", {
      sksl: Pixels.sksl`half4 main(float2 p){return ${noise.sample}(p)+${twin.sample}(p);}`,
    })
    expect((yield* Effect.flip(conflict[PrepareId])).message).toContain("two inputs are named noise")
    const broken = Pixels.declare`float broken(float2 p) {
    return missing;
  }`
    const bad = Pixels.source("Bad", { sksl: Pixels.sksl`half4 main(float2 p){return half4(${broken}(p));}` })
    expect((yield* Effect.flip(bad[PrepareId])).message).toContain("broken error: 2:")
  }).pipe(Effect.provide(services)),
)

it.effect("an input created in a view has a module scope diagnostic", () =>
  Effect.gen(function* () {
    const Late = Video.view({
      name: "Late",
      view: (h) => {
        const photo = Pixels.input.picture("photo")
        const LateSource = Pixels.source("LateSource", {
          sksl: Pixels.sksl`half4 main(float2 p){return ${photo.sample}(p);}`,
        })
        return h.pixels.source(LateSource.with({ photo: h.rect }))
      },
    })
    const failure = yield* Effect.flip(VideoUI.prerender(Late, {}, screen))
    expect(failure.message).toContain("module scope")
  }).pipe(Effect.provide(services)),
)

it("only accepts the inputs the template reaches and forwards picture requirements", () => {
  const verify = (image: Video.Content<never, "Custom">) => {
    const call = Tint.with({ cell: [2, 1], curve: line, map: field, noise: Video.texture(screen, image) })
    const styled = Video.tags.layer.style({ filters: [false, [call]] }).children(Video.tags.rect)
    expectTypeOf<View.Requirements<typeof styled>>().toEqualTypeOf<"Custom">()
    const copy = Pixels.source("Copy", { sksl: Pixels.sksl`half4 main(float2 p){return ${noise.sample}(p);}` })
    const node = Video.tags.pixels.source(copy.with({ noise: image }))
    expectTypeOf<View.Requirements<typeof node>>().toEqualTypeOf<"Custom">()
    Lens.with({ beads: Space.list([1, 2, 3, 4], { size: 4 }) })
    Tint.with({ cell: [2, 1], curve: Space.grid([0], { cells: [1], low: [0], high: [1] }), map: field, noise: image })
    const extra = { beads: pack(1), bead: pack(1) }
    // @ts-expect-error unknown inputs are refused even through a variable
    Lens.with(extra)
    // @ts-expect-error a declaration reads the list
    Lens.with({})
    // @ts-expect-error four floats per bead
    Lens.with({ beads: Pixels.list([0]) })
    // @ts-expect-error the second field has two dimensions
    Tint.with({ cell: [2, 1], curve: line, map: line, noise: image })
    // @ts-expect-error the picture belongs in .with
    Video.tags.pixels.source(copy.with({ noise: image }), { noise: image })
    // @ts-expect-error a number belongs in params
    void Pixels.sksl`${42}`
    // @ts-expect-error a parameter cannot share the picture's name
    Pixels.source("Bad", { params: Schema.Struct({ noise: Schema.Finite }), sksl: Pixels.sksl`${noise.sample}` })
  }
  expect(verify).toBeDefined()
})
