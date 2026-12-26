import { expect } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Space, Video } from "corte-video"
import { Inter, skiaOver } from "../../../tests/support.ts"

const h = Space.tags
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
const world = h.world.camera(camera).environment({ background: "black" })
export const prepare = (scene: (age: number) => Space.Picture, fps = 24) => {
  const Shot = Video.view({ name: "Field", reads: { time: Video.Time }, view: (v) => v.space(scene(v.reads.time.age)) })
  return Film.prepare(
    Film.make({
      video: { width: 96, height: 96, fps },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}
export const draw = (field: Space.Grid<3, 1>) =>
  world.children(
    h.mesh(Space.isosurface(field, { level: 0.5, inside: "above" })).material({ color: "#FF0000", unlit: true }),
  )

const fieldInput = Space.input.grid("field", { dimensions: 3 })
const Compare = Space.compute("Compare", {
  attributes: { reference: { size: 1 } },
  outputs: { error: { size: 1, bounds: { low: [0], high: [0] } } },
  wgsl: Space.wgsl`
    let i = input.index;
    let dims = ${fieldInput.cells}();
    let cell = vec3u(i % dims.x, i / dims.x % dims.y, i / (dims.x * dims.y));
    output.error = abs(${fieldInput.load}(cell) - attributes.reference);`,
})

// A nonzero error violates the declared GPU output bounds and fails the render.
export const checkSamples = (field: Space.Grid<3, 1>, reference: Float32Array) =>
  Effect.gen(function* () {
    const { error } = Compare.with({ field, reference })
    const film = yield* prepare(() =>
      world.children(
        h.points.geometry({ positions: new Float32Array(reference.length * 3), opacities: error, diameter: 0.01 }),
      ),
    )
    const { look } = yield* skiaOver(film.assets)
    const image = yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
    expect(image.at(48, 48)).toEqual([0, 0, 0])
  })
