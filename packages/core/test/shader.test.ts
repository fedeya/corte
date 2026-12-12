import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Pixels, Scene } from "corte-video"
import { fonts, skia, services } from "../../../tests/support.ts"
import { PrepareId } from "../src/internal/sources.ts"

// SkSL sources, with named uniforms and images bound by the renderer.

const drawn = <P, K extends string>(
  source: Pixels.Source<P, K>,
  params: unknown,
  inputs: Pixels.Inputs = new Map(),
  width = 4,
  height = 2,
) =>
  Effect.gen(function* () {
    const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
    yield* (yield* source[PrepareId]).fill(canvas, params, inputs)
    return (x: number, y: number) => [...canvas.rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
  })

/** Its params in its pixels: left, `a`, the tint's green and `b`; right, the vector. */
const Layout = Pixels.source("Layout", {
  params: Schema.Struct({
    a: Schema.Finite,
    tint: Scene.Color,
    b: Schema.Finite,
    at: Schema.Tuple([Schema.Finite, Schema.Finite]),
  }),
  sksl: `
  uniform float a;
  uniform float3 tint;
  uniform float b;
  uniform float2 at;
  uniform float2 canvasSize;
  half4 main(float2 p) {
    if (p.x < canvasSize.x * 0.5) { return half4(a, tint.g, b, 1.0); }
    return half4(half2(at), 0.0, 1.0);
  }`,
})

it.effect("binds numeric, color and vector uniforms by name", () =>
  Effect.gen(function* () {
    const at = yield* drawn(Layout, { a: 0.2, tint: "hsl(120 100% 50%)", b: 0.6, at: [0.4, 1] })
    expect(at(0, 0)).toEqual([51, 255, 153, 255])
    expect(at(3, 1)).toEqual([102, 255, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("reports alpha in an RGB uniform instead of dropping it", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(drawn(Layout, { a: 0, tint: "#FFFFFF80", b: 0, at: [0, 0] }))
    expect(String(error)).toContain('"tint" must be an opaque CSS color')
  }).pipe(Effect.provide(services)),
)

const Defaults = Pixels.source("Defaults", {
  params: Schema.Struct({
    gain: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0.5))),
    lift: Schema.optionalKey(Schema.Literals([0, 1])),
  }),
  sksl: `
    uniform float gain;
    uniform float lift;
    uniform float2 canvasSize;
    half4 main(float2 p) { return half4(gain, lift, p.x / canvasSize.x, 1.0); }
  `,
})

it.effect(
  "makes its params as their Schema does: a default where one is left out, 0 for an optional one; uv runs from the top left",
  () =>
    Effect.gen(function* () {
      const made = Defaults.with({})
      expect(yield* Schema.decodeEffect(Scene.PixelsSource)(made)).toEqual({
        source: "Defaults",
        params: { gain: 0.5 },
      })
      const at = yield* drawn(Defaults, made.params)
      // Pixel centers: the first column is an eighth of the way across, the last seven eighths.
      expect(at(0, 0)).toEqual([128, 0, 32, 255])
      expect(at(3, 0)).toEqual([128, 0, 223, 255])
      const lifted = yield* drawn(Defaults, { gain: 1, lift: 1 })
      expect(lifted(0, 0)).toEqual([255, 255, 32, 255])
    }).pipe(Effect.provide(services)),
)

/** Its input, upside down and in negative. */
const Flip = Pixels.source("Flip", {
  params: Schema.Struct({}),
  inputs: ["picture"],
  sksl: `
  uniform shader picture;
  uniform float2 pictureSize;
  uniform float2 canvasSize;
  half4 main(float2 p) {
    float2 uv = p / canvasSize;
    half4 seen = picture.eval(float2(uv.x, 1.0 - uv.y) * pictureSize);
    return half4(seen.a - seen.rgb, seen.a);
  }`,
})

it.effect("reads a frame's input by name, drawn from the scene under it", () =>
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
                  width: 20,
                  height: 10,
                  children: [
                    Scene.Rect({ at: { x: 0, y: 0 }, width: 20, height: 5, fill: "#FF0000" }),
                    Scene.Rect({ at: { x: 0, y: 5 }, width: 20, height: 5, fill: "#0000FF" }),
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
  }).pipe(Effect.provide(services)),
)

it.effect("fails with the line that doesn't compile, a missing input, or params a shader can't take", () =>
  Effect.gen(function* () {
    const Typo = Pixels.source("Typo", {
      params: Schema.Struct({ t: Schema.Finite }),
      sksl: "uniform float t;\nhalf4 main(float2 p) {\n  return half4(wav, 0.0, 0.0, 1.0);\n}",
    })
    const typo = yield* Effect.flip(Typo[PrepareId])
    expect(typo).toMatchObject({
      _tag: "SourceError",
      source: "Typo",
      reason: { _tag: "ShaderCompileError", shader: "Typo" },
    })
    expect(typo.message).toContain("wav")
    expect(typo.message).toContain("error: 3:")

    const lonely = yield* Effect.flip(drawn(Flip, {}))
    expect(lonely.reason).toMatchObject({ _tag: "MissingInputError", input: "picture" })
    expect(lonely.message).toBe('The source "Flip": It reads an input named "picture", and the frame gives it none')

    // @ts-expect-error A boolean is not a shader uniform.
    const Flag = Pixels.source("Flag", {
      params: Schema.Struct({ on: Schema.Boolean }),
      sksl: "half4 main(float2 p) { return half4(1.0); }",
    })
    const flag = yield* Effect.flip(Flag[PrepareId])
    expect(flag.reason).toMatchObject({ _tag: "UnsupportedParamError", param: "on" })

    const Clash = Pixels.source("Clash", {
      params: Schema.Struct({}),
      inputs: ["canvasSize"],
      sksl: "uniform shader canvasSize; half4 main(float2 p) { return canvasSize.eval(p); }",
    })
    expect((yield* Effect.flip(Clash[PrepareId])).message).toContain('"canvasSize" conflicts with a size uniform')
    const Spaced = Pixels.source("Spaced", {
      params: Schema.Struct({ "big glow": Schema.Finite }),
      sksl: "half4 main(float2 p) { return half4(1.0); }",
    })
    expect((yield* Effect.flip(Spaced[PrepareId])).message).toContain("Expected a SkSL identifier")
  }).pipe(Effect.provide(services)),
)
