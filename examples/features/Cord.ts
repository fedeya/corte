import { Film, Space, Video } from "corte-video"
import { Effect, Schema } from "effect"

// Move the ends of a cord and let the middle swing. A step carries only the
// position and velocity of each bead. Each relaxation needs the whole
// previous guess, including the guesses made for the beads on either side.
const Predict = Space.compute("Predict", {
  params: Schema.Struct({ deltaTime: Schema.Finite, time: Schema.Finite }),
  attributes: { point: { size: 3 }, velocity: { size: 3 } },
  outputs: { point: { size: 3 } },
  wgsl: Space.wgsl`
    let velocity = attributes.velocity * 0.994;
    output.point = attributes.point + velocity * params.deltaTime - vec3f(0.0, 9.8, 0.0) * params.deltaTime * params.deltaTime;
    if (input.index == 0u || input.index + 1u == input.count) {
      let side = select(-1.0, 1.0, input.index != 0u);
      output.point = vec3f(side * 1.7, 0.5 + side * 0.46 * sin(params.time * 3.0), 0.0);
    }`,
})

const beads = Space.input.list("beads", { size: 3 })
const Relax = Space.compute("Relax", {
  attributes: { point: { size: 3 } },
  outputs: { point: { size: 3 } },
  wgsl: Space.wgsl`
    let i = input.index;
    let p = attributes.point;
    output.point = p;
    if (i > 0u && i + 1u < input.count) {
      let rest = 4.1 / f32(input.count - 1u);
      let left = ${beads.load}(i - 1u) - p;
      let right = ${beads.load}(i + 1u) - p;
      output.point += 0.48 * (left * (1.0 - rest / max(length(left), 0.00001))
        + right * (1.0 - rest / max(length(right), 0.00001)));
    }`,
})

const bounds = { low: [-3, -3, -1], high: [3, 2, 1] } as const
const Cord = Space.simulation("Cord", {
  state: { point: { size: 3, bounds }, velocity: { size: 3 } },
  init: Space.wgsl`
    let x = 2.0 * f32(input.index) / f32(input.count - 1u) - 1.0;
    output.point = vec3f(1.7 * x, 0.5 - 0.8 * (1.0 - x*x), 0.0);`,
  update: ({ state, deltaTime, time }) => {
    let { point } = Predict.with({ point: state.point, velocity: state.velocity, deltaTime, time })
    for (let i = 0; i < 6; i++) point = Relax.with({ point, beads: point }).point
    return { point, velocity: Space.wgsl`(${point} - ${state.point}) / ${deltaTime}` }
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        const cord = yield* Cord.simulate({ count: 49, rate: 120, length: "6 seconds" })
        const colors = Float32Array.from(
          Array.from({ length: cord.count }, (_, i) =>
            i === 0 || i === cord.count - 1 ? [1, 0.32, 0.09] : [0.16, 0.72, 1],
          ).flat(),
        )
        const View = Space.view({
          name: "Cord",
          reads: { time: Video.Time },
          view: (h) =>
            h.world
              .camera({ position: [0, 0, 6], projection: { kind: "orthographic", height: 2.8 } })
              .environment({ background: "#071527" })
              .children(
                h.points
                  .geometry({ positions: Space.sample(cord, h.reads.time).point, colors, diameter: 0.076 })
                  .material({ unlit: true }),
              ),
        })
        yield* Film.shot(Video.view({ name: "Shot", view: (h) => h.space(View(h, {})) }), Film.until(cord.end))
      }),
  }),
)
