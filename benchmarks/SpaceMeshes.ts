import { Effect, Schema } from "effect"
import { Film, Space, Video } from "corte-video"

// Time the same 400 moving boxes as individual meshes and as two repeated variants.
// Repeat with {"instances":true} and a different output path, then compare the files.
//
//   echo '{"instances":false}' > /tmp/boxes.json
//   time bun run corte render benchmarks/SpaceMeshes.ts --input /tmp/boxes.json --output /tmp/meshes.mp4 --silent --json

const video = { width: 1280, height: 720, fps: 30 }
const seconds = 40
const Input = Schema.Struct({ instances: Schema.Boolean })
const Boxes = Space.make("Boxes", { meshes: { box: Space.box() } })
const Grid = Boxes.view({
  name: "Grid",
  props: Input,
  reads: { time: Video.Time },
  view: (h) => {
    const frame = Math.round(h.reads.time.age * video.fps)
    const progress = frame / (seconds * video.fps - 1)
    const angle = (progress - 0.5) * 1.2
    const slider = -1.25 + 2.5 * progress
    const position = (i: number): Space.Vec3 => [
      ((i % 20) - 9.5) * 0.1325,
      (Math.floor(i / 20) - 9.5) * 0.1325,
      Math.sin(i * 3.1 + slider * 1.5) * 0.33,
    ]
    const world = h.world
      .camera({
        position: [5 * Math.sin(angle), 1.4, 5 * Math.cos(angle)],
        target: [0, 0, 0],
        projection: { kind: "perspective", fov: 36 },
      })
      .environment({ background: "#151922", light: { direction: [3, 4, 5], ambient: 0.25 } })
    if (h.props.instances) {
      return world.children(
        h.instances
          .variants({
            warm: h.mesh("box").scale(0.105).material({ color: "#F2AC45" }),
            cool: h.mesh("box").scale(0.105).material({ color: "#3BAE99" }),
          })
          .placements(
            Array.from(
              { length: 400 },
              (_, i) => ({ variant: i % 2 ? "cool" : "warm", position: position(i) }) as const,
            ),
          ),
      )
    }
    return world.children(
      Array.from({ length: 400 }, (_, i) =>
        h
          .mesh("box")
          .scale([0.105, 0.105, 0.105])
          .position(position(i))
          .material({ color: i % 2 ? "#3BAE99" : "#F2AC45" }),
      ),
    )
  },
})

const Turn = Video.view({
  name: "Turn",
  props: Input,
  view: (h) => h.space(Grid(h, { props: h.props })).geometry({ width: video.width, height: video.height }),
})

export default Film.entry(
  Film.make({
    video,
    props: Input,
    timeline: (input) => Film.shot(Turn, Effect.succeed(input), { length: `${seconds} seconds` }),
  }),
)
