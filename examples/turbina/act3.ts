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
const foxAt = (now: Video.Now, walk: Moment.Range): Space.Thing<Mesh> => {
  const position = lerp3(enter, stop, Animation.progress(now, walk, { easing: Easing.easeOut }))
  // Stopped, it turns to her.
  const turned = Animation.progress(now, { start: walk.end, length: "0.5 seconds" }, { easing: Easing.easeInOut })
  return {
    mesh: "fox",
    position,
    rotation: [0, lerp(foxFacing(enter, stop), foxFacing(stop, [0, 0, 0]), turned), 0],
    color: "#FFFFFF",
    animation: Video.within(now, walk)
      ? { clip: "Walk", time: now.age }
      : { clip: "Survey", time: Math.max(0, Video.since(now, walk.end)) },
  }
}

/**
 * Whether she's blinking: a blink starts at each of `at`, a mark of the film or a time into the
 * shot, and is her eyes closed for 0.15 seconds.
 */
const blink = (now: Video.Now, at: ReadonlyArray<Video.Edge>): boolean =>
  at.some((start) => Video.within(now, { start, length: "0.15 seconds" }))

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
    // Her eyes are the missing texture for most of a second as he says "Mostly", and then she
    // blinks it away.
    const glitch = "0.7 seconds"
    const eyes: Eyes = Video.within(now, { start: props.mostly.start, length: glitch })
      ? "checker"
      : blink(now, ["6 seconds", "10.6 seconds", "14 seconds", Moment.add(props.mostly.start, glitch)])
        ? "closed"
        : "plain"
    const fox = foxAt(now, props.fox)
    // The cuts: to the fox a moment after its first step, closer once it has stopped, and to each
    // line a little before it's said.
    const cuts = {
      fox: Moment.add(props.fox.start, "0.15 seconds"),
      stopped: Moment.add(props.fox.end, "0.35 seconds"),
      answer: Moment.subtract(props.mu.start, "0.05 seconds"),
      back: Moment.subtract(props.returned.start, "0.35 seconds"),
      eye: Moment.subtract(props.mostly.start, "0.15 seconds"),
    }
    let camera: Space.Camera
    if (Video.within(now, { end: cuts.fox })) {
      // Dusk, from far off, drifting in until the fox comes.
      camera = {
        position: lerp3([-7, 1.4, 6.5], [-6.2, 1.35, 5.6], Animation.progress(now, { end: cuts.fox })),
        target: [0.5, 0.9, -0.3],
        projection: perspective(38),
      }
    } else if (Video.within(now, { end: cuts.stopped })) {
      // With the fox, from as it comes in until it has stopped.
      const t = Animation.progress(now, { start: cuts.fox, end: cuts.stopped })
      camera = {
        position: lerp3([-2.6, 1.0, 6.4], [-2.2, 0.95, 5.8], t),
        target: lerp3([1.8, 0.6, 1.6], [0.8, 0.6, 0.8], t),
        projection: perspective(36),
      }
    } else if (Video.within(now, { end: cuts.answer })) {
      camera = {
        position: [-1.6, 0.55, 3.4],
        target: [0.6, 0.62, 0.7],
        projection: perspective(34),
        focus: { blur: 0.015 },
      }
    } else if (Video.within(now, { end: cuts.back })) {
      camera = { position: [-1.9, 1.15, 1.6], target: [-0.2, 1.05, 0.25], projection: perspective(30) }
    } else if (Video.within(now, { end: cuts.eye })) {
      // The two of them, drifting in until the cut to her eye.
      const t = Animation.progress(now, { start: cuts.back, end: cuts.eye })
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
            // She grazes while the two of them are in the frame.
            graze: Video.within(now, { start: cuts.back, end: cuts.eye }) ? 4 + 2 * Math.sin(now.age * 3) : 0,
          }),
          fox,
        ],
        {
          spin: now.age * 36,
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
      PampaView(h, world, { skin: Skin(h, { seconds: now.age, eyes }) }),
      Vignette(h, 0.5),
      // Out of the white the trip ended on.
      h.rect
        .style({
          fill: "#FFFFFF",
          opacity: 1 - Animation.progress(now, { length: "1.3 seconds" }, { easing: Easing.easeOut }),
        })
        .geometry(full),
    )
  },
})

// ---------------------------------------------------------------------------------------------
// And then the fox.

const cubeNearFox: Vec3 = [2.05, 0.2, 2.1]

/** The fox finds the cube, looks at it, is told not to, and lunges for it, from `lunge` until its `bite`. */
const FinOutro = (h: Video.H, now: Video.Now, lunge: Moment.Moment, bite: Moment.Moment) => {
  const lunged = Video.since(now, lunge)
  const look = Animation.progress(now, { start: "0.25 seconds", length: "0.7 seconds" }, { easing: Easing.easeInOut })
  const pounce = Animation.progress(now, { start: lunge, end: bite }, { easing: Easing.easeIn })
  const position = lerp3(stop, [cubeNearFox[0] - 0.25, 0, cubeNearFox[2] - 0.25], pounce)
  const fox: Space.Thing<Mesh> = {
    mesh: "fox",
    position,
    rotation: [0, lerp(foxFacing(stop, [0, 0, 0]), foxFacing(stop, cubeNearFox), look), 0],
    color: "#FFFFFF",
    // It has been looking round since it stopped: most of nine seconds of it by now.
    animation: lunged < 0 ? { clip: "Survey", time: now.age + 8.7 } : { clip: "Run", time: lunged },
  }
  const camera: Space.Camera = {
    position: lerp3([3.3, 0.6, 0.45], [3.05, 0.5, 0.7], now.age * 0.3),
    target: lerp3([1.55, 0.45, 1.5], [1.75, 0.3, 1.75], look),
    projection: perspective(36),
    focus: { blur: 0.018 },
  }
  const things: Array<Entry> = [cow({ position: [0, 0, 0], heading: spotHeading, texture: "skin" }), fox]
  // The cube is in its mouth a moment before the bite is heard.
  if (!Video.within(now, { end: bite, length: "0.1 seconds" })) things.push(missing(now.age, cubeNearFox))
  const world = air(
    dusk,
    camera,
    landscape(things, {
      spin: now.age * 36,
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
  return h.group(PampaView(h, world, { skin: Skin(h, { seconds: now.age }) }), Vignette(h, 0.5))
}

/** How the name comes in: well past its size, and back, ringing. */
const pop = Easing.spring({ overshoot: 0.36 })

/** The title, on the beat that comes back: `now` counts from where it did. */
const TitleCard = (h: Video.H, now: Video.Now, cut: Cut.Shape) => {
  const beat = beatNow(cut, now)
  const kick = pulse(cut, now)
  const name = Animation.progress(now, { length: "1.25 seconds" }, { easing: pop })
  const glow = `hsl(${filmTime(now) * 180} 100% 60%)`
  const letters = "TURBINA".split("")
  return h.group.style({ fill: ink }).children(
    h.group
      .geometry({ align: "center" })
      .column({ align: "center", gap: 0, padding: { top: 32 } })
      .children(
        // The name pops in and kicks on the beat, over its own glow.
        h.group
          .style({ transform: { scale: Math.max(0.001, name * (1 + 0.04 * kick)) } })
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
          .style({
            opacity: Animation.progress(
              now,
              { start: "0.5 seconds", length: "0.6 seconds" },
              { easing: Easing.easeOut },
            ),
          })
          .children(
            h.label.style({ fontSize: 40, fill: "#E9DCC8", font: CrimsonItalic }).children("a nature documentary"),
            h.label
              .style({ fontSize: 30, fill: "#B8AAC8", font: Mono, letterSpacing: 4 })
              .children("every frame drawn in TypeScript with corte"),
          ),
      ),
    h.group
      .overlap({ padding: { bottom: 44 }, align: { x: "center", y: "end" } })
      .style({
        opacity:
          0.75 * Animation.progress(now, { start: "1 second", length: "0.6 seconds" }, { easing: Easing.easeOut }),
      })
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
  reads: { cut: Cut.Cut },
  view: (h) => {
    const { lunge, bite, title } = h.props
    const { cut } = h.reads
    return h.group.overlap({ fit: "expand" }).children(
      Video.during(h, { end: bite }, (now) => FinOutro(h, now, lunge, bite)),
      Video.during(h, { start: bite, end: title }, () => h.rect.style({ fill: "#000000" }).geometry(full)),
      Video.during(h, { start: title }, (now) => TitleCard(h, now, cut)),
    )
  },
})
