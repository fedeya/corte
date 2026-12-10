import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Pixels, Scene } from "corte-video"
import { fonts, skia, withGpu } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

// Pixels.shader: WGSL on the GPU, with its params as a uniform struct laid out from their Schema.

const drawn = <P, R>(
  source: Pixels.Source<P, R>,
  params: unknown,
  inputs: Pixels.Inputs = new Map(),
  width = 4,
  height = 2,
) =>
  Effect.gen(function* () {
    const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
    yield* (yield* source.prepare).fill(canvas, params, inputs)
    return (x: number, y: number) => [...canvas.rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
  })

/** Its params in its pixels: left, `a`, the tint's green and `b`; right, the vector. */
const Layout = Pixels.shader("Layout", {
  params: Schema.Struct({
    a: Schema.Finite,
    tint: Scene.Color,
    // Packed into the end of the color's 16 bytes, as WGSL does.
    b: Schema.Finite,
    at: Schema.Tuple([Schema.Finite, Schema.Finite]),
  }),
  wgsl: `fn shade(uv: vec2f) -> vec4f {
  if (uv.x < 0.5) { return vec4f(params.a, params.tint.g, params.b, 1.0); }
  return vec4f(params.at, 0.0, 1.0);
}`,
})

it.effect.skipIf(!spaceReady)("lays its params out as WGSL does: numbers, colors and vectors", () =>
  Effect.gen(function* () {
    const at = yield* drawn(Layout, { a: 0.2, tint: "hsl(120 100% 50%)", b: 0.6, at: [0.4, 1] })
    expect(at(0, 0)).toEqual([51, 255, 153, 255])
    expect(at(3, 1)).toEqual([102, 255, 0, 255])
  }).pipe(Effect.provide(withGpu)),
)

const Defaults = Pixels.shader("Defaults", {
  params: Schema.Struct({
    gain: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0.5))),
    lift: Schema.optionalKey(Schema.Finite),
  }),
  wgsl: "fn shade(uv: vec2f) -> vec4f { return vec4f(params.gain, params.lift, uv.x, 1.0); }",
})

it.effect.skipIf(!spaceReady)(
  "makes its params as their Schema does: a default where one is left out, 0 for an optional one; uv runs from the top left",
  () =>
    Effect.gen(function* () {
      const made = Defaults.with({})
      expect(made).toEqual({ source: "Defaults", params: { gain: 0.5 } })
      const at = yield* drawn(Defaults, made.params)
      // Pixel centers: the first column is an eighth of the way across, the last seven eighths.
      expect(at(0, 0)).toEqual([128, 0, 32, 255])
      expect(at(3, 0)).toEqual([128, 0, 223, 255])
      const lifted = yield* drawn(Defaults, { gain: 1, lift: 1 })
      expect(lifted(0, 0)).toEqual([255, 255, 32, 255])
    }).pipe(Effect.provide(withGpu)),
)

/** Its input, upside down and in negative. */
const Flip = Pixels.shader("Flip", {
  params: Schema.Struct({}),
  inputs: ["picture"],
  wgsl: `fn shade(uv: vec2f) -> vec4f {
  let seen = sample(picture, vec2f(uv.x, 1.0 - uv.y));
  return vec4f(1.0 - seen.rgb, seen.a);
}`,
})

it.effect.skipIf(!spaceReady)("reads a frame's input by name, drawn from the scene under it", () =>
  Effect.gen(function* () {
    const { look } = yield* skia({ ...fonts, sources: [Flip] })
    const viewport = { width: 40, height: 40 }
    const shown = yield* look(
      Scene.Frame({
        width: viewport.width,
        height: viewport.height,
        root: Scene.Group({
          children: [
            {
              _tag: "Pixels",
              at: { x: 0, y: 0 },
              ...Flip.with({}),
              width: 40,
              height: 40,
              inputs: [
                {
                  name: "picture",
                  width: 40,
                  height: 40,
                  children: [
                    Scene.Rect({ at: { x: 0, y: 0 }, width: 40, height: 20, fill: "#FF0000" }),
                    Scene.Rect({ at: { x: 0, y: 20 }, width: 40, height: 20, fill: "#0000FF" }),
                  ],
                },
              ],
            },
          ],
        }),
      }),
    )
    // Blue comes up top as yellow, red goes down as cyan.
    expect(shown.at(20, 5)).toEqual([255, 255, 0])
    expect(shown.at(20, 35)).toEqual([0, 255, 255])
  }).pipe(Effect.provide(withGpu)),
)

it.effect.skipIf(!spaceReady)(
  "fails with the line that doesn't compile, a missing input, or params a shader can't take",
  () =>
    Effect.gen(function* () {
      const Typo = Pixels.shader("Typo", {
        params: Schema.Struct({ t: Schema.Finite }),
        wgsl: "fn shade(uv: vec2f) -> vec4f {\n  let wave = sin(params.t);\n  return vec4f(wav, 0.0, 0.0, 1.0);\n}",
      })
      const typo = yield* Effect.flip(Typo.prepare)
      expect(typo).toMatchObject({
        _tag: "SourceError",
        source: "Typo",
        reason: { _tag: "GpuFailedError", cause: { reason: { _tag: "ShaderCompileError", shader: "Typo" } } },
      })
      expect(typo.message).toContain("no definition in scope for identifier: `wav`")
      expect(typo.message).toContain("┌─ Typo:3:16")

      const lonely = yield* Effect.flip(drawn(Flip, {}))
      expect(lonely.reason).toMatchObject({ _tag: "MissingInputError", input: "picture" })
      expect(lonely.message).toBe('The source "Flip": It reads an input named "picture", and the frame gives it none')

      const Flag = Pixels.shader("Flag", {
        // @ts-expect-error A boolean isn't something a shader's struct holds.
        params: Schema.Struct({ on: Schema.Boolean }),
        wgsl: "fn shade(uv: vec2f) -> vec4f { return vec4f(1.0); }",
      })
      const flag = yield* Effect.flip(Flag.prepare)
      expect(flag.reason).toMatchObject({ _tag: "UnsupportedParamError", param: "on" })

      const Clash = Pixels.shader("Clash", {
        params: Schema.Struct({}),
        inputs: ["canvas"],
        wgsl: "fn shade(uv: vec2f) -> vec4f { return vec4f(1.0); }",
      })
      expect((yield* Effect.flip(Clash.prepare)).message).toContain('"canvas" is one of the names corte declares')
      const Spaced = Pixels.shader("Spaced", {
        params: Schema.Struct({ "big glow": Schema.Finite }),
        wgsl: "fn shade(uv: vec2f) -> vec4f { return vec4f(1.0); }",
      })
      expect((yield* Effect.flip(Spaced.prepare)).message).toContain(`"big glow" isn't a name WGSL takes`)
    }).pipe(Effect.provide(withGpu)),
)
