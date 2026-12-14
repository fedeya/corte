import { Film, Sound, Space, Video } from "corte-video"
import { Duration, Effect, Schema } from "effect"

// A coaster made from one curve. Its rails and spine are swept along it, its ties and supports
// stand at even distances along it, a train of two cars rides it at a steady speed, and the
// second lap is seen from the front seat. Move a point of the track and everything follows: the
// rails, how many ties there are, where the cars are, and how long a lap takes.

const track = Space.curve(
  [
    [-9, 1.4, 0],
    [-6, 0.8, -5],
    [0, 1.2, -6.5],
    [5, 5.2, -5],
    [8, 1.4, -0.5],
    [6, 0.9, 4.5],
    [1, 3.2, 6],
    [-3, 0.7, 4.5],
    [-8.5, 1.1, 4],
  ],
  // Its ties stay level over the hills, as a track's are built.
  { closed: true, level: true },
)
const length = Space.curveLength(track)
/** How fast the train goes, in units a second. */
const speed = 6.5
/** One lap, as long as the track makes it. */
const lap = Duration.seconds(length / speed)

// A tie every half unit or so, as many as fit evenly round, so the last meets the first.
const ties = Math.round(length / 0.5)
const tieAt = (index: number) => Space.onCurve(track, { distance: (index * length) / ties })

/** A circle of `radius` round `[x, y]`, beside the track, for a rail swept along it. */
const round = (x: number, y: number, radius: number) =>
  Array.from({ length: 12 }, (_, i): readonly [number, number] => {
    const angle = (-i / 12) * Math.PI * 2
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)]
  })
const steel = { color: "#D9DEE5", metalness: 0.8, roughness: 0.3 }
const meshes = {
  left: Space.sweep({ curve: track, shape: round(-0.36, 0.06, 0.045) }),
  right: Space.sweep({ curve: track, shape: round(0.36, 0.06, 0.045) }),
  spine: Space.sweep({ curve: track, shape: round(0, -0.2, 0.11) }),
  tie: Space.box({ width: 0.92, height: 0.05, depth: 0.12 }),
  post: Space.cylinder({ segments: 16 }),
  car: Space.box({ width: 0.78, height: 0.42, depth: 1.05, radius: 0.1, segments: 3 }),
  seat: Space.box({ width: 0.62, height: 0.3, depth: 0.16, radius: 0.04, segments: 2 }),
  ground: Space.plane({ width: 400, height: 400 }),
}

const h = Space.tags
const structure = h.group(
  h.mesh(meshes.left).material(steel),
  h.mesh(meshes.right).material(steel),
  h.mesh(meshes.spine).material({ color: "#E2483D", roughness: 0.45 }),
  h.instances
    .placements(Array.from({ length: ties }, (_, i) => tieAt(i)))
    .children(h.mesh(meshes.tie).position([0, -0.03, 0]).material({ color: "#3A3F47", roughness: 0.7 })),
  // A post under every eighth tie, from the ground to the spine.
  h.instances
    .placements(
      Array.from({ length: Math.floor(ties / 8) }, (_, i) => {
        const { position } = tieAt(i * 8)
        return Space.between([position[0], 0, position[2]], [position[0], position[1] - 0.25, position[2]], 0.12)
      }),
    )
    .children(h.mesh(meshes.post).material({ color: "#F1F0EA", roughness: 0.6 })),
)

/** A car, its front along the track: a rounded body with a seat in it. */
const car = (color: string) =>
  h.group(
    h
      .mesh(meshes.car)
      .position([0, 0.34, 0])
      .material({ color, roughness: 0.35, coat: { roughness: 0.05 } }),
    h.mesh(meshes.seat).position([0, 0.62, -0.2]).material({ color: "#1C1E22", roughness: 0.8 }),
  )

const Ride = Space.view({
  name: "Ride",
  props: Schema.Struct({ seat: Schema.Boolean }),
  reads: { time: Video.Time },
  view: (h) => {
    const distance = speed * h.reads.time.age
    const front = Space.onCurve(track, { distance })
    const back = Space.onCurve(track, { distance: distance - 1.25 })
    // The rider's eyes, in the front car's own axes, looking down the track five units on.
    const eyes = Space.placement([front])([0, 0.95, 0.05])
    const ahead = Space.placement([Space.onCurve(track, { distance: distance + 5 })])([0, 0.6, 0])
    const orbit = 0.35 + 0.05 * h.reads.time.age
    const camera = h.props.seat
      ? { position: eyes, target: ahead, up: front.up }
      : { position: [19 * Math.sin(orbit), 10, 19 * Math.cos(orbit)] as const, target: [0, 1.5, 0] as const }
    return h.world
      .camera({ ...camera, projection: { kind: "perspective", fov: h.props.seat ? 70 : 38 } })
      .environment({
        sky: { kind: "gradient", zenith: "#3E7CC0", horizon: "#F3D7B0", ground: "#6C7A4E" },
        light: { direction: [-0.6, 1, 0.45], color: "#FFF1DE", ambient: 0.32, shadow: { softness: 0.05 } },
        tone: "neutral",
        fog: { near: 25, far: 90, color: "#E9DCC6" },
      })
      .children(
        h.mesh(meshes.ground).rotation([-90, 0, 0]).material({ color: "#7C9A5A", roughness: 0.95 }),
        structure,
        h.group.placement(front).children(car("#F2B33D")),
        h.group.placement(back).children(car("#2F8F9D")),
      )
  },
})

const Wide = Video.view({ name: "Wide", view: (h) => h.space(Ride(h, { props: { seat: false } })) })
const Seat = Video.view({ name: "Seat", view: (h) => h.space(Ride(h, { props: { seat: true } })) })

// The wheels clack over each tie: at a steady speed, a tie every so often, exactly.
const clack = Sound.synth("Clack", {
  role: "effects",
  length: Duration.times(lap, 2),
  render: (age) => {
    const since = ((speed * age) % (length / ties)) / speed
    const hiss = Math.sin(age * 91_771.3) * Math.sin(age * 12_345.7)
    const tick = Math.exp(-since * 260) * (0.3 * Math.sin(2 * Math.PI * 1800 * since) + 0.2 * hiss)
    const rumble = 0.16 * Math.sin(2 * Math.PI * 48 * age) + 0.08 * Math.sin(2 * Math.PI * 73 * age + Math.sin(age))
    return (tick + rumble) * Math.min(1, age * 3)
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Effect.gen(function* () {
        yield* Sound.play(clack)
        yield* Film.shot(Wide, { length: lap })
        yield* Film.shot(Seat, { length: lap })
      }),
  }),
)
