import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const h = Space.tags
const video = { width: 64, height: 64, fps: 24 }
const Seed = Schema.Struct({ seed: Schema.Int, scale: Schema.Finite })

// The renderer has a function of its own named noise. The film's doesn't meet it.
const hash = Space.declare`fn hash(cell: vec3i, seed: u32) -> f32 {
  let h = bitcast<vec3u>(cell) * vec3u(1597334673u, 3812015801u, 2798796415u);
  return f32(((h.x ^ h.y ^ h.z ^ seed) * 747796405u) >> 8u) / 16777216.0;
}`
const noise = Space.declare`fn noise(p: vec3f, seed: u32) -> f32 {
  let i = vec3i(floor(p));
  let f = smoothstep(vec3f(0.0), vec3f(1.0), fract(p));
  let a = mix(${hash}(i, seed), ${hash}(i + vec3i(1, 0, 0), seed), f.x);
  let b = mix(${hash}(i + vec3i(0, 1, 0), seed), ${hash}(i + vec3i(1, 1, 0), seed), f.x);
  let c = mix(${hash}(i + vec3i(0, 0, 1), seed), ${hash}(i + vec3i(1, 0, 1), seed), f.x);
  let d = mix(${hash}(i + vec3i(0, 1, 1), seed), ${hash}(i + vec3i(1, 1, 1), seed), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}`
// A second path to hash: the program receives it once.
const ridge = Space.declare`fn ridge(p: vec3f, seed: u32) -> f32 {
  return abs(2.0 * ${noise}(p, seed) - 1.0) * ${hash}(vec3i(0), seed);
}`

const names = (call: {
  readonly shader: { readonly program: { readonly declarations?: ReadonlyArray<{ readonly name: string }> } }
}) => call.shader.program.declarations?.map((d) => d.name)

it("links each declaration once, dependencies first", () => {
  const Ground = Space.shader("Ground", {
    params: Seed,
    surface: Space.wgsl`surface.roughness = ${ridge}(input.worldPosition * params.scale, u32(params.seed));`,
  })
  const call = Ground.with({ seed: 1, scale: 2 })
  expect(call.shader.issue).toBeUndefined()
  expect(names(call)).toEqual(["hash", "noise", "ridge"])
  // A program that interpolates nothing keeps its plain definition.
  const Plain = Space.shader("Plain", { params: Seed, surface: Space.wgsl`surface.roughness = params.scale;` })
  expect(names(Plain.with({ seed: 1, scale: 2 }))).toBeUndefined()
  // Code interpolated in code goes in where it's written, and brings what it reads.
  const scaled = Space.wgsl`input.worldPosition * params.scale`
  const Nested = Space.shader("Nested", {
    params: Seed,
    surface: Space.wgsl`surface.roughness = ${noise}(${scaled}, 1u);`,
  })
  const nested = Nested.with({ seed: 1, scale: 2 })
  expect(nested.shader.issue).toBeUndefined()
  expect(names(nested)).toEqual(["hash", "noise"])
  expect(nested.shader.program.surface).toContain("(input.worldPosition * params.scale, 1u)")
})

it("refuses what a program cannot link, saying what to change", () => {
  const issue = (code: Space.Code<never>) =>
    Space.post("Probe", { params: Seed, wgsl: code }).with({ seed: 0, scale: 1 }).shader.issue
  const use = (declaration: Space.Declaration<never>) => issue(Space.wgsl`pixel = pixel * ${declaration}();`)
  // Two declarations with one name are two declarations.
  const other = Space.declare`fn hash() -> f32 { return 0.5; }`
  expect(issue(Space.wgsl`pixel *= ${hash}(vec3i(0), 0u) * ${other}();`)).toBeUndefined()
  expect(use(Space.declare`let x = 1.0;`)).toContain(
    "declares nothing. Start it with one fn, struct, const or alias; write a block's statements with Space.wgsl",
  )
  expect(use(Space.declare`struct Cell { id: u32 }\nfn cell() -> Cell { return Cell(0u); }`)).toContain(
    "declares Cell, cell. Give each its own Space.declare and interpolate the ones it calls",
  )
  expect(use(Space.declare`var<private> count: u32;`)).toContain(
    "declares a var. Declare a fn, struct, const or alias, and pass values through params and inputs",
  )
  // A block called as a function is refused: what's called is a declaration.
  const half = Space.wgsl`0.5`
  expect(issue(Space.wgsl`pixel *= ${half}();`)).toContain(
    "a block isn't a function: declare what you call with Space.declare",
  )
  // A declaration can't reach itself.
  const loop: Array<Space.Declaration<never>> = []
  const again = Space.declare`fn again(x: f32) -> f32 { return ${loop}(x); }`
  loop.push(again)
  expect(use(again)).toContain("again reaches itself: WGSL functions can't recurse")
  // A comment or a body never counts as a declaration.
  expect(use(Space.declare`// fn one()\nfn two() -> f32 { let three = 3.0; return three; }`)).toBeUndefined()
  expect(
    use(Space.declare`// /* ignore\n/* outer /* inner */ fn fake() {} // */ fn real() -> f32 { return 0.5; }`),
  ).toBeUndefined()
  // Two inputs made apart are two inputs, even of one name and shape: a program refuses them.
  const first = Space.input.list("twin")
  const second = Space.input.list("twin")
  const Twins = Space.post("Twins", { wgsl: Space.wgsl`pixel *= ${first.load}(0u).x * ${second.load}(0u).x;` })
  expect(Twins.with({ twin: Space.list([1]) }).shader.issue).toContain(
    "two inputs are named twin: a list of 1 floats an entry and a list of 1 floats an entry. Give each its own name, or interpolate the same Space.input",
  )
  // A name that isn't a WGSL identifier, or that a run takes for its own, is refused.
  const spaced = Space.input.list("two words", { size: 1 })
  const Spaced = Space.post("Spaced", { wgsl: Space.wgsl`pixel *= ${spaced.load}(0u).x;` })
  expect(Spaced.with({ "two words": Space.list([1]) }).shader.issue).toContain(
    'give the input "two words" a WGSL identifier starting with a letter',
  )
  const count = Space.input.list("count", { size: 1 })
  const Counted = Space.post("Counted", { wgsl: Space.wgsl`pixel *= ${count.load}(0u).x;` })
  expect(Counted.with({ count: Space.list([1]) }).shader.issue).toContain('"count" is a run\'s own option')
})

const look = Effect.fnUntraced(function* (world: Space.Picture) {
  const Shot = Video.view({ name: "Linked", view: (v) => v.space(world) })
  const film = yield* Film.prepare(
    Film.make({ video, defaultFont: Inter, timeline: () => Film.shot(Shot, { length: "1 second" }) }),
  )
  const frame = yield* (yield* skiaOver(film.assets)).look(yield* film.sceneAt(Film.FrameIndex.make(0)))
  const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
  return { ...frame, shaders: layout.flatMap((n) => n.shaders ?? []) }
})
const row = (frame: { readonly at: (x: number, y: number) => ReadonlyArray<number> }, channel: number) =>
  new Set(Array.from({ length: 16 }, (_, i) => frame.at(4 * i + 2, 31)[channel]))

it.effect.skipIf(!spaceReady)(
  "shares one seeded field between a surface and a camera effect, as if the film had written it inline",
  () =>
    Effect.gen(function* () {
      const field = Space.wgsl`${noise}(input.worldPosition * params.scale, u32(params.seed)) * 0.7 + 0.3 * ${noise}(vec3f(input.uv * 9.0, 2.0), u32(params.seed) + 1u)`
      const Linked = Space.shader("Field", { params: Seed, surface: Space.wgsl`surface.color = vec3f(${field});` })
      // What a film writes without Space.declare: the hash pasted into the block.
      const Cells = Space.shader("Cells", {
        params: Seed,
        surface: Space.wgsl`surface.color = vec3f(${hash}(vec3i(vec2i(floor(input.uv * 8.0)), 0), u32(params.seed)));`,
      })
      const Pasted = Space.shader("Pasted", {
        params: Seed,
        surface: Space.wgsl`let h = bitcast<vec3u>(vec3i(vec2i(floor(input.uv * 8.0)), 0)) * vec3u(1597334673u, 3812015801u, 2798796415u);
          surface.color = vec3f(f32(((h.x ^ h.y ^ h.z ^ u32(params.seed)) * 747796405u) >> 8u) / 16777216.0);`,
      })
      // Two declarations named hash in one program stay apart.
      const flat = Space.declare`fn hash(cell: vec3i, seed: u32) -> f32 { return 0.25; }`
      const Both = Space.shader("Both", {
        params: Seed,
        surface: Space.wgsl`surface.color = vec3f(${flat}(vec3i(0), 0u), ${noise}(vec3f(input.uv * 4.0, 0.0), 3u), 0.0);`,
      })
      const plane = (shader: ReturnType<typeof Linked.with>) =>
        h.world
          .camera(camera)
          .environment({ background: "black" })
          .children(h.plane.geometry({ width: 4, height: 4 }).material({ unlit: true }).material(shader))
      const linked = yield* look(plane(Linked.with({ seed: 5, scale: 3 })))
      expect(row(linked, 0).size).toBeGreaterThan(6)
      expect((yield* look(plane(Linked.with({ seed: 5, scale: 3 })))).pixels).toEqual(linked.pixels)
      expect((yield* look(plane(Linked.with({ seed: 6, scale: 3 })))).pixels).not.toEqual(linked.pixels)
      expect((yield* look(plane(Cells.with({ seed: 5, scale: 1 })))).pixels).toEqual(
        (yield* look(plane(Pasted.with({ seed: 5, scale: 1 })))).pixels,
      )
      const both = yield* look(plane(Both.with({ seed: 0, scale: 1 })))
      expect(row(both, 0).size).toBe(1)
      expect(row(both, 1).size).toBeGreaterThan(6)
      expect(both.shaders).toMatchObject([{ name: "Both", declarations: ["hash", "hash", "noise"] }])

      // The same field moves the picture in a camera effect.
      const Shimmer = Space.post("Shimmer", {
        params: Schema.Struct({ seed: Schema.Int, amount: Schema.Finite }),
        wgsl: Space.wgsl`let n = ${noise}(vec3f(input.screenUV * 6.0, 0.0), u32(params.seed));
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
      expect(moved.shaders).toMatchObject([{ name: "Shimmer", declarations: ["hash", "noise"] }])
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("code sees only what it interpolates, and errors name the declaration and its line", () =>
  Effect.gen(function* () {
    // noise calls hash. A block that interpolates only noise can't call hash by its name.
    const Leak = Space.shader("Leak", {
      params: Seed,
      surface: Space.wgsl`surface.roughness = ${noise}(vec3f(0.0), 1u) + hash(vec3i(0), 1u);`,
    })
    const leak = yield* Effect.flip(
      look(h.world.camera(camera).children(h.plane.material(Leak.with({ seed: 0, scale: 1 })))),
    )
    expect(leak.message).toContain("Leak surface line 1")
    expect(leak.message).toContain("hash")

    const wobble = Space.declare`fn wobble(p: vec2f) -> f32 {
  return sin(p.x) * params.amount;
}`
    const Wobble = Space.shader("Wobble", {
      params: Seed,
      surface: Space.wgsl`surface.roughness = ${wobble}(input.uv);`,
    })
    const error = yield* Effect.flip(
      look(h.world.camera(camera).children(h.plane.material(Wobble.with({ seed: 0, scale: 1 })))),
    )
    expect(error.message).toContain("Wobble wobble line 2")
    expect(error.message).toContain("params")
    expect(error.message).not.toContain("film_own_")
  }).pipe(Effect.provide(services)),
)
