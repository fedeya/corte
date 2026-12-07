// Clac on the home's stage, as the secret path plays him: poked, he flinches, more each time; the
// third poke flashes his other face over him and dips the house lights, a tiny Clac jumps out of
// the picture, and the page follows him down, under the site, to the terminal. A door: it opens
// every time.

import { Command, Component, Router, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Effect, Layer, Schema, Stream } from "effect"
import { SiteRoute } from "../routes.ts"
import { Say } from "./marks.ts"
import { lines, poked, Secreto } from "./Secret.ts"
import { Sfx, Sound } from "./sound.ts"
import { Sitting } from "./tiny.ts"
import styles from "./HeroDoor.module.css"

/** How long between pokes still counts as one poking. */
const between = "2500 millis"

/** Where the door is in its act: closed, his face flashed, him out of the picture, the page following. */
const Act = Schema.Literals(["closed", "known", "out", "following"])

const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })

export const HeroDoorMessage = UiSchema.TaggedEnum({
  PokedClac: { x: Schema.Finite, y: Schema.Finite },
  RestedClac: {},
  JumpedOut: {},
  FollowedClac: {},
  WentUnder: {},
})

/** Plays a sound of the path, from the stage. */
export class PlayHeroSound extends Command.Service<PlayHeroSound>()("secreto/PlayHeroSound", {
  args: { sound: Sound, times: Schema.Int },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sfx = yield* Sfx
      return ({ sound, times }) => sfx.play(sound, times)
    }),
  )
}

/** His face flashes and the lights dip before he jumps. */
export const Jump = Command.make("SecretoJump", {}, () =>
  Effect.as(Effect.sleep("650 millis"), HeroDoorMessage.JumpedOut()),
)

/** The page lets him land his jump before it follows. */
export const Follow = Command.make("SecretoFollow", {}, () =>
  Effect.as(Effect.sleep("1200 millis"), HeroDoorMessage.FollowedClac()),
)

/** The lights go all the way down before the page goes under. */
export const LightsDown = Command.make("SecretoLightsDown", {}, () =>
  Effect.as(Effect.sleep("900 millis"), HeroDoorMessage.WentUnder()),
)

const flinches = [styles.flinch1, styles.flinch2, styles.flinch3] as const

/**
 * Clac on the stage: a place over him on the hero's picture that takes his pokes. `still` is the
 * picture the stage shows, so his flinch copies the face he has on.
 */
export const HeroDoorNoDeps = Html.component({
  name: "HeroDoor",
  props: Schema.Struct({ still: Schema.Literals(["stage", "known"]) }),
  model: Schema.Struct({
    /** Pokes in this poking, up to the third. */
    pokes: Schema.Int,
    /** Pokes since the page opened: every other one plays its flinch's twin, so it plays again. */
    poked: Schema.Int,
    act: Act,
    /** Where in the window he was last poked: the tiny Clac jumps out from there. */
    from: Point,
  }),
  message: HeroDoorMessage,
  reads: { secreto: Secreto },
}).make({
  init: () => ({ pokes: 0, poked: 0, act: "closed" as const, from: { x: 0, y: 0 } }),
  update: {
    PokedClac: ($, { x, y }) => {
      if ($.model.act !== "closed") return $.model
      const pokes = $.model.pokes + 1
      const step = $.evolve({ pokes: pokes >= 3 ? 0 : pokes, poked: $.model.poked + 1, from: { x, y } }).run(
        PlayHeroSound.make({ sound: "boing", times: Math.min(3, pokes) }),
      )
      return pokes >= 3
        ? step
            .evolve({ act: "known" })
            .run(PlayHeroSound.make({ sound: "sting", times: 1 }))
            .run(Jump.make())
        : step
    },
    RestedClac: ($) => $.evolve({ pokes: 0 }),
    JumpedOut: ($) => {
      const found = poked($.reads.secreto, "hero")
      return $.evolve({ act: "out" })
        .run(PlayHeroSound.make({ sound: "leap", times: 1 }))
        .run(Secreto.set(found))
        .run(Say.make({ lines: lines(found, "hero") }))
        .run(Follow.make())
    },
    FollowedClac: ($) =>
      $.evolve({ act: "following" })
        .run(PlayHeroSound.make({ sound: "lightsDown", times: 1 }))
        .run(LightsDown.make()),
    WentUnder: ($) => $.evolve({ act: "closed" }).run(Router.push(SiteRoute, SiteRoute.Under()).pipe(Command.asNoop)),
  },
  subscriptions: ({ model }) => [
    model.pokes > 0 &&
      Subscription.make("rest", model.poked, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(between), HeroDoorMessage.RestedClac())),
      ),
  ],
  view: (h, { pokes, poked: count, act, from }) => {
    const flashed = act === "known" || act === "out"
    const flinch =
      count === 0
        ? ""
        : `${flinches[Math.min(3, pokes === 0 ? 3 : pokes) - 1] ?? ""} ${count % 2 === 0 ? styles.again : ""}`
    // Each part keyed, so one coming or going doesn't make the others again and restart them.
    return h.div.class(styles.door).children(
      // His part of the picture, copied over him, shaken and squashed from his feet.
      h.div
        .key("clac")
        .class(`${styles.clac} ${flinch}`)
        .attr("aria-hidden", "true")
        .on("click", ({ x, y }) => HeroDoorMessage.PokedClac({ x, y }))
        .children(h.div.class(`${styles.copy} ${styles[h.props.still]}`).children()),
      // His other face, flashed over him, and the house lights dipping: both play out as he jumps.
      flashed ? h.div.key("face").class(`${styles.copy} ${styles.known} ${styles.face}`).children() : null,
      // The lights and the jumper are over the whole page, in the browser's top layer: the stage's
      // screen keeps what's fixed inside it.
      flashed ? h.div.key("dip").class(`${styles.dark} ${styles.dip}`).popover("manual", true).children() : null,
      // Out of the picture, from where he was poked, onto the page, and off the screen.
      act === "out" || act === "following"
        ? h.div
            .key("jumper")
            .class(styles.jumper)
            .attr("style", `left:${Math.round(from.x)}px;top:${Math.round(from.y)}px`)
            .popover("manual", true)
            .children(Sitting(h))
        : null,
      act === "following"
        ? h.div.key("down").class(`${styles.dark} ${styles.down}`).popover("manual", true).children()
        : null,
    )
  },
})

export const HeroDoor = HeroDoorNoDeps.pipe(Component.provide(PlayHeroSound.layer.pipe(Layer.provide(Sfx.layer))))
