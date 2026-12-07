// The moth on the home's cartoon: it wanders over the picture the whole film, and flies into the
// projector's beam where Clac's face goes dark and a timecode burns into the print. Caught, it jams
// the film in the gate and the lamp burns through it where it was; the film runs on with the hole
// left in it. A door: it opens every time.

import { Command, Component, Mount, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Effect, Layer, Queue, Schema, Stream } from "effect"
import { upright } from "../rollo/cinema.ts"
import { SiteRoute } from "../routes.ts"
import { burnSeconds, heldAt, heldSeconds, holeOf, paintBurn, paintScar } from "./burn.ts"
import { routeOf } from "./cut/door.ts"
import { Say } from "./marks.ts"
import { burned, effects, Hole, lines, Secreto } from "./Secret.ts"
import { Sfx, Sound } from "./sound.ts"
import styles from "./Moth.module.css"

/** Where the projector's beam is, as fractions of the picture: wide, and staged tall on a phone held upright. */
const Beam = Schema.Struct({
  wide: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
  tall: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
})
type Beam = typeof Beam.Type

/**
 * The home's short, as the moth reads it, at its 12 stills a second. A new short fills in this table
 * and nothing else.
 */
export const reel = {
  /** The stretches (first and last still) where Clac's face goes dark: they carry the burned-in timecode. */
  darks: [
    // Clac's other face, a flash.
    [156, 158],
    // "I like that in a boss.": the black card, where a moth in the beam shows best.
    [463, 503],
    // The mask slips.
    [601, 607],
    // "Sometimes a little too well."
    [648, 671],
    // The end: the full dark face, and the lunge.
    [1044, 1067],
  ],
  /** How many stills a dark stretch must last for the moth to fly to the beam; shorter ones show only the timecode. */
  mothFrames: 8,
  beam: { wide: { x: 0.7, y: 0.2 }, tall: { x: 0.74, y: 0.27 } },
  /** The beam where it moves, by the dark stretch's first still: on the black card, clear of its words. */
  beams: new Map<number, Beam>([[463, { wide: { x: 0.62, y: 0.24 }, tall: { x: 0.66, y: 0.26 } }]]),
  /** Where it rests, out of the beam, while the reader asks for less motion: a corner clear of the cards' words. */
  perch: { wide: { x: 0.2, y: 0.22 }, tall: { x: 0.22, y: 0.2 } },
  timecode: "05:02",
} as const

/** The dark stretch still `still` is in, by its first still; `null` outside them. */
export const darkAt = (still: number) => reel.darks.find(([from, to]) => still >= from && still <= to)?.[0] ?? null

/** Where the moth flies in the dark stretch starting at `from`: the beam, when it lasts long enough. */
const beamOf = (from: number | null): Beam | null => {
  const dark = reel.darks.find(([start]) => start === from)
  if (dark === undefined || dark[1] - dark[0] + 1 < reel.mothFrames) return null
  return reel.beams.get(dark[0]) ?? reel.beam
}

/**
 * Moves the moth every frame while it's out: wandering the whole picture, slow enough to catch, with
 * a little flutter (the wings do the fast part); into the beam while there's one, and drifting back
 * out after. While the reader asks for less motion it rests, still, where it would fly to: in the
 * beam while there's one, at its perch otherwise.
 */
const Flutter = Mount.makeStream(
  "SecretoFlutter",
  { args: { beam: Schema.NullOr(Beam), still: Schema.Boolean } },
  (node: HTMLElement, args, changes) =>
    Stream.callback<never>(() =>
      Effect.gen(function* () {
        const tall = window.matchMedia(upright)
        let beam = args.beam
        let still = args.still
        /** The beam it last flew to, kept while it drifts back out. */
        let lamp = beam
        /** How far it has gone toward the beam: 0 wandering, 1 in it. */
        let pull = 0
        let then = 0
        let lastX = 0
        let frame = 0
        const fly = (time: number) => {
          const box = node.parentElement?.getBoundingClientRect()
          if (box !== undefined && box.width > 0 && still) {
            const wide = !(tall.matches || box.width < 600)
            const rest = beam === null ? reel.perch : beam
            const to = wide ? rest.wide : rest.tall
            node.style.transform = `translate(${(box.width * to.x).toFixed(1)}px, ${(box.height * to.y).toFixed(1)}px)`
            lamp = beam
            pull = beam === null ? 0 : 1
            then = 0
          } else if (box !== undefined && box.width > 0) {
            const t = time / 1000
            const step = Math.min(0.1, then === 0 ? 0 : (time - then) / 1000)
            then = time
            if (beam !== null) lamp = beam
            pull = Math.max(0, Math.min(1, pull + (beam !== null ? step / 0.9 : -step / 2.5)))
            const ease = pull * pull * (3 - 2 * pull)
            const reach = Math.min(box.width, box.height)
            const roam = {
              x: 0.5 + 0.32 * Math.sin(t * 0.21) + 0.08 * Math.sin(t * 0.53 + 2),
              y: 0.45 + 0.22 * Math.sin(t * 0.29 + 1) + 0.06 * Math.sin(t * 0.71),
            }
            const to = lamp === null ? roam : tall.matches || box.width < 600 ? lamp.tall : lamp.wide
            const x =
              box.width * (roam.x + (to.x - roam.x) * ease) +
              reach * (0.06 * Math.sin(t * 0.8) * ease + 0.012 * Math.sin(t * 3.1 + 1))
            const y =
              box.height * (roam.y + (to.y - roam.y) * ease) +
              reach * (0.04 * Math.sin(t * 0.6 + 2) * ease + 0.012 * Math.sin(t * 3.7))
            const turn = Math.max(-25, Math.min(25, (x - lastX) * 6))
            lastX = x
            node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${turn.toFixed(1)}deg)`
          }
          frame = requestAnimationFrame(fly)
        }
        frame = requestAnimationFrame(fly)
        yield* Effect.addFinalizer(() => Effect.sync(() => cancelAnimationFrame(frame)))
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            beam = next.beam
            still = next.still
          }),
        ).pipe(Effect.forkScoped)
      }),
    ),
)

/** The hole the moth burned, left in the film: drawn again when the screen changes size. */
const Scar = Mount.makeStream("SecretoScar", { args: { hole: Hole } }, (node: HTMLCanvasElement, args, changes) =>
  Stream.callback<never>(() =>
    Effect.gen(function* () {
      let hole = args.hole
      const paint = () => paintScar(node, node.clientWidth, node.clientHeight, hole)
      paint()
      const watch = new ResizeObserver(paint)
      watch.observe(node)
      yield* Effect.addFinalizer(() => Effect.sync(() => watch.disconnect()))
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          hole = next.hole
          paint()
        }),
      ).pipe(Effect.forkScoped)
    }),
  ),
)

/**
 * The burn, over the screen, from the point the moth was caught at (in the window): the frame on the
 * screen jams in the gate, the lamp burns through it, and the film runs on. The page holds still
 * while it burns. Gives the hole it left, once the film runs again. While the reader asks for less
 * motion, the burned frame shows still, for a moment, instead.
 */
const Burning = Mount.makeStream(
  "SecretoBurning",
  { args: { x: Schema.Finite, y: Schema.Finite, still: Schema.Boolean } },
  (node: HTMLCanvasElement, args) =>
    Stream.callback<Hole>((queue) =>
      Effect.gen(function* () {
        const box = node.getBoundingClientRect()
        const at = { x: (args.x - box.left) / box.width, y: (args.y - box.top) / box.height }
        const seed = Math.floor(Math.random() * 1e9)
        // The frame as the screen shows it: the film's canvas fills the screen, its own shape.
        const still = document.createElement("canvas")
        still.width = Math.round(box.width)
        still.height = Math.round(box.height)
        const film = node.parentElement?.parentElement?.querySelector<HTMLCanvasElement>(":scope > canvas")
        const stillContext = still.getContext("2d")
        if (stillContext !== null) {
          stillContext.fillStyle = "#141311"
          stillContext.fillRect(0, 0, still.width, still.height)
          if (film !== null && film !== undefined) stillContext.drawImage(film, 0, 0, still.width, still.height)
        }
        // Hold the page where it is while it burns.
        const hold = (event: Event) => event.preventDefault()
        window.addEventListener("wheel", hold, { passive: false })
        window.addEventListener("touchmove", hold, { passive: false })
        const overflow = document.documentElement.style.overflow
        document.documentElement.style.overflow = "hidden"
        let frame = 0
        const begun = performance.now()
        // Held, the frame shows once, where the lamp has burned through it, and stays put.
        if (args.still) paintBurn(node, box.width, box.height, still, at, seed, heldAt, 0)
        const draw = (time: number) => {
          const t = (time - begun) / 1000
          if (!args.still) {
            node.style.opacity = String(paintBurn(node, box.width, box.height, still, at, seed, t, Math.random()))
          }
          if (t < (args.still ? heldSeconds : burnSeconds)) frame = requestAnimationFrame(draw)
          else {
            Queue.offerUnsafe(queue, holeOf(at, seed))
            Queue.endUnsafe(queue)
          }
        }
        frame = requestAnimationFrame(draw)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            cancelAnimationFrame(frame)
            window.removeEventListener("wheel", hold)
            window.removeEventListener("touchmove", hold)
            document.documentElement.style.overflow = overflow
          }),
        )
      }),
    ),
)

const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })

export const MothMessage = UiSchema.TaggedEnum({
  CaughtMoth: { x: Schema.Finite, y: Schema.Finite },
  Burned: { hole: Hole },
})

/** Plays a sound of the path, from the moth. */
export class PlayMothSound extends Command.Service<PlayMothSound>()("secreto/PlayMothSound", {
  args: { sound: Sound },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sfx = yield* Sfx
      return ({ sound }) => sfx.play(sound, 1)
    }),
  )
}

const ink = "#2b2620"

/** The moth: two pairs of wings that flap, a body and feelers. */
const MothShape = <M>(h: Html.H<M>) =>
  h.svg
    .attrs({ viewBox: "-12 -11 24 22", "aria-hidden": "true" })
    .children(
      h.g
        .class(styles.wings)
        .children(
          h.path.attrs({
            d: "M0-1.5C-3-4-7-7.5-10.8-6.4C-11.6-3.4-9-0.2-5.5 0.6L0 1Z",
            fill: "#d9d1be",
            stroke: ink,
            "stroke-width": ".7",
          }),
          h.path.attrs({
            d: "M0 0.8C-2.6 1.6-6.6 3-6.8 6.2C-4.6 7.6-1.6 5.4 0 2.6Z",
            fill: "#c9bfa8",
            stroke: ink,
            "stroke-width": ".7",
          }),
          h.path.attrs({
            d: "M0-1.5C3-4 7-7.5 10.8-6.4C11.6-3.4 9-0.2 5.5 0.6L0 1Z",
            fill: "#d9d1be",
            stroke: ink,
            "stroke-width": ".7",
          }),
          h.path.attrs({
            d: "M0 0.8C2.6 1.6 6.6 3 6.8 6.2C4.6 7.6 1.6 5.4 0 2.6Z",
            fill: "#c9bfa8",
            stroke: ink,
            "stroke-width": ".7",
          }),
          h.path.attrs({
            d: "M-7-4.6C-6-3.6-4.5-3-3-2.8M7-4.6C6-3.6 4.5-3 3-2.8",
            fill: "none",
            stroke: "#7a705f",
            "stroke-width": ".5",
          }),
        ),
      h.ellipse.attrs({ cx: "0", cy: "0.6", rx: "1.5", ry: "4.6", fill: "#3a342b" }),
      h.path.attrs({
        d: "M-0.6-3.6C-1.6-6-3-7.4-4.4-8.4M0.6-3.6C1.6-6 3-7.4 4.4-8.4",
        fill: "none",
        stroke: ink,
        "stroke-width": ".55",
      }),
    )

/**
 * The moth over the home's film, on its screen. `dark` is the dark stretch the reel is in, by its
 * first still, or `null`; `film` whether the screen shows the cartoon, not the stage before it;
 * `still` whether the reader asked for less motion, when it rests and burns without moving.
 */
export const MothNoDeps = Html.component({
  name: "Moth",
  props: Schema.Struct({ dark: Schema.NullOr(Schema.Int), film: Schema.Boolean, still: Schema.Boolean }),
  model: Schema.Struct({
    /** Where in the window the moth was caught, while the film burns. */
    burning: Schema.NullOr(Point),
  }),
  message: MothMessage,
  reads: { secreto: Secreto },
}).make({
  init: () => ({ burning: null }),
  update: {
    CaughtMoth: ($, { x, y }) =>
      $.model.burning !== null ? $.model : $.evolve({ burning: { x, y } }).run(PlayMothSound.make({ sound: "burn" })),
    // The film burned: "now I cut the rest", and the cut's door opens, every time.
    Burned: ($, { hole }) => {
      const found = burned($.reads.secreto, hole)
      return $.evolve({ burning: null })
        .run(Secreto.set(found))
        .run(Say.make({ lines: lines(found, "moth") }))
        .run(Router.push(SiteRoute, routeOf(1)).pipe(Command.asNoop))
    },
  },
  view: (h, { burning }) => {
    const { dark, film, still } = h.props
    const secret = h.reads.secreto
    const hole = secret.hole
    // Each part keyed, so one coming or going doesn't make the others again.
    return h.div.class(styles.layer).children(
      film && burning === null && hole !== null && effects(secret).scar
        ? h.canvas.key("scar").class(styles.scar).attr("aria-hidden", "true").onMount(Scar({ hole }))
        : null,
      film && dark !== null
        ? h.div.key("timecode").class(styles.timecode).attr("aria-hidden", "true").children(reel.timecode)
        : null,
      film && burning === null
        ? h.div
            .key("moth")
            .class(styles.flier)
            .onMount(Flutter({ beam: beamOf(dark), still }))
            .children(
              h.div.class(styles.shadow).children(MothShape(h)),
              // The hand needn't land on the moth: anywhere near it catches it.
              h.button
                .class(styles.moth)
                .attrs({ type: "button", tabindex: "-1", "aria-hidden": "true" })
                .on("click", ({ x, y }) => MothMessage.CaughtMoth({ x, y }), { preventDefault: true })
                .children(h.span.class(styles.body).children(MothShape(h))),
            )
        : null,
      burning === null
        ? null
        : h.canvas
            .key("burn")
            .class(styles.burn)
            .attr("aria-hidden", "true")
            .onMount(Burning({ ...burning, still }).pipe(Mount.map((hole) => MothMessage.Burned({ hole })))),
    )
  },
})

export const Moth = MothNoDeps.pipe(Component.provide(PlayMothSound.layer.pipe(Layer.provide(Sfx.layer))))
