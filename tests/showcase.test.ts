import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import showcase, { files } from "../examples/showcase/Showcase.ts"
import { Composition, type Scene } from "corte"
import { provided, resvg } from "./support.ts"

const labels = (node: Scene.Node): ReadonlyArray<string> => {
  switch (node.kind) {
    case "group":
      return node.children.flatMap(labels)
    case "text":
      return [node.text]
    default:
      return []
  }
}

it.effect("replays frozen title edits when seeking the showcase out of order", () =>
  Effect.gen(function* () {
    const input = {
      title: "Before",
      titleEdits: [
        { frame: 240, title: "After" },
        { frame: 150, title: "Superseded" },
        { frame: 150, title: "Middle" },
      ],
    }
    // As `--input` gives it: JSON, decoded with the film's props.
    const { sceneAt } = yield* Composition.prepare(showcase, yield* Composition.decodeInput(showcase, input))
    input.title = "Mutation"
    input.titleEdits.splice(0)

    const frames = [299, 149, 150, 0, 150]
    const scenes = yield* Effect.forEach(frames, (frame) => sceneAt(Composition.FrameIndex.make(frame)), {
      concurrency: 3,
    })
    expect(scenes.map(({ root }) => labels(root)[1])).toEqual(["After", "Before", "Middle", "Before", "Middle"])
    expect(scenes[2]).toEqual(scenes[4])

    const error = yield* Effect.flip(sceneAt(Composition.FrameIndex.make(300)))
    expect(error.message).toBe("Frame 300 is outside [0, 300)")
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("rasterizes the bundled image and reports undeclared image IDs", () =>
  Effect.gen(function* () {
    const { sceneAt } = yield* Composition.prepare(showcase, undefined)
    const scene = yield* sceneAt(Composition.FrameIndex.make(150))
    const { look } = yield* resvg(files)
    const raster = yield* look(scene)
    const center = (540 * scene.width + 1435) * 4
    expect(raster.svg).toContain("data:image/png;base64,")
    expect([...raster.pixels.subarray(center, center + 4)]).not.toEqual([11, 18, 29, 255])

    const missing = yield* resvg({ fonts: files.fonts })
    const error = yield* Effect.flip(missing.look(scene))
    expect(error.message).toBe('Image "wave" is not declared in the composition assets')
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("checks props a film gets from a program, even once its type no longer knows them", () =>
  Effect.gen(function* () {
    // In a list of films, each one's props widen to `unknown`, so any props type-check.
    const films: ReadonlyArray<Composition.Entry> = [showcase]
    const [film] = films
    if (film === undefined) return yield* Effect.die("no film")
    const number = yield* Effect.flip(Composition.prepare(film, 123))
    expect(number).toMatchObject({ _tag: "SchemaError" })
    const shape = yield* Effect.flip(Composition.prepare(film, { title: "", titleEdits: [] }))
    expect(shape).toMatchObject({ _tag: "SchemaError" })
    const { sceneAt } = yield* Composition.prepare(film, { title: "Typed", titleEdits: [] })
    const scene = yield* sceneAt(Composition.FrameIndex.make(0))
    expect(labels(scene.root)[1]).toBe("Typed")
    // An entry may draw on the GPU and say lines, as the command provides both; this one does neither.
  }).pipe(Effect.scoped, Effect.provide(provided)),
)
