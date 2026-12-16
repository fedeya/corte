import { Animation, Easing, Film, Space, Video } from "corte-video"
import { Context, Effect, Layer, Schema } from "effect"

// Rain on a street at night, stepped on the GPU: each drop falls faster and faster, glances off
// an umbrella that crosses the street, and starts again at the top once it reaches the ground.
// Where a drop is depends on every step before, so the film says how a drop moves
// from one step to the next and corte steps there for any frame. A street lamp lights the rain as
// it crosses its cone and the camera drifts along the street.

// Where the umbrella's canopy is: the same function moves the drawn umbrella and the one the
// drops hit, so the two never part.
const umbrellaAt = (now: Video.Now): readonly [number, number, number] => [
  -4 + 8 * Animation.progress(now, { start: "1 second", length: "5 seconds" }, { easing: Easing.easeInOut }),
  1.9,
  0.3,
]

// The street the rain falls on: x from -7 to 7, z from -3 to 3, drops born up to 11 high. One
// set of numbers for the bounds the renderer culls by and for the WGSL that keeps drops inside.
const street = { x: 7, z: 3, top: 11 } as const
// The same closed mesh supplies the picture and the distance samples.
const canopy = Space.tags.sphere.geometry({ radius: 0.9 }).scale([1, 0.45, 1])
class Canopy extends Context.Service<Canopy, Space.DistanceField>()("Rain/Canopy") {
  static readonly layer = Layer.effect(Canopy, Space.distanceField(canopy, { cellSize: 0.03 }))
}
const umbrella = Space.input.distance("umbrella")
const f = (value: number) => value.toFixed(3)

const Rain = Space.simulation("Rain", {
  params: Schema.Struct({ seed: Schema.Finite, wind: Schema.Finite }),
  state: {
    position: { size: 3, bounds: { low: [-street.x, 0, -street.z], high: [street.x, street.top, street.z] } },
    velocity: { size: 3 },
    // How many times a drop has started again at the top.
    restarts: { size: 1 },
  },
  init: Space.wgsl`
    let s = u32(params.seed);
    let street = vec3f(${f(street.x)}, ${f(street.top)}, ${f(street.z)});
    let at = vec3f(random(input.index, s), random(input.index, s + 1u), random(input.index, s + 2u));
    output.position = vec3f((at.x * 2.0 - 1.0) * street.x, at.y * street.y, (at.z * 2.0 - 1.0) * street.z);
    output.velocity = vec3f(0.0, -6.0 - 2.0 * random(input.index, s + 3u), 0.0);`,
  update: Space.wgsl`
    let street = vec3f(${f(street.x)}, ${f(street.top)}, ${f(street.z)});
    var v = state.velocity + vec3f(params.wind, -9.8, 0.0) * input.deltaTime;
    var p = state.position + v * input.deltaTime;
    // Push the drop clear and bounce in the moving canopy's frame.
    let hit = ${umbrella.sample}(p);
    let radius = 0.009;
    if (hit.valid && hit.distance < radius) {
      p += (radius - hit.distance) * hit.normal;
      let relative = v - hit.velocity;
      let approach = dot(relative, hit.normal);
      if (approach < 0.0) {
        v = hit.velocity + 0.5 * (relative - 1.6 * approach * hit.normal);
      }
    }
    // A drop that reaches the ground, or blows off the street, starts again above the picture, somewhere new.
    if (p.y < 0.0 || abs(p.x) > street.x) {
      let s = u32(params.seed) + input.step * 4u;
      let at = vec3f(random(input.index, s), random(input.index, s + 1u), random(input.index, s + 2u));
      p = vec3f((at.x * 2.0 - 1.0) * street.x, street.y - 3.0 * at.y, (at.z * 2.0 - 1.0) * street.z);
      v = vec3f(0.0, -6.0, 0.0);
      output.restarts = state.restarts + 1.0;
    }
    output.position = clamp(p, vec3f(-street.x, 0.0, -street.z), street);
    output.velocity = v;`,
  // A drop that started again at the top is drawn where it is, not on a line from where it splashed.
  between: Space.wgsl`
    let restarted = after.restarts != before.restarts;
    output.position = select(mix(before.position, after.position, input.toward), after.position, restarted);
    output.velocity = after.velocity;
    output.restarts = after.restarts;`,
})

// Where the street lamp is and where it points: it lights the drops inside its cone, brighter
// the nearer they are, and the drops outside it keep a little of the night sky.
const lamp = { position: [1.5, 5, -1.2], target: [1.5, 0, -0.4] } as const
const Glint = Space.compute("Glint", {
  params: Schema.Struct({
    lamp: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]),
    aim: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]),
  }),
  attributes: { position: { size: 3 } },
  outputs: { color: { size: 3, bounds: { low: [0, 0, 0], high: [4, 4, 4] } } },
  wgsl: Space.wgsl`
    let away = attributes.position - params.lamp;
    let inside = smoothstep(0.93, 0.97, dot(normalize(away), normalize(params.aim)));
    let near = 1.0 / (1.0 + 0.12 * dot(away, away));
    output.color = vec3f(0.035, 0.05, 0.08) + vec3f(3.0, 2.4, 1.6) * inside * near;`,
})

const Street = (rain: Space.Simulation<{ position: 3; velocity: 3; restarts: 1 }>) =>
  Space.view({
    name: "Street",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const drops = Space.sample(rain, now)
      // The lamp's light on each drop, worked out on the GPU from where the simulation put it.
      const aim = [
        lamp.target[0] - lamp.position[0],
        lamp.target[1] - lamp.position[1],
        lamp.target[2] - lamp.position[2],
      ] as const
      const { color } = Glint.with({ lamp: lamp.position, aim, position: drops.position })
      const [ux, uy, uz] = umbrellaAt(now)
      const drift = -1.5 + 3 * Animation.progress(now, {}, { easing: Easing.easeInOut })
      return h.world
        .camera({
          position: [drift, 2.8, 9],
          target: [drift * 0.5, 1.5, 0],
          projection: { kind: "perspective", fov: 45 },
        })
        .environment({
          light: { direction: [0.3, 1, 0.4], color: "#0C1320", ambient: 0.05, sky: "#0C1320", ground: "#050608" },
          background: "#05070B",
          fog: { color: "#0A1018", near: 4, far: 30, scatter: { strength: 1.5 } },
          tone: "agx",
        })
        .children(
          h.plane
            .geometry({ width: 20, height: 10 })
            .rotation([-90, 0, 0])
            .material({ color: "#22262C", roughness: 0.25 }),
          // The lamp post and its lamp, which lights the rain that crosses its cone.
          h.box.position([1.5, 2.5, -1.5]).scale([0.12, 5, 0.12]).material({ color: "#2B2F36" }),
          h.spotLight
            .position([...lamp.position])
            .target({ local: [...lamp.target] })
            .style({ color: "#FFD9A0", intensity: 9, range: 14, angle: 34, softness: 0.4, shadow: true }),
          canopy.position([ux, uy, uz]).material({ color: "#C0303A", roughness: 0.5 }),
          h.box
            .position([ux, uy - 0.6, uz])
            .scale([0.03, 1.2, 0.03])
            .material({ color: "#1A1A1A" }),
          h.points.geometry({ positions: drops.position, colors: color, diameter: 0.018 }).material({ unlit: true }),
        )
    },
  })

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        const field = yield* Canopy
        const rain = yield* Rain.simulate({
          seed: 11,
          wind: 0.4,
          umbrella: { field, placement: (now) => ({ position: umbrellaAt(now) }) },
          count: 80_000,
          rate: 120,
          length: "7 seconds",
        })
        const Lit = Street(rain)
        const Shot = Video.view({ name: "Shot", view: (h) => h.space(Lit(h, {})).shutter({ samples: 4 }) })
        // The shot lasts as long as the rain runs.
        yield* Film.shot(Shot, Film.until(rain.end))
      }),
  }).pipe(Film.provide(Canopy.layer)),
)
