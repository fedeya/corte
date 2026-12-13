import { Effect, Result, Schema } from "effect"
import { Animation, Assets, Easing, Film, Path, Scene, Sound, Text, Video } from "corte-video"
import { Typography } from "corte-video/kit"
import { defaultFont } from "../hello-video/settings.ts"

// A night ident. Run the same flight backwards to return to the lettering.
const width = 1440
const height = 810
const face = Assets.font("Black", new URL("../cuadro/assets/fonts/InterDisplay-Black.otf", import.meta.url))
const moon = Schema.decodeSync(Path.Region)("M 65 -236 A 248 248 0 1 0 230 98 A 220 220 0 0 1 65 -236 Z")
const { PI, sin, cos, exp } = Math
const { random } = Animation
const stars = Array.from({ length: 850 }, (_, i) => ({
  x: width * random(24, i),
  y: height * random(143, i),
  scale: 0.14 + random(82, i) ** 4,
}))

const Night = Video.view({
  name: "Night",
  reads: { time: Video.Time, fonts: Video.Fonts },
  view: (h) => {
    const time = h.reads.time
    const t = time.age
    const title = Text.layout("LUNA", { fonts: h.reads.fonts, font: face, fontSize: 392, letterSpacing: -14 })
    if (Result.isFailure(title)) return h.group()
    const between = (start: Video.Edge, end: Video.Edge) =>
      Animation.progress(time, { start, end }, { easing: Easing.easeInOut })
    const progress = between("1 second", "3.5 seconds") - between("4.5 seconds", "7 seconds")
    const wave = sin(progress * PI)
    const halo = Scene.Paint.Radial({
      center: { x: "50%", y: "50%" },
      radius: 680 + 140 * wave,
      stops: [
        { offset: 0, color: "#BC83F7" },
        { offset: 0.31, color: "#5233BA" },
        { offset: 0.68, color: "#191D66" },
        { offset: 1, color: "#060927" },
      ],
    })
    const orbit = (index: number) => {
      const rx = 584 + index * 61
      const ry = 282 + index * 42
      const a = ((index + 1) * PI) / 2 + (t * PI) / 4
      const size = 7 + index * 4
      return h.group
        .geometry({ width, height })
        .style({ transform: { rotation: -17 } })
        .children(
          h.ellipse
            .geometry({ width: 2 * rx, height: 2 * ry, align: "center" })
            .style({ stroke: { paint: "#B9C6FF", width: 1 }, opacity: 0.32 }),
          h.ellipse
            .geometry({
              at: { x: width / 2 + rx * cos(a), y: height / 2 + ry * sin(a) },
              anchor: "center",
              width: size,
              height: size,
            })
            .style({ fill: index === 1 ? "#FFB88C" : "#95DAFF" }),
        )
    }
    return h.group
      .geometry({ width, height })
      .style({ fill: halo })
      .children(
        h.instances
          .placements(stars.map((star, i) => ({ ...star, opacity: 0.55 + 0.44 * sin(2 * t + i) })))
          .children(h.ellipse.geometry({ width: 3, height: 3 }).style({ fill: "#EBF3FF" })),
        [0, 1, 2].map(orbit),
        Typography.ParticleMorph(h, {
          from: title.success,
          to: moon,
          progress,
          spacing: 5,
          scatter: 238,
          seed: 53,
          fill: "#FFEDBB",
        }).geometry({ align: "center" }),
        [0, 1, 2, 3].map((i) => {
          const angle = (i * PI) / 2 + 0.16 * t
          const x = 818 + 103 * cos(angle)
          const y = 315 + 100 * sin(angle)
          const r = (14 + 8 * cos(3 * t + i)) * progress ** 8
          return h.path
            .source(
              `M ${x} ${y - r} q 1 ${r} ${r} ${r} q ${-r} 1 ${-r} ${r} q -1 ${-r} ${-r} ${-r} q ${r} -1 ${r} ${-r} Z`,
            )
            .style({ fill: "#FFEDBB", opacity: progress })
        }),
      )
  },
})

const bells = Sound.synth("luna", {
  role: "music",
  length: "8 seconds",
  render: (t) => {
    const pad = [98, 146.83, 196, 293.66, 369.99].reduce(
      (sum, hz, i) => sum + 0.045 * sin(2 * PI * hz * t + sin(2 * t + i)),
      0,
    )
    const glints = [587.33, 739.99, 880, 1174.66, 987.77, 880, 739.99, 587.33].reduce((sum, hz, i) => {
      const age = t - (1 + i * 0.75)
      if (age < 0) return sum
      const phase = 2 * PI * hz * age
      return (
        sum + 0.105 * sin(phase + 1.4 * sin(phase * 2.01) * exp(-8 * age)) * exp(-2.7 * age) * Math.min(1, age * 150)
      )
    }, 0)
    return (pad + glints) * Math.min(1, t * 2, 8 - t)
  },
})

export default Film.entry(
  Film.make({
    video: { width, height, fps: 30 },
    defaultFont,
    timeline: () =>
      Film.shot(
        Night,
        Effect.gen(function* () {
          const score = yield* Sound.play(bells)
          yield* Film.until(score.end)
        }),
      ),
  }),
)
