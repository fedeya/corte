import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const h = Space.tags
const video = { width: 64, height: 64, fps: 24 }
const Seed = Schema.Struct({ seed: Schema.Int, scale: Schema.Finite })

// The renderer has a function of its own named noise. The film's doesn't meet it.
const hash = Space.wgsl(`fn hash(cell: vec3i, seed: u32) -> f32 {
  let h = bitcast<vec3u>(cell) * vec3u(1597334673u, 3812015801u, 2798796415u);
  return f32(((h.x ^ h.y ^ h.z ^ seed) * 747796405u) >> 8u) / 16777216.0;
}`)
const noise = Space.wgsl(
  `fn noise(p: vec3f, seed: u32) -> f32 {
  let i = vec3i(floor(p));
  let f = smoothstep(vec3f(0.0), vec3f(1.0), fract(p));
  let a = mix(hash(i, seed), hash(i + vec3i(1, 0, 0), seed), f.x);
  let b = mix(hash(i + vec3i(0, 1, 0), seed), hash(i + vec3i(1, 1, 0), seed), f.x);
  let c = mix(hash(i + vec3i(0, 0, 1), seed), hash(i + vec3i(1, 0, 1), seed), f.x);
  let d = mix(hash(i + vec3i(0, 1, 1), seed), hash(i + vec3i(1, 1, 1), seed), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}`,
  { uses: [hash] },
)
// A second path to hash: the program receives it once.
const ridge = Space.wgsl(
  "fn ridge(p: vec3f, seed: u32) -> f32 { return 1.0 - abs(2.0 * noise(p, seed) - 1.0) + 0.0 * hash(vec3i(0), seed); }",
  { uses: [noise, hash] },
)

const declarations = (call: {
  readonly shader: { readonly program: { readonly declarations?: ReadonlyArray<{ readonly name: string }> } }
}) => call.shader.program.declarations

it("links each declaration once, dependencies first", () => {
  const Ground = Space.shader("Ground", {
    params: Seed,
    uses: [ridge, noise, hash],
    surface: "surface.roughness = ridge(input.worldPosition * params.scale, u32(params.seed));",
  })
  const call = Ground.with({ seed: 1, scale: 2 })
  expect(call.shader.issue).toBeUndefined()
  expect(declarations(call)?.map((d) => d.name)).toEqual(["hash", "noise", "ridge"])
  // A program that uses nothing keeps its plain definition.
  const Plain = Space.shader("Plain", { params: Seed, surface: "surface.roughness = params.scale;" })
  expect(declarations(Plain.with({ seed: 1, scale: 2 }))).toBeUndefined()
})

it("refuses what a program cannot link, saying what to change", () => {
  const issue = (uses: ReadonlyArray<Space.Wgsl>) =>
    Space.post("Probe", { params: Seed, uses, wgsl: "pixel = pixel;" }).with({ seed: 0, scale: 1 }).shader.issue
  expect(issue([hash, Space.wgsl("fn hash() -> f32 { return 0.5; }")])).toBe(
    "Two declarations are named hash. Give one of them another name",
  )
  // The same source twice, as from two copies of one module, is one declaration.
  expect(issue([hash, Space.wgsl(hash.wgsl)])).toBeUndefined()
  expect(issue([Space.wgsl("let x = 1.0;")])).toContain(
    "declares nothing. Start it with one fn, struct, const or alias",
  )
  expect(issue([Space.wgsl("struct Cell { id: u32 }\nfn cell() -> Cell { return Cell(0u); }")])).toContain(
    "declares Cell, cell. Give each its own Space.wgsl and list the ones it calls in uses",
  )
  expect(issue([Space.wgsl("var<private> count: u32;")])).toContain(
    "declares a var. Declare a fn, struct, const or alias, and pass values through params",
  )
  expect(issue([Space.wgsl("fn pixel() -> f32 { return 1.0; }")])).toContain("pixel is a variable of every block")
  expect(issue([Space.wgsl("fn colorAt(uv: vec2f) -> vec4f { return vec4f(uv, 0.0, 1.0); }")])).toContain(
    "corte gives blocks colorAt",
  )
  expect(issue([Space.wgsl("fn filmGrain() -> f32 { return 1.0; }")])).toContain("names starting with film are corte's")
  // A comment or a body never counts as a declaration.
  expect(issue([Space.wgsl("// fn one()\nfn two() -> f32 { let three = 3.0; return three; }")])).toBeUndefined()
})

const prepare = (world: Space.Picture) => {
  const Shot = Video.view({ name: "Linked", view: (v) => v.space(world) })
  return Film.prepare(Film.make({ video, defaultFont: Inter, timeline: () => Film.shot(Shot, { length: "1 second" }) }))
}
const look = Effect.fnUntraced(function* (world: Space.Picture) {
  const film = yield* prepare(world)
  return yield* (yield* skiaOver(film.assets)).look(yield* film.sceneAt(Film.FrameIndex.make(0)))
})

it.effect.skipIf(!spaceReady)(
  "shares one seeded field between a surface and a camera effect, as if the film had written it inline",
  () =>
    Effect.gen(function* () {
      const field =
        "noise(input.worldPosition * params.scale, u32(params.seed)) * 0.7 + 0.3 * noise(vec3f(input.uv * 9.0, 2.0), u32(params.seed) + 1u)"
      const Linked = Space.shader("Field", { params: Seed, uses: [noise], surface: `surface.color = vec3f(${field});` })
      // What a film writes today: the hash pasted into the block, once per use.
      const Cells = Space.shader("Cells", {
        params: Seed,
        uses: [hash],
        surface: "surface.color = vec3f(hash(vec3i(vec2i(floor(input.uv * 8.0)), 0), u32(params.seed)));",
      })
      const Pasted = Space.shader("Pasted", {
        params: Seed,
        surface: `let h = bitcast<vec3u>(vec3i(vec2i(floor(input.uv * 8.0)), 0)) * vec3u(1597334673u, 3812015801u, 2798796415u);
          surface.color = vec3f(f32(((h.x ^ h.y ^ h.z ^ u32(params.seed)) * 747796405u) >> 8u) / 16777216.0);`,
      })
      const plane = (shader: ReturnType<typeof Linked.with>) =>
        h.world
          .camera(camera)
          .environment({ background: "black" })
          .children(h.plane.geometry({ width: 4, height: 4 }).material({ unlit: true }).material(shader))
      const linked = yield* look(plane(Linked.with({ seed: 5, scale: 3 })))
      const values = new Set(Array.from({ length: 16 }, (_, i) => linked.at(4 * i + 2, 31)[0]))
      expect(values.size).toBeGreaterThan(6)
      expect((yield* look(plane(Linked.with({ seed: 5, scale: 3 })))).pixels).toEqual(linked.pixels)
      expect((yield* look(plane(Linked.with({ seed: 6, scale: 3 })))).pixels).not.toEqual(linked.pixels)
      expect((yield* look(plane(Cells.with({ seed: 5, scale: 1 })))).pixels).toEqual(
        (yield* look(plane(Pasted.with({ seed: 5, scale: 1 })))).pixels,
      )

      // The same field moves the picture in a camera effect.
      const Shimmer = Space.post("Shimmer", {
        params: Schema.Struct({ seed: Schema.Int, amount: Schema.Finite }),
        uses: [noise],
        wgsl: `let n = noise(vec3f(input.screenUV * 6.0, 0.0), u32(params.seed));
          pixel = colorAt(input.screenUV + vec2f(n - 0.5, 0.0) * params.amount);`,
      })
      const stripes = (amount: number) =>
        h.world
          .camera(camera)
          .environment({ background: "black" })
          .post(Shimmer.with({ seed: 5, amount }))
          .children(
            ...[-1.5, -0.5, 0.5, 1.5].map((x) =>
              h.box
                .geometry({ width: 0.5, height: 4, depth: 0.1 })
                .position([x, 0, 0])
                .material({ unlit: true, color: "white" }),
            ),
          )
      const still = yield* look(stripes(0))
      const moved = yield* look(stripes(0.08))
      expect(moved.pixels).not.toEqual(still.pixels)
      expect((yield* look(stripes(0.08))).pixels).toEqual(moved.pixels)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("names the declaration and its line when it doesn't compile", () =>
  Effect.gen(function* () {
    const broken = Space.wgsl("fn wobble(p: vec2f) -> f32 {\n  return sin(p.x) * params.amount;\n}")
    const Wobble = Space.shader("Wobble", {
      params: Seed,
      uses: [broken],
      surface: "surface.roughness = wobble(input.uv);",
    })
    const error = yield* Effect.flip(
      look(h.world.camera(camera).children(h.plane.material(Wobble.with({ seed: 0, scale: 1 })))),
    )
    expect(error.message).toContain("Wobble wobble line 2")
    expect(error.message).toContain("params")
    expect(error.message).not.toContain("film_own_")
  }).pipe(Effect.provide(services)),
)
