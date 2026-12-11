import { Easing, Animation, Cut, Moment, type Space, Video } from "corte-video"
import { Schema } from "effect"
import { landscape, missing } from "./act1.ts"
import { beatNow, cream, filmTime, full, ink, magenta, PampaView, pulse, Vignette } from "./look.ts"
import { Said, Walk } from "./script.ts"
import { Skin, type Eyes } from "./skin.ts"
import { air, cow, dusk, type Entry, heading, type Mesh, type Vec3 } from "./world.ts"
import { CrimsonItalic, Inter, Mono, Monoton } from "./fonts.ts"

// Act three: the comedown. Dusk, the same spot, the same cow. A fox comes to ask. And then the
// fox finds something in the grass. Each keys to where its lines are said and its sounds heard.

const perspective = (fov: number) => ({ kind: "perspective", fov }) as const
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]

const spotHeading = heading([0, 0, 0], [-3, 0, 1.2])
const enter: Vec3 = [4.6, 0, 3.4]
const stop: Vec3 = [1.35, 0, 1.25]
/** The fox is modelled facing -z, as Spot is. */
const foxFacing = (from: Vec3, to: Vec3) => heading(from, to)

/** The fox, `now`: walking in for as long as `walk` says, then stopping to look at her. */
const foxAt = (now: Video.Now, walk: typeof Walk.Type): Space.Thing<Mesh> => {
  const stopped = Video.since(now, walk.end)
  const walking = Video.since(now, walk.start) >= 0 && stopped < 0
  const position = lerp3(
    enter,
    stop,
    Moment.progress(now.at, { from: walk.start, to: walk.end, easing: Easing.easeOut }),
  )
  const look =
    stopped < 0
      ? foxFacing(enter, stop)
      : lerp(
          foxFacing(enter, stop),
          foxFacing(stop, [0, 0, 0]),
          Animation.progress(stopped, { from: 0, to: 14, easing: Easing.easeInOut }),
        )
  return {
    mesh: "fox",
    position,
    rotation: [0, look, 0],
    color: "#FFFFFF",
    animation: walking
      ? { clip: "Walk", time: now.frame / now.fps }
      : { clip: "Survey", time: Math.max(0, stopped) / now.fps },
  }
}

const blink = (frame: number, at: ReadonlyArray<number>): boolean =>
  at.some((start) => frame >= start && frame < start + 5)

/**
 * Dusk: a fox walks in, `fox`, and asks; Spot answers, `mu`; she has returned, `returned`; and her eyes
 * give her away where the narrator says "Mostly", `mostly`.
 */
export const Bajon = Video.view({
  name: "Bajon",
  props: Schema.Struct({ fox: Walk, mu: Said, returned: Said, mostly: Said }),
  reads: { time: Video.Time },
  view: (h) => {
    const props = h.props
    const now = h.reads.time
    const { frame } = now
    const walked = Video.since(now, props.fox.start)
    const mostly = Video.since(now, props.mostly.start)
    const eyes: Eyes =
      mostly >= 0 && mostly < 20
        ? "checker"
        : blink(frame, [180, 318, 420]) || (mostly >= 20 && mostly < 25)
          ? "closed"
          : "plain"
    const fox = foxAt(now, props.fox)
    const answered = Video.since(now, props.mu.start) + 2
    const back = Video.since(now, props.returned.start) + 10
    let camera: Space.Camera
    if (walked < 5) {
      const t = Math.min(1, frame / 125)
      camera = {
        position: lerp3([-7, 1.4, 6.5], [-6.2, 1.35, 5.6], t),
        target: [0.5, 0.9, -0.3],
        projection: perspective(38),
      }
    } else if (walked < 115) {
      const t = (walked - 5) / 110
      camera = {
        position: lerp3([-2.6, 1.0, 6.4], [-2.2, 0.95, 5.8], t),
        target: lerp3([1.8, 0.6, 1.6], [0.8, 0.6, 0.8], t),
        projection: perspective(36),
      }
    } else if (answered < 0) {
      camera = {
        position: [-1.6, 0.55, 3.4],
        target: [0.6, 0.62, 0.7],
        projection: perspective(34),
        focus: { blur: 0.015 },
      }
    } else if (back < 0) {
      camera = { position: [-1.9, 1.15, 1.6], target: [-0.2, 1.05, 0.25], projection: perspective(30) }
    } else if (mostly < -4) {
      const t = back / (back - mostly - 4)
      camera = {
        position: lerp3([-3.6, 1.2, 3.4], [-2.9, 1.15, 2.7], t),
        target: [0.2, 0.8, 0.3],
        projection: perspective(32),
      }
    } else {
      camera = { position: [-1.9, 1.4, 0.78], target: [-0.62, 1.36, 0.27], projection: perspective(16) }
    }
    const world = air(
      dusk,
      camera,
      landscape(
        [
          cow({
            position: [0, 0, 0],
            heading: spotHeading,
            texture: "skin",
            graze: back > 0 && mostly < -4 ? 4 + 2 * Math.sin(frame / 10) : 0,
          }),
          fox,
        ],
        {
          spin: frame * 1.2,
          clear: [
            [stop[0], stop[2], 1.6],
            [3, 2.3, 1.2],
          ],
        },
      ),
      {
        rays: { strength: 0.5 },
        lights: [{ kind: "point", position: [-3, 2.2, 3.5], color: "#FFB88A", intensity: 1.6, range: 9 }],
      },
    )
    return h.group(
      PampaView(h, world, [Skin(h, { frame, eyes })]),
      Vignette(h, 0.5),
      h.rect
        .style({ fill: "#FFFFFF", opacity: 1 - Animation.progress(frame, { from: 0, to: 40, easing: Easing.easeOut }) })
        .geometry(full),
    )
  },
})

// ---------------------------------------------------------------------------------------------
// And then the fox.

const cubeNearFox: Vec3 = [2.05, 0.2, 2.1]

/** The fox finds the cube, looks at it, is told not to, and lunges for it, from `lunge` until its `bite`. */
const FinOutro = (h: Video.H, now: Video.Now, lunge: Moment.Moment, bite: Moment.Moment) => {
  const { frame } = now
  const lunged = Video.since(now, lunge)
  const look = Animation.progress(frame, { from: 8, to: 28, easing: Easing.easeInOut })
  const pounce = Moment.progress(now.at, { from: lunge, to: bite, easing: Easing.easeIn })
  const position = lerp3(stop, [cubeNearFox[0] - 0.25, 0, cubeNearFox[2] - 0.25], pounce)
  const fox: Space.Thing<Mesh> = {
    mesh: "fox",
    position,
    rotation: [0, lerp(foxFacing(stop, [0, 0, 0]), foxFacing(stop, cubeNearFox), look), 0],
    color: "#FFFFFF",
    animation: lunged < 0 ? { clip: "Survey", time: (frame + 260) / now.fps } : { clip: "Run", time: lunged / now.fps },
  }
  const camera: Space.Camera = {
    position: lerp3([3.3, 0.6, 0.45], [3.05, 0.5, 0.7], frame / 100),
    target: lerp3([1.55, 0.45, 1.5], [1.75, 0.3, 1.75], look),
    projection: perspective(36),
    focus: { blur: 0.018 },
  }
  const things: Array<Entry> = [cow({ position: [0, 0, 0], heading: spotHeading, texture: "skin" }), fox]
  // The cube is in its mouth a moment before the bite is heard.
  if (Video.since(now, bite) < -3) things.push(missing(frame, cubeNearFox))
  const world = air(
    dusk,
    camera,
    landscape(things, {
      spin: frame * 1.2,
      clear: [
        [stop[0], stop[2], 1.6],
        [3, 1, 1.6],
      ],
    }),
    {
      bloom: { strength: 0.6, threshold: 0.89, radius: 24 },
      lights: [{ kind: "point", position: [3.4, 1.6, 0.2], color: "#FFB88A", intensity: 1.6, range: 8 }],
    },
  )
  return h.group(PampaView(h, world, [Skin(h, { frame })]), Vignette(h, 0.5))
}

/** The title, on the beat that comes back, `age` frames since it did. */
const TitleCard = (h: Video.H, now: Video.Now, cut: Cut.Shape, age: number) => {
  const beat = beatNow(cut, now)
  const kick = pulse(cut, now, 6)
  const pop = Animation.spring({ frame: age, fps: now.fps, damping: 8 })
  const glow = `hsl(${filmTime(now) * 180} 100% 60%)`
  const letters = "TURBINA".split("")
  return h.group.style({ fill: ink }).children(
    h.group
      .geometry({ align: "center" })
      .column({ align: "center", gap: 0, padding: { top: 32 } })
      .children(
        // The name pops in on a spring and kicks on the beat, over its own glow.
        h.group
          .style({ transform: { scale: Math.max(0.001, pop * (1 + 0.04 * kick)) } })
          .children(
            h.group
              .style({ blur: 18, opacity: 0.85 })
              .children(h.label.style({ fontSize: 250, fill: glow, font: Monoton }).children("TURBINA")),
            h.label
              .style({ fontSize: 250, fill: cream, font: Monoton })
              .children(
                ...letters.map((letter, index) =>
                  h.span.style({ fill: beat.index % letters.length === index ? magenta : cream }).children(letter),
                ),
              ),
          ),
        h.group
          .column({ align: "center", gap: 20 })
          .style({ opacity: Animation.progress(age, { from: 14, to: 32, easing: Easing.easeOut }) })
          .children(
            h.label.style({ fontSize: 40, fill: "#E9DCC8", font: CrimsonItalic }).children("a nature documentary"),
            h.label
              .style({ fontSize: 30, fill: "#B8AAC8", font: Mono, letterSpacing: 4 })
              .children("every frame drawn in TypeScript with corte"),
          ),
      ),
    h.group
      .overlap({ padding: { bottom: 44 }, align: { x: "center", y: "end" } })
      .style({ opacity: 0.75 * Animation.progress(age, { from: 30, to: 48, easing: Easing.easeOut }) })
      .children(
        h.label
          .style({ fontSize: 19, fill: "#8C809C", font: Inter, lineHeight: 1.45, textAlign: "center" })
          .children(
            "Spot by Keenan Crane, public domain · Fox by PixelMannen (CC0), rigged and animated by tomkranis, glTF by AsoboStudio and scurest (CC BY 4.0)\nThe voices are machine-generated · Fonts under the SIL Open Font License",
          ),
      ),
  )
}

/** And then the fox: it lunges, `lunge`, and bites, `bite`; black; and the title, `title`, on the beat. */
export const Fin = Video.view({
  name: "Fin",
  props: Schema.Struct({ lunge: Moment.Moment, bite: Moment.Moment, title: Moment.Moment }),
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const { lunge, bite, title } = h.props
    const now = h.reads.time
    const titled = Video.since(now, title)
    if (titled >= 0) return TitleCard(h, now, h.reads.cut, titled)
    if (Video.since(now, bite) >= 0) return h.rect.style({ fill: "#000000" }).geometry(full)
    return FinOutro(h, now, lunge, bite)
  },
})
