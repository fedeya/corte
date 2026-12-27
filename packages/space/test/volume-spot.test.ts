import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Space } from "corte-video"
import { services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { toLinear } from "../../runtime/src/color.ts"
import { prepare } from "./field-check.ts"

const h = Space.tags
const studio = h.world
  .camera({ position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } })
  .environment({ background: "black", light: false, antialias: false })
const render = Effect.fnUntraced(function* (scene: Space.Picture) {
  const film = yield* prepare(() => scene)
  const { look } = yield* skiaOver(film.assets)
  const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
  return toLinear((image.at(72, 48)[0] ?? 0) / 255)
})
it.effect.skipIf(!spaceReady)(
  "keeps a spot thinner than the step visible and attenuates it through the unlit foreground",
  () =>
    Effect.gen(function* () {
      // A 2° cone here spans 0.07 world units in a grid six units deep.
      const long = { low: [0.5, -0.5, -3], high: [1.5, 0.5, 3] } as const
      const field = Space.field.toGrid(Space.grid([1], { ...long, cells: [1, 1, 1] }), { ...long, cellSize: 0.5 })
      const haze = h.volume(field).medium({ scattering: { distance: 8, forward: 0 } })
      const source = h.spotLight.style({
        color: "white",
        angle: 2,
        softness: 0,
        range: 20,
        intensity: 20,
        shadow: false,
      })
      const probe = (z: number) => source.position([-1, -0.021, z]).target({ local: [2, -0.021, z] })
      const near = yield* render(studio.children(haze, probe(2)))
      const far = yield* render(studio.children(haze, probe(-2)))
      const both = yield* render(studio.children(haze, probe(2), probe(-2)))
      expect(near).toBeGreaterThan(0.06)
      expect(far / near).toBeCloseTo(Math.exp(-4 / 8), 1)
      expect(Math.abs(both - near - far)).toBeLessThan(0.01)
    }).pipe(Effect.provide(services)),
)
