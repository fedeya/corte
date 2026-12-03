import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import showcase, { files } from "../examples/showcase/Showcase.ts"
import { Composition, type Scene } from "corte"
import { resvg } from "./support.ts"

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
