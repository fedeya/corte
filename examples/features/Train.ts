import { Animation, Film, Space, Video } from "corte-video"
import { Effect, Result, Schema } from "effect"

// A night train passes through the rain. The drops meet the train as it's drawn: they glance off its
// rounded roof, run down its sides and drip from its edges, and ride along on it for a while. The
// train is measured once, standing still, into a grid of how far each point is from it and which
// way is out; the rain reads that grid where the train is at each step.

// The train, standing at the origin, its nose toward +x: the same parts are drawn and measured.
const length = 12
const width = 2.4
const body = { bottom: 0.55, top: 2.7 }
const roof = { rise: 0.45 }
const windows = Array.from({ length: 9 }, (_, i) => -length / 2 + 1.1 + i * 1.15)
const train = Space.tags.group.key("train").children(
  Space.tags.box
    .geometry({ width: length, height: body.top - body.bottom, depth: width })
    .position([0, (body.top + body.bottom) / 2, 0])
    .material({ color: "#8E1E22", roughness: 0.35, metalness: 0.3 }),
  // The roof: a cylinder along the train, flattened into an arc that rises from the body's top.
  Space.tags.group
    .position([0, body.top, 0])
    .scale([1, (2 * roof.rise) / width, 1])
    .children(
      Space.tags.cylinder
        .geometry({ radius: width / 2, height: length, segments: 48 })
        .rotation([0, 0, 90])
        .material({ color: "#6F7378", roughness: 0.3, metalness: 0.6 }),
    ),
  // The nose: half a squashed ball that closes the front.
  Space.tags.sphere
    .geometry({ radius: width / 2, segments: 48 })
    .position([length / 2, (body.top + body.bottom) / 2 + 0.1, 0])
    .scale([1.3, (body.top - body.bottom + roof.rise) / width, 1])
    .material({ color: "#8E1E22", roughness: 0.35, metalness: 0.3 }),
  // Lit windows a hair proud of each side.
  ...windows.flatMap((x) =>
    [-1, 1].map((side) =>
      Space.tags.box
        .geometry({ width: 0.8, height: 0.7, depth: 0.02 })
        .position([x, 1.95, side * (width / 2 + 0.01)])
        .material({ color: "#FFD58A", emission: 2.5, unlit: true }),
    ),
  ),
  // The bogies under it, dark.
  ...[-length / 2 + 2, length / 2 - 2].map((x) =>
    Space.tags.box
      .geometry({ width: 2.6, height: 0.5, depth: width - 0.3 })
      .position([x, 0.3, 0])
      .material({ color: "#16181B", roughness: 0.8 }),
  ),
)

// Where the train is: it crosses the street from left to right at 4 units a second, rocking a
// little on its springs. The same function places the drawn train and the one the drops meet.
const trainAt = (seconds: number) =>
  ({ position: [-14 + 4 * seconds, 0, 0], rotation: [1.5 * Math.sin(5 * seconds), 0, 0] }) satisfies Space.Placement

// The street the rain falls on.
const street = { x: 11, z: 4, top: 9 } as const
const f = (value: number) => value.toFixed(3)

const field = Space.input.grid("train", { dimensions: 3, size: 4 })

const Rain = Space.simulation("Rain", {
  params: Schema.Struct({
    seed: Schema.Finite,
    // The world into the train's coordinates, where it was measured; the train's own into the
    // world's; and the same a step later, for how fast each point of it moves.
    toTrain: Space.Matrix,
    fromTrain: Space.Matrix,
    trainNext: Space.Matrix,
  }),
  state: {
    position: { size: 3, bounds: { low: [-street.x, 0, -street.z], high: [street.x, street.top, street.z] } },
    velocity: { size: 3 },
    restarts: { size: 1 },
  },
  init: Space.wgsl`
    let s = u32(params.seed);
    let street = vec3f(${f(street.x)}, ${f(street.top)}, ${f(street.z)});
    let at = vec3f(random(input.index, s), random(input.index, s + 1u), random(input.index, s + 2u));
    output.position = vec3f((at.x * 2.0 - 1.0) * street.x, at.y * street.y, (at.z * 2.0 - 1.0) * street.z);
    output.velocity = vec3f(0.6, -7.0 - 2.0 * random(input.index, s + 3u), 0.0);`,
  update: Space.wgsl`
    let street = vec3f(${f(street.x)}, ${f(street.top)}, ${f(street.z)});
    var v = state.velocity + vec3f(0.0, -9.8, 0.0) * input.seconds;
    var p = state.position + v * input.seconds;
    // The train, read where it is now: a drop inside it is put back on its surface. What it keeps
    // of its speed is measured against the surface's: it loses what went into the surface, bounces
    // a little, and drags along it, so it rides with the train, runs down the roof's slope and
    // drips once it's off an edge.
    let local = (params.toTrain * vec4f(p, 1.0)).xyz;
    let out = ${field.sample}(local);
    if (out.w < 0.0) {
      let n = normalize((params.fromTrain * vec4f(out.xyz, 0.0)).xyz);
      p -= n * out.w;
      let moving = ((params.trainNext * vec4f(local, 1.0)).xyz - (params.fromTrain * vec4f(local, 1.0)).xyz) / input.seconds;
      var rel = v - moving;
      let into = dot(rel, n);
      if (into < 0.0) {
        rel -= n * into * 1.25;
        rel *= 0.92;
      }
      v = rel + moving;
    }
    // A drop that reaches the ground, or leaves the street, starts again above, somewhere new.
    if (p.y < 0.0 || abs(p.x) > street.x || abs(p.z) > street.z) {
      let s = u32(params.seed) + input.step * 4u;
      let at = vec3f(random(input.index, s), random(input.index, s + 1u), random(input.index, s + 2u));
      p = vec3f((at.x * 2.0 - 1.0) * street.x, street.y - 2.0 * at.y, (at.z * 2.0 - 1.0) * street.z);
      v = vec3f(0.6, -7.0, 0.0);
      output.restarts = state.restarts + 1.0;
    }
    output.position = clamp(p, vec3f(-street.x, 0.0, -street.z), street);
    output.velocity = v;`,
  between: Space.wgsl`
    let restarted = after.restarts != before.restarts;
    output.position = select(mix(before.position, after.position, input.toward), after.position, restarted);
    output.velocity = after.velocity;
    output.restarts = after.restarts;`,
})

const Street = (rain: Space.Simulation<{ position: 3; velocity: 3; restarts: 1 }>) =>
  Space.view({
    name: "Street",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      const drops = Space.sample(rain, now)
      const drift = Animation.progress(now, {})
      return h.world
        .camera({
          position: [2.5 - 2 * drift, 4.4, 9.5],
          target: [0, 2.1, 0],
          projection: { kind: "perspective", fov: 45 },
        })
        .environment({
          light: { direction: [-0.4, 1, 0.6], color: "#5B6E8C", ambient: 0.2, sky: "#2A3850", ground: "#06070A" },
          background: "#070A0F",
          fog: { color: "#0C121B", near: 8, far: 34, scatter: { strength: 0.6 } },
          tone: "agx",
        })
        .children(
          h.plane
            .geometry({ width: 80, height: 40 })
            .rotation([-90, 0, 0])
            .material({ color: "#1C1F24", roughness: 0.2 }),
          // The rails.
          ...[-0.75, 0.75].map((z) =>
            h.box
              .geometry({ width: 40, height: 0.08, depth: 0.1 })
              .position([0, 0.04, z])
              .material({ color: "#4A4D52" }),
          ),
          // A lamp over the street lights the rain and the train as it passes under.
          h.spotLight
            .position([1, 7, 3])
            .target({ local: [0, 0, 0] })
            .style({ color: "#FFD9A8", intensity: 14, range: 18, angle: 40, softness: 0.5, shadow: true }),
          h.group.key("moving").position(trainAt(now.age).position).rotation(trainAt(now.age).rotation).children(train),
          h.points.geometry({ positions: drops.position, diameter: 0.018 }).material({ color: "#C9D9EC", unlit: true }),
        )
    },
  })

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        // The train measured once, where it stands still.
        const measured = yield* Effect.fromResult(
          Space.hittable(train).pipe(Result.flatMap(Space.distanceField({ cell: 0.1, margin: 0.6 }))),
        )
        const rain = yield* Rain.simulate({
          seed: 5,
          toTrain: (now) => Space.matrix([], { in: [trainAt(now.age)] }),
          fromTrain: (now) => Space.matrix([trainAt(now.age)]),
          trainNext: (now) => Space.matrix([trainAt(now.age + 1 / now.fps)]),
          train: measured,
          count: 50_000,
          rate: 120,
          length: "6 seconds",
        })
        const Lit = Street(rain)
        const Shot = Video.view({ name: "Shot", view: (h) => h.space(Lit(h, {})).shutter({ samples: 4 }) })
        yield* Film.shot(Shot, Film.until(rain.end))
      }),
  }),
)
