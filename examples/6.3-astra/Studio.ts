import { Film, Space, Video } from "corte-video"
import { regular, heavy, medium, pen, size, smoothStep } from "./art.ts"
import { coupe } from "./Car.ts"
import { race } from "./Race.ts"
import { assembly, bench } from "./Bench.ts"
import { keys } from "./Hands.ts"
import { cosmos } from "./Cosmos.ts"

// A second film using exactly the same parts as the master. No video inputs.
const g = Space.tags
const paper = "#eef2f4"
const sky = "#8ec9fa"

function cutaway(h: Video.H, u: number) {
  const separate = (1 - smoothStep(u, 0.97, 2.51)) * (0.83 + 0.17 * smoothStep(u, 0, 0.75))
  const yaw = -1.04 + u * 0.44
  const radius = 7.45 + 1.12 * separate
  const world = g.world
    .camera({
      position: [radius * Math.sin(yaw), 2.3 + separate * 1.7, radius * Math.cos(yaw)],
      target: [0, 0.65 + 0.49 * separate, 0.15],
      projection: { kind: "perspective", fov: 29 },
    })
    .environment({
      light: { direction: [-0.56, 1, 0.6], ambient: 0.46 },
      sky: { kind: "gradient", zenith: "#caddf1", horizon: "#dbd6cb", ground: "#252736", shown: false },
      occlusion: { radius: 0.36, strength: 0.86 },
      tone: "neutral",
      exposure: -0.64,
    })
    .children(
      coupe(60 * u, 0, "#770817", false, separate),
      g.pointLight.position([3, 3, -1]).style({ color: "#addfff", intensity: 12, range: 9 }),
    )
  return h.space(world).geometry(size)
}

const chapters = [
  {
    title: "Bodywork",
    module: "Car.ts  +  Race.ts",
    steps: ["Separate the panels", "Assemble the coupe", "Light the tunnel"],
    at: [1, 2.8],
    draw: (h: Video.H, u: number) => (u < 2.8 ? cutaway(h, u) : race(h, (514 + 58 * (u - 2.8)) / 60, "chase")),
  },
  {
    title: "Piano",
    module: "Fingering.ts  +  Hands.ts",
    steps: ["Time the notes", "Lead with the wrist", "Follow the fingertips"],
    at: [1.05, 2.61],
    draw: (h: Video.H, u: number) =>
      u < 1.05 ? keys(h, 14.12 + u, false) : keys(h, 17.18 + u, true, 1280, 720, u >= 2.61),
  },
  {
    title: "Gripper",
    module: "Bench.ts",
    steps: ["Fit the pads", "Lift the cylinder", "Pull the camera back"],
    at: [1.47, 2.72],
    draw: (h: Video.H, u: number) =>
      u < 1.47
        ? assembly(h, 22.95 + u, true)
        : bench(h, u < 2.72 ? 28.51 + (u - 1.47) * 1.15 : 32.69 + (u - 2.72) * 1.13),
  },
  {
    title: "Orbit",
    module: "Cosmos.ts",
    steps: ["Wrap the map", "Light the cities", "Add atmosphere and visor"],
    at: [0.95, 1.79],
    draw: (h: Video.H, u: number) =>
      cosmos(h, (4066 + u * 19 + 52 * smoothStep(u, 2.8, 4)) / 60, {
        post: true,
        stage: 3 * smoothStep(u, 0.51, 2.73),
      }),
  },
] as const

const Studio = Video.view({
  name: "Studio",
  reads: { time: Video.Time },
  view: (h) => {
    const { text, dot, box, group } = pen(h)
    const frame = Math.round(h.reads.time.age * 60)
    const i = Math.floor(frame / 240)
    const u = (frame % 240) / 60
    const chapter = chapters[i] ?? chapters[0]
    const step = u < chapter.at[0] ? 0 : u < chapter.at[1] ? 1 : 2
    const bare = step < 2 && i === 0
    return h.group
      .geometry({ ...size, align: "center" })
      .style({ clip: "box", fill: "#0c1016", transform: { scale: 1.5 } })
      .children(
        text("corte", 54, 58, 32, paper, heavy),
        text("Astra   /   Behind the scenes", 147, 59, 21, "#9daab9", medium),
        text(`0${i + 1}   /   04`, 1132, 60, 21, sky, medium),
        box(54, 105, 1172, 1, "#373e46"),
        text(chapter.title, 54, 229, 51, paper, heavy),
        text(chapter.module, 55, 279, 19, "#9daab9", medium),
        ...chapter.steps.map((label, j) =>
          group(55, 357 + 51 * j, 315, 42).children(
            dot(7, 21, 5, j === step ? sky : "#39444d"),
            text(label, 26, 21, 22, j === step ? paper : "#83909e", medium),
          ),
        ),
        group(400, 149, 824, 463.5)
          .style({ clip: "box", radius: 16, fill: i === 2 && step === 0 ? "#eff1f3" : "#161e28" })
          .children(
            bare &&
              h.ellipse.geometry({ at: { x: 175, y: 299 }, width: 466, height: 53 }).style({ fill: "#000a", blur: 26 }),
            group(-228, -128.25)
              .style({ transform: { scale: 824 / 1280 } })
              .children(chapter.draw(h, u)),
          ),
        ...chapters.map((_, j) => box(54 + 295 * j, 661, 286, 3, "#303843")),
        ...chapters.slice(0, i + 1).map((_, j) => box(54 + 295 * j, 661, 286 * (j < i ? 1 : (u + 1 / 60) / 4), 3, sky)),
      )
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1920, height: 1080, fps: 60 },
    defaultFont: regular,
    timeline: () => Film.shot(Studio, { length: `${chapters.length * 240} frames` }),
  }),
)
