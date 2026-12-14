import { glb } from "../../assets/src/gltf.ts"
import { obj } from "../../assets/src/obj.ts"
import { fit } from "../../assets/src/mesh-files.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Result } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Assets, Scene, Space } from "corte-video"
import { fonts, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"
import { quad, glbOf, cube, bounds, bending, rust, surfaced } from "../../../tests/fixtures/mesh-files.ts"

it.effect("reads a mesh file into a mesh, sized as its source sizes it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    yield* fs.writeFileString(path.join(directory, "cube.obj"), cube)
    const read = yield* Space.read(Assets.model(path.join(directory, "cube.obj"), { size: 4 }))
    expect(bounds(read)).toEqual({ low: [-2, 0, -2], high: [2, 4, 2] })
    const missing = yield* Effect.flip(Space.read(Assets.model(path.join(directory, "gone.obj"))))
    expect(missing.reason._tag).toBe("MeshUnreadableError")

    // glTF with its buffer beside it, and GLB, read as their parsers read them, colors included.
    const { binary, document } = quad()
    yield* fs.writeFileString(path.join(directory, "quad.gltf"), JSON.stringify(document("quad.bin")))
    yield* fs.writeFile(path.join(directory, "quad.bin"), binary)
    yield* fs.writeFile(path.join(directory, "quad.glb"), glbOf(JSON.stringify(document()), binary))
    const parsed = yield* glb(glbOf(JSON.stringify(document()), binary))
    for (const name of ["quad.gltf", "quad.glb"]) {
      const quadRead = yield* Space.read(Assets.model(path.join(directory, name)))
      expect(quadRead.positions).toEqual(parsed.positions)
      expect(quadRead.surfaces).toEqual(parsed.surfaces)
      // Sized, each format stands on the ground, centered, its longest side `size` across.
      expect(bounds(yield* Space.read(Assets.model(path.join(directory, name), { size: 4 })))).toEqual({
        low: [-2, 0, 0],
        high: [2, 4, 0],
      })
    }

    // A skinned GLB keeps its skeleton and its clips, sized or not.
    yield* fs.writeFile(path.join(directory, "bending.glb"), bending())
    for (const size of [undefined, 2]) {
      const bent = yield* Space.read(Assets.model(path.join(directory, "bending.glb"), { size }))
      expect(bent.scene?.nodes.map(({ name }) => name)).toEqual(["node 0", "root", "tip"])
      expect(bent.scene?.clips["bend"]?.duration).toBe(1)
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("keeps the format-specific reason when Space reads a broken mesh file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const failure = Effect.fnUntraced(function* (name: string, contents: string) {
      const file = path.join(directory, name)
      yield* fs.writeFileString(file, contents)
      const error = yield* Effect.flip(Space.read(Assets.model(yield* path.toFileUrl(file))))
      expect(error).toBeInstanceOf(Space.SpaceError)
      return error.reason
    })
    expect(yield* failure("broken.obj", "f 1 2 3")).toBeInstanceOf(Space.InvalidObjError)
    expect(yield* failure("broken.glb", "not a model")).toBeInstanceOf(Space.InvalidGltfError)
    expect(yield* failure("unknown.xyz", "")).toBeInstanceOf(Space.UnknownMeshFormatError)
    const malformed = yield* failure("broken.gltf", JSON.stringify(quad().document("mesh%ZZ.bin")))
    expect(malformed).toBeInstanceOf(Space.InvalidGltfError)
    expect(malformed.message).toContain("mesh%ZZ.bin")
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "fits a model to a size, standing on the ground, and draws both sides only of meshes that ask",
  () =>
    Effect.gen(function* () {
      const fitted = fit(yield* obj(cube), { size: 4 })
      expect(bounds(fitted)).toEqual({ low: [-2, 0, -2], high: [2, 4, 2] })

      // A square facing away from the camera: hidden one-sided, drawn two-sided.
      const away = Space.extrude({
        shape: [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ],
        depth: 0,
      })
      const back: Space.Mesh = { ...away, triangles: away.triangles.slice(0, 6) }
      const World = spaceSource("World", { meshes: { one: back, two: { ...back, doubleSided: true } } })
      const drawer = yield* World[PrepareId]
      const covered = Effect.fnUntraced(function* (mesh: string) {
        const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
        yield* drawer.fill(canvas, {
          camera: { position: [0, 0, -5], projection: { kind: "orthographic", height: 4 } },
          things: [{ mesh, color: "#FFFFFF" }],
        })
        return canvas.rgba.filter((_, index) => index % 4 === 3 && _ > 0).length
      })
      expect(yield* covered("one")).toBe(0)
      expect(yield* covered("two")).toBeGreaterThan(300)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("loads models from files with the film's assets, and names the one it can't", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    const { binary, document } = quad()
    yield* fs.writeFileString(path.join(directory, "cube.obj"), cube)
    yield* fs.writeFileString(path.join(directory, "quad.gltf"), JSON.stringify(document("quad.bin")))
    yield* fs.writeFile(path.join(directory, "quad.bin"), binary)
    yield* fs.writeFile(path.join(directory, "quad.glb"), glbOf(JSON.stringify(document()), binary))
    const Models = spaceSource("Models", {
      meshes: {
        cube: Assets.model(path.join(directory, "cube.obj"), { size: 1 }),
        split: Assets.model(path.join(directory, "quad.gltf")),
        packed: Assets.model(path.join(directory, "quad.glb")),
      },
    })
    const loaded = yield* Assets.load({ ...fonts, sources: [Models] }, { fps: 30, width: 120 })
    const { canvas } = yield* skiaOver(loaded)
    const camera: Space.Camera = { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } }
    for (const mesh of ["cube", "split", "packed"] as const) {
      const pixels = yield* canvas.rgba(
        Scene.Frame({
          width: 120,
          height: 120,
          root: Scene.Group({
            children: [
              Scene.Pixels({
                at: { x: 0, y: 0 },
                ...Models.with({
                  camera,
                  light: { direction: [0, 0, 1], ambient: 1 },
                  things: [{ mesh, color: "#FFFFFF" }],
                }),
                width: 120,
                height: 120,
              }),
            ],
          }),
        }),
      )
      // Just above the middle of the picture, every model is there: the fitted cube stands on y = 0.
      expect(pixels[(50 * 120 + 62) * 4 + 3]).toBe(255)
    }

    const Missing = spaceSource("Missing", { meshes: { ghost: Assets.model(path.join(directory, "ghost.obj")) } })
    const failed = yield* Effect.flip(Assets.load({ ...fonts, sources: [Missing] }, { fps: 30, width: 120 }))
    expect(failed).toMatchObject({
      _tag: "SourceError",
      source: "Missing",
      reason: { _tag: "PartUnreadableError", part: "ghost", cause: { reason: { _tag: "MeshUnreadableError" } } },
    })
    expect(failed.message).toContain('Cannot load "ghost"')
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("places a rigid attachment and a skinned strip from the same edited joint", () =>
  Effect.gen(function* () {
    const mesh = yield* glb(bending("bend", true))
    const controls: Space.Pose = { animation: { clip: "bend", time: 0 }, nodes: { tip: { rotation: [0, 0, 90] } } }
    const marker = Result.getOrThrow(Space.nodePlacement(mesh, "Marker", controls))([0, 1, 0])
    expect(marker[0]).toBeCloseTo(-1.15)
    expect(marker[1]).toBeCloseTo(1)
    const drawer = yield* spaceSource("Flag", { meshes: { strip: mesh } })[PrepareId]
    const draw = (pose: Space.Pose) =>
      Effect.gen(function* () {
        const canvas = { width: 200, height: 200, rgba: new Uint8Array(200 * 200 * 4) }
        yield* drawer.fill(canvas, {
          camera: { position: [0, 1, 5], target: [0, 1, 0], projection: { kind: "orthographic", height: 4 } },
          things: [{ mesh: "strip", color: "#FFFFFF", ...pose }],
        })
        return canvas.rgba
      })
    const turned = yield* draw(controls)
    expect(turned).toEqual(yield* draw({ animation: { clip: "bend", time: 1, loop: false } }))
    const first = { clip: "bend", time: 0 }
    const last = { clip: "bend", time: 2, loop: false }
    const mix: Space.Pose = { animation: [first, last] }
    const layer: Space.Pose = { animation: first, nodes: { root: { animation: { ...last, weight: 0.5 } } } }
    const middle = { animation: { clip: "bend", time: 0.5 } }
    const expected = yield* draw(middle)
    expect(yield* draw(mix)).toEqual(expected)
    expect(yield* draw(layer)).toEqual(expected)
    const point = (value: Space.Pose) => Result.getOrThrow(Space.nodePlacement(mesh, "Marker", value))([0, 1, 0])
    expect(point(layer)).toEqual(point(middle))
    expect(point(mix)).toEqual(point(middle))
    expect(yield* draw(controls)).toEqual(turned)
    const bare = yield* draw({ ...controls, nodes: { ...controls.nodes, Marker: { visible: false } } })
    const opacity = (image: Uint8Array, x: number) => image[4 * (100 * 200 + x) + 3]
    expect(opacity(turned, 42)).toBe(255)
    expect(opacity(bare, 42)).toBe(0)
    expect(opacity(bare, 75)).toBe(255)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("bends a skinned mesh as its clip says, at the time a thing plays it", () =>
  Effect.gen(function* () {
    const Bent = spaceSource("Bent", { meshes: { strip: yield* glb(bending()) } })
    const drawer = yield* Bent[PrepareId]
    const draw = (time: number) =>
      Effect.gen(function* () {
        const canvas = { width: 100, height: 100, rgba: new Uint8Array(100 * 100 * 4) }
        yield* drawer.fill(canvas, {
          camera: { position: [0, 1, 5], target: [0, 1, 0], projection: { kind: "orthographic", height: 4 } },
          light: { direction: [0, 0, 1], ambient: 1 },
          things: [{ mesh: "strip", color: "#FFFFFF", animation: { clip: "bend", time } }],
        })
        return (x: number, y: number) => canvas.rgba[(y * 100 + x) * 4 + 3] ?? 0
      })
    const straight = yield* draw(0)
    const bent = yield* draw(0.999)
    // Upright, the tip is above the middle; bent, it lies off to the left at the middle's height.
    expect(straight(50, 30)).toBe(255)
    expect(bent(50, 30)).toBe(0)
    expect(straight(35, 50)).toBe(0)
    expect(bent(35, 50)).toBe(255)
    for (const clip of ["wave", "constructor"]) {
      const canvas = { width: 10, height: 10, rgba: new Uint8Array(400) }
      const missing = yield* Effect.flip(
        drawer.fill(canvas, {
          camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } },
          things: [{ mesh: "strip", color: "#FFFFFF", animation: { clip, time: 0 } }],
        }),
      )
      expect(missing.reason).toMatchObject({ _tag: "InvalidPartError", at: "things[0].animation", named: clip })
      expect(missing.message).toContain(`has no clip "${clip}"; it has bend`)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("combines meshes keeping what each one's surfaces are made of, each part's material over them", () =>
  Effect.gen(function* () {
    const lacquered = yield* glb(surfaced())
    const box = Space.box()
    const combined = Space.combine([
      { mesh: box },
      { mesh: lacquered, material: { metalness: 1 } },
      { mesh: box, material: { emission: 2 } },
    ])
    const metal = { roughness: 0.4, metalness: 1, coat: { strength: 0.8, roughness: 0.1 } }
    const alpha = "opaque"
    expect(combined.surfaces).toEqual([
      { triangles: 12 },
      // Each its own, even beside one alike: a thing may make them glass, sorted one by one.
      { triangles: 2, name: "Lacquer", alpha, material: metal },
      { triangles: 2, name: "Lacquer", alpha, material: metal },
      { triangles: 2, name: "Screen", alpha, material: { unlit: true, metalness: 1 } },
      { triangles: 2, alpha, material: { metalness: 1 } },
      // The part's metalness is all over: its map goes, and its roughness map stays.
      { triangles: 2, name: "Rust", alpha, material: { roughness: 0.5, metalness: 1 }, roughnessMap: rust },
      // A coat picture with nothing to lay it by is left out, and said to be.
      {
        triangles: 2,
        alpha,
        material: { roughness: 0.7, metalness: 1 },
        unread: ["Its clearcoat texture isn't drawn: its primitive has no texture coordinates to lay it by"],
      },
      { triangles: 12, material: { emission: 2 } },
    ])
    // A part's coat goes over a surface's field by field, as the rest of a material does.
    expect(
      Space.combine([{ mesh: lacquered, material: { coat: { strength: 0.2 } } }]).surfaces?.[0]?.material?.coat,
    ).toEqual({ strength: 0.2, roughness: 0.1 })
    expect(Space.combine([{ mesh: box }, { mesh: box }]).surfaces).toBeUndefined()
    // A part whose surfaces don't fit it, which drawing it refuses, is refused, saying which.
    for (const triangles of [Number.NaN, -1, 1.5, 13]) {
      const broken = { ...box, surfaces: [{ triangles, material: { metalness: 1 } }] }
      expect(() => Space.combine([{ mesh: box }, { mesh: broken }])).toThrow(
        /^Space\.combine: part 1's surfaces don't fit its mesh\. /,
      )
    }
    // Even when another part's are short by as much as its are over, which counting the
    // combination's triangles would let through, one part's material on the other's triangles.
    const over = { ...box, surfaces: [{ triangles: 13, material: { metalness: 1 } }] }
    const short = { ...box, surfaces: [{ triangles: 11, material: { emission: 2 } }] }
    expect(() => Space.combine([{ mesh: over, name: "Hull" }, { mesh: short }])).toThrow(
      `Space.combine: part 0 ("Hull")'s surfaces don't fit its mesh. Its surfaces count 13 triangles or more, and it has 12`,
    )
    // A surface of no triangles keeps its name, which a thing's materials may name.
    const badge = { ...box, surfaces: [{ triangles: 12 }, { triangles: 0, name: "Badge" }] }
    expect(Space.combine([{ mesh: badge, material: { roughness: 0.3 } }]).surfaces).toEqual([
      { triangles: 12, material: { roughness: 0.3 } },
      { triangles: 0, name: "Badge", material: { roughness: 0.3 } },
    ])
  }),
)

it.effect.skipIf(!spaceReady)(
  "draws each surface of a mesh as its own material, a thing's over it, exactly as one mesh would be",
  () =>
    Effect.gen(function* () {
      const ball = Space.sphere({ radius: 1, segments: 24, rings: 12 })
      const shiny: Space.Material = { roughness: 0.2, metalness: 0.6, coat: { strength: 0.5 } }
      // Split at uneven places, every surface of one material: the same picture as no surfaces.
      const split: Space.Mesh = {
        ...ball,
        surfaces: [
          { triangles: 37, material: shiny },
          { triangles: 100, material: shiny },
          { triangles: ball.triangles.length / 3 - 137, material: shiny },
        ],
      }
      const strip = yield* glb(bending())
      const skinned: Space.Mesh = {
        ...strip,
        surfaces: [
          { triangles: 1, material: shiny },
          { triangles: 3, material: shiny },
        ],
      }
      const glowing = Space.combine([
        { mesh: Space.box(), position: [-1, 0, 0], material: { emission: 1 } },
        { mesh: Space.box(), position: [1, 0, 0] },
      ])
      const pane = Space.plane({ width: 2, height: 2 })
      const panes = Space.combine([
        { mesh: pane, position: [0, 0, 0.5], color: "#FF0000", material: { opacity: 0.6 } },
        { mesh: pane, position: [0, 0, -0.5], color: "#0000FF", material: { opacity: 0.6 } },
      ])
      // Alike and opaque, until a thing makes them glass.
      const sheets = Space.combine([
        { mesh: pane, position: [0, 0, 0.5], color: "#FF0000", material: { roughness: 0.5 } },
        { mesh: pane, position: [0, 0, -0.5], color: "#0000FF", material: { roughness: 0.5 } },
      ])
      const World = spaceSource("World", { meshes: { ball, split, strip, skinned, glowing, panes, sheets } })
      const drawer = yield* World[PrepareId]
      const draw = (things: ReadonlyArray<Space.Thing>) =>
        Effect.gen(function* () {
          const canvas = { width: 80, height: 80, rgba: new Uint8Array(80 * 80 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 1, 6], target: [0, 0.5, 0], projection: { kind: "perspective", fov: 40 } },
            light: { direction: [-1, 1, 1], ambient: 0.2 },
            sky: { kind: "gradient", zenith: "#3060FF", horizon: "#FFFFFF", ground: "#202020" },
            things,
          })
          return canvas
        })
      const whole = yield* draw([{ mesh: "ball", color: "#C04020", material: shiny }])
      expect((yield* draw([{ mesh: "split", color: "#C04020" }])).rgba).toEqual(whole.rgba)
      const bent = { color: "#C04020", animation: { clip: "bend", time: 0.6 } } as const
      expect((yield* draw([{ mesh: "skinned", ...bent }])).rgba).toEqual(
        (yield* draw([{ mesh: "strip", ...bent, material: shiny }])).rgba,
      )
      // The left box glows of its own and the right one doesn't, until a thing's material says so.
      const dark = { direction: [0, 0, -1], ambient: 0 } as const
      const lit = (material?: Space.Material) =>
        Effect.gen(function* () {
          const canvas = { width: 80, height: 40, rgba: new Uint8Array(80 * 40 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            light: dark,
            things: [{ mesh: "glowing", color: "#FF0000", ...(material === undefined ? {} : { material }) }],
          })
          return (x: number) => canvas.rgba[(20 * 80 + x) * 4] ?? 0
        })
      // Each box a unit across, ten pixels a unit: the left one at x 30, the right one at 50.
      const own = yield* lit()
      expect(own(30)).toBe(255)
      expect(own(50)).toBe(0)
      // Half the light of full red: 0.5, encoded as sRGB, 188.
      const over = yield* lit({ emission: 0.5 })
      expect(over(30)).toBe(188)
      expect(over(50)).toBe(over(30))

      // Two panes of glass in one mesh, blended back to front by where each is, from either side.
      const seen = (z: number, thing: Space.Thing) =>
        Effect.gen(function* () {
          const canvas = { width: 20, height: 20, rgba: new Uint8Array(20 * 20 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, z], target: [0, 0, 0], projection: { kind: "orthographic", height: 4 } },
            light: { direction: [0, 0, Math.sign(z)], ambient: 1 },
            background: "#000000",
            things: [thing],
          })
          const [red = 0, , blue = 0] = canvas.rgba.subarray((10 * 20 + 10) * 4)
          return { red, blue }
        })
      const glass = [{ mesh: "panes" }, { mesh: "sheets", material: { opacity: 0.6 } }] as const
      for (const thing of glass) {
        const front = yield* seen(6, thing)
        expect(front.red).toBeGreaterThan(front.blue + 30)
        const back = yield* seen(-6, thing)
        expect(back.blue).toBeGreaterThan(back.red + 30)
      }

      // Surfaces that count more triangles than the mesh has say so, and so does a material that
      // isn't one, which no type checker saw.
      const refused = (surfaces: ReadonlyArray<Space.Surface>) =>
        Effect.flip(spaceSource("Broken", { meshes: { ball: { ...ball, surfaces } } })[PrepareId])
      const broken = yield* refused([{ triangles: 10_000 }])
      const bright = yield* refused([{ triangles: 1, baseColor: [0, 0, 2] }])
      expect(bright.message).toContain("Surface 0's base color")
      expect(broken.reason).toMatchObject({ _tag: "PartUnreadableError", part: "ball" })
      expect(broken.message).toContain(`Cannot load "ball": Its surfaces count 10000 triangles`)
      const wrong = yield* refused([{ triangles: 1, material: JSON.parse(`{ "roughness": 2 }`) }])
      expect(wrong.message).toContain(`Surface 0's material is wrong`)
      expect(wrong.message).toContain(`roughness`)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "reads a surface's roughness and metalness maps pixel by pixel, and a thing's materials by its surfaces' names",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const directory = yield* fs.makeTempDirectoryScoped()
      // A PNG of `colors` side by side, each two pixels wide and one high.
      const picture = Effect.fnUntraced(function* (name: string, ...colors: ReadonlyArray<string>) {
        const file = path.join(directory, `${name}.png`)
        const inputs = colors.flatMap((color) => ["-f", "lavfi", "-i", `color=c=${color}:s=2x1`])
        const joined = colors.length > 1 ? ["-filter_complex", `hstack=inputs=${colors.length}`] : []
        yield* spawner.exitCode(
          ChildProcess.make("ffmpeg", ["-v", "error", ...inputs, ...joined, "-frames:v", "1", file]),
        )
        return yield* fs.readFile(file)
      })
      // Green the roughness, blue the metalness: half as rough, all metal, and on the right no metal.
      const even = yield* picture("even", "0x0080FF")
      const split = yield* picture("split", "0x0080FF", "0x008000")
      const card: Space.Mesh = Space.plane({ width: 2, height: 2 })
      const made: Space.Material = { roughness: 0.8, metalness: 0.5 }
      // Named by their parts, however many triangles each takes: a rounded body has hundreds.
      const car = Space.combine([
        { mesh: Space.box({ radius: 0.2 }), position: [-1, 0, 0], name: "Paint" },
        { mesh: Space.box(), position: [1, 0, 0], name: "Tires" },
      ])
      expect(car.surfaces?.map(({ triangles, name }) => [triangles > 12, name])).toEqual([
        [true, "Paint"],
        [false, "Tires"],
      ])
      const mapped = (roughnessMap: Uint8Array, metalnessMap: Uint8Array): Space.Mesh => ({
        ...card,
        surfaces: [{ triangles: 2, material: made, roughnessMap, metalnessMap }],
      })
      const World = spaceSource("Finished", {
        meshes: {
          card,
          even: mapped(even, even),
          split: mapped(split, split),
          // Two pictures, the roughness's green and the metalness's blue, as one would hold both.
          paired: mapped(even, split),
          // A part that says its roughness reads it all over, and its metalness from its map still.
          smooth: Space.combine([{ mesh: mapped(split, split), material: { roughness: 0.2 } }]),
          car,
        },
      })
      const drawer = yield* World[PrepareId]
      // The card ten pixels a unit, across x from 30 to 50, row 20.
      const draw = (thing: Space.Thing) =>
        Effect.gen(function* () {
          const canvas = { width: 80, height: 40, rgba: new Uint8Array(80 * 40 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            light: { direction: [0, 0.3, 1], ambient: 0.3 },
            sky: { kind: "gradient", zenith: "#3060FF", horizon: "#FFFFFF", ground: "#202020" },
            things: [thing],
          })
          return (x: number) => [...canvas.rgba.subarray((20 * 80 + x) * 4, (20 * 80 + x) * 4 + 3)]
        })
      const near = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
        a.every((value, index) => Math.abs(value - (b[index] ?? 0)) <= 1)
      // An even finish draws as its values times the material's would, said whole.
      const finished = yield* draw({ mesh: "even", color: "#C04020" })
      const said = yield* draw({
        mesh: "card",
        color: "#C04020",
        material: { roughness: (0.8 * 0x80) / 255, metalness: 0.5 },
      })
      expect(near(finished(40), said(40))).toBe(true)
      expect(near(finished(40), (yield* draw({ mesh: "card", color: "#C04020", material: made }))(40))).toBe(false)
      // A finish varies across: metal on the left, none on the right, unless the thing says.
      const varied = yield* draw({ mesh: "split", color: "#C04020" })
      expect(near(varied(33), varied(46))).toBe(false)
      const plain = yield* draw({ mesh: "split", color: "#C04020", material: { metalness: 0 } })
      expect(near(plain(33), plain(46))).toBe(true)
      const paired = yield* draw({ mesh: "paired", color: "#C04020" })
      for (const x of [33, 46]) expect(paired(x)).toEqual(varied(x))
      // A part's roughness is the thing's, over the map's, and leaves its metalness map be.
      const smooth = yield* draw({ mesh: "smooth", color: "#C04020" })
      const smoothed = yield* draw({ mesh: "split", color: "#C04020", material: { roughness: 0.2 } })
      expect(near(smooth(33), smooth(46))).toBe(false)
      for (const x of [33, 46]) expect(smooth(x)).toEqual(smoothed(x))

      // A thing's materials by name: the tires glow and the paint doesn't, the thing's material
      // under both.
      const dark = (thing: Omit<Space.Thing, "mesh" | "color">) =>
        Effect.gen(function* () {
          const canvas = { width: 80, height: 40, rgba: new Uint8Array(80 * 40 * 4) }
          yield* drawer.fill(canvas, {
            camera: { position: [0, 0, 6], projection: { kind: "orthographic", height: 4 } },
            light: { direction: [0, 0, -1], ambient: 0 },
            things: [{ mesh: "car", color: "#FF0000", ...thing }],
          })
          return (x: number) => canvas.rgba[(20 * 80 + x) * 4] ?? 0
        })
      const tires = yield* dark({ materials: { Tires: { emission: 1 } } })
      expect([tires(30), tires(50)]).toEqual([0, 255])
      const both = yield* dark({ material: { emission: 0.5 }, materials: { Tires: { emission: 1 } } })
      expect(both(30)).toBe(188)
      expect(both(50)).toBe(255)
      const unknown = yield* Effect.flip(dark({ materials: { Tyres: { emission: 1 } } }))
      expect(unknown.message).toContain(
        `The mesh "car" has no surface named "Tyres"; its surfaces are named Paint, Tires`,
      )
      // A coat all over reaches the tires unless they take it off, as the guide's car does.
      const bare = yield* draw({ mesh: "car", color: "#303030", material: { roughness: 0.6 } })
      const coated = (tires: Space.Material) =>
        draw({
          mesh: "car",
          color: "#303030",
          material: { roughness: 0.6, coat: { strength: 1 } },
          materials: { Tires: tires },
        })
      expect(near((yield* coated({}))(50), bare(50))).toBe(false)
      expect(near((yield* coated({ coat: { strength: 0 } }))(50), bare(50))).toBe(true)
      const nameless = yield* Effect.flip(draw({ mesh: "card", color: "#FFFFFF", materials: { Tires: {} } }))
      expect(nameless.message).toContain(`none of its surfaces has a name`)
    }).pipe(Effect.provide(services)),
)
