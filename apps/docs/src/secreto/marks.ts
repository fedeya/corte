// Clac's two marks on every page, the top bar's logo and the footer's seal, as the secret path
// plays them: knocked three times, the logo opens its eyes and the seal signs the page's title.
// Each knock wobbles the mark, wider each time, and the first one blinks it; the eyes, once open,
// follow the reader and now and then glance at the next thing to poke.

import { Command, Component, Mount, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Console, Effect, Layer, Schema, Stream } from "effect"
import { effects, left, lines, poked, Secreto, type Secret } from "./Secret.ts"
import { Sfx, Sound } from "./sound.ts"
import { Sitting } from "./tiny.ts"
import styles from "./marks.module.css"

/** How long between knocks still counts as one knocking. */
const between = "2500 millis"

const Mark = Schema.Literals(["logo", "seal"])
type Mark = typeof Mark.Type

/**
 * Where Clac's eyes are in each mark, as fractions of its picture: each white's middle and radii,
 * and its pupil's radii. Measured on clac-icon.png (192²) and clac-seal.svg (676×689).
 */
const eyes: Record<Mark, ReadonlyArray<{ x: number; y: number; rx: number; ry: number; px: number; py: number }>> = {
  logo: [
    { x: 0.36, y: 0.612, rx: 0.084, ry: 0.086, px: 0.05, py: 0.052 },
    { x: 0.635, y: 0.612, rx: 0.083, ry: 0.086, px: 0.05, py: 0.052 },
  ],
  seal: [
    { x: 0.439, y: 0.528, rx: 0.04, ry: 0.044, px: 0.019, py: 0.026 },
    { x: 0.552, y: 0.521, rx: 0.033, ry: 0.044, px: 0.016, py: 0.024 },
  ],
}

/** Where the eyes glance now and then: at Clac on the home's stage, or down at the seal. */
const Glance = Schema.NullOr(Schema.Literals(["stage", "seal"]))

/** What the eyes glance at: the next poke still to find, past the logo. */
const glanceOf = (secret: Secret): typeof Glance.Type => {
  const next = left(secret).find((poke) => poke !== "logo")
  return next === undefined ? null : next === "seal" ? "seal" : "stage"
}

/**
 * Moves the pupils toward the pointer, every frame while the mark is on the page: toward the middle
 * of the screen, wandering, when the pointer has been still a while (a phone has none), and for a
 * second and a half in every eight toward `glance`.
 */
const FollowPointer = Mount.makeStream(
  "SecretoFollowPointer",
  { args: { mark: Mark, glance: Glance } },
  (svg: SVGSVGElement, args, changes) =>
    Stream.callback<never>(() =>
      Effect.gen(function* () {
        let glance = args.glance
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => (glance = next.glance))).pipe(Effect.forkScoped)
        let pointer = { x: window.innerWidth / 2, y: window.innerHeight * 0.4, at: -Infinity }
        const look = (event: PointerEvent) => {
          pointer = { x: event.clientX, y: event.clientY, at: performance.now() }
        }
        const pupils = [...svg.querySelectorAll<SVGEllipseElement>(`.${styles.pupil}`)]
        let frame = 0
        const turn = (time: number) => {
          const rect = svg.getBoundingClientRect()
          const t = time / 1000
          const glancing = glance !== null && time % 8000 > 6500
          const target = glancing
            ? glance === "stage"
              ? { x: window.innerWidth * 0.7, y: window.innerHeight * 0.45 }
              : { x: window.innerWidth * 0.2, y: window.innerHeight * 4 }
            : time - pointer.at > 4000
              ? {
                  x: window.innerWidth / 2 + Math.sin(t * 0.4) * 120,
                  y: window.innerHeight * 0.45 + Math.sin(t * 0.27) * 80,
                }
              : pointer
          eyes[args.mark].forEach((eye, index) => {
            const dx = target.x - (rect.left + eye.x * rect.width)
            const dy = target.y - (rect.top + eye.y * rect.height)
            const distance = Math.hypot(dx, dy) || 1
            const pull = Math.min(1, distance / 160)
            pupils[index]?.setAttribute("cx", (eye.x + (dx / distance) * (eye.rx - eye.px) * 0.85 * pull).toFixed(4))
            pupils[index]?.setAttribute("cy", (eye.y + (dy / distance) * (eye.ry - eye.py) * 0.85 * pull).toFixed(4))
          })
          frame = requestAnimationFrame(turn)
        }
        window.addEventListener("pointermove", look, { passive: true })
        window.addEventListener("pointerdown", look, { passive: true })
        frame = requestAnimationFrame(turn)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            cancelAnimationFrame(frame)
            window.removeEventListener("pointermove", look)
            window.removeEventListener("pointerdown", look)
          }),
        )
      }),
    ),
)

/** Clac's eyes, drawn over the mark's own: wide open as they're found, a slow blink open on a page that loads with them. */
const Eyes = <M>(h: Html.H<M>, mark: Mark, opening: boolean, glance: typeof Glance.Type) =>
  h.svg
    .class(`${styles.eyes} ${opening ? styles.opening : ""}`)
    .attrs({ viewBox: "0 0 1 1", preserveAspectRatio: "none", "aria-hidden": "true" })
    .onMount(FollowPointer({ mark, glance }).pipe(Mount.map((never) => never)))
    .children(
      ...eyes[mark].flatMap((eye) => [
        h.ellipse
          .class(styles.white)
          .attrs({ cx: String(eye.x), cy: String(eye.y), rx: String(eye.rx), ry: String(eye.ry) }),
        h.ellipse
          .class(styles.pupil)
          .attrs({ cx: String(eye.x), cy: String(eye.y), rx: String(eye.px), ry: String(eye.py) }),
      ]),
    )

/** The mark's eyes shut a moment, lids drawn down over them, a beat after the first knock. */
const Lid = <M>(h: Html.H<M>, mark: Mark) =>
  h.span.class(`${styles.lid} ${styles[mark]}`).attr("aria-hidden", "true").children()

const wobbles = [styles.wobble1, styles.wobble2, styles.wobble3] as const

/**
 * The wobble of the `knock`th knock since the page opened, the `count`th of its knocking: a little
 * wider each time. Every other knock plays its twin, so a knock like the one before plays again.
 */
const wobbleOf = (knock: number, count: number) =>
  knock === 0 ? "" : `${wobbles[Math.min(3, count) - 1] ?? ""} ${knock % 2 === 0 ? styles.again : ""}`

// ——— the top bar's logo ———

export const ClacLogoMessage = UiSchema.TaggedEnum({ KnockedLogo: {}, RestedLogo: {}, OpenedEyes: {}, SettledEyes: {} })

/** Plays a sound of the path, from the logo. */
export class PlayLogoSound extends Command.Service<PlayLogoSound>()("secreto/PlayLogoSound", {
  args: { sound: Sound, times: Schema.Int },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sfx = yield* Sfx
      return ({ sound, times }) => sfx.play(sound, times)
    }),
  )
}

/** Clac's lines in the console as a poke is done: his own in bold, the nudge after it in grey. */
export const Say = Command.make(
  "SecretoSay",
  { args: { lines: Schema.Array(Schema.Struct({ text: Schema.String, style: Schema.String })) } },
  ({ lines }) =>
    Effect.forEach(lines, (line) => Console.log(`%c${line.text}`, line.style)).pipe(Effect.as(Component.noop)),
)

/** A beat before the eyes open, after the third knock. */
export const OpenEyes = Command.make("SecretoOpenEyes", {}, () =>
  Effect.as(Effect.sleep("250 millis"), ClacLogoMessage.OpenedEyes()),
)

/**
 * The top bar's mark: the site's way home, which Clac's head is. Knocked, it wobbles and squeaks;
 * three knocks and his eyes open, every time. On the home it has nowhere to go, so it only knocks;
 * elsewhere the first knock still goes home, and the next ones stay.
 */
export const ClacLogoNoDeps = Html.component({
  name: "ClacLogo",
  props: Schema.Struct({ href: Schema.String, home: Schema.Boolean }),
  model: Schema.Struct({ knocks: Schema.Int, knocked: Schema.Int, opening: Schema.Boolean }),
  message: ClacLogoMessage,
  reads: { secreto: Secreto },
}).make({
  init: () => ({ knocks: 0, knocked: 0, opening: false }),
  update: {
    KnockedLogo: ($) => {
      const knocks = $.model.knocks + 1
      const step = $.evolve({ knocks: knocks >= 3 ? 0 : knocks, knocked: $.model.knocked + 1 }).run(
        PlayLogoSound.make({ sound: "squeak", times: Math.min(3, knocks) }),
      )
      return knocks >= 3 ? step.run(OpenEyes.make()) : step
    },
    RestedLogo: ($) => $.evolve({ knocks: 0 }),
    OpenedEyes: ($) =>
      $.evolve({ opening: true })
        .run(PlayLogoSound.make({ sound: "whistleUp", times: 1 }))
        .run(Secreto.set(poked($.reads.secreto, "logo")))
        .run(Say.make({ lines: lines(poked($.reads.secreto, "logo"), "logo") })),
    SettledEyes: ($) => $.evolve({ opening: false }),
  },
  subscriptions: ({ model }) => [
    // Each knock starts the wait again.
    model.knocks > 0 &&
      Subscription.make("rest", model.knocked, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(between), ClacLogoMessage.RestedLogo())),
      ),
    model.opening &&
      Subscription.make("settle", model.knocked, () =>
        Stream.fromEffect(Effect.as(Effect.sleep("600 millis"), ClacLogoMessage.SettledEyes())),
      ),
  ],
  view: (h, { knocks, knocked, opening }) => {
    const secret = h.reads.secreto
    const open = effects(secret).eyes
    return h.a
      .class(styles.logo)
      .attr("href", h.props.href)
      .on("click", ClacLogoMessage.KnockedLogo(), { preventDefault: h.props.home || knocks > 0 })
      .children(
        h.span.class(`${styles.mark} ${wobbleOf(knocked, knocks === 0 ? 3 : knocks)}`).children(
          h.img.class(styles.face).attrs({ src: "/brand/clac-icon.png", alt: "", width: "40", height: "40" }),
          // The other face, for after the cartoon's cut (pages/Home.ts).
          h.img
            .class(`${styles.face} ${styles.dark}`)
            .attrs({ src: "/brand/clac-icon-dark.png", alt: "", width: "40", height: "40" }),
          open ? Eyes(h, "logo", opening, glanceOf(secret)) : null,
          knocks === 1 && !secret.found.includes("logo") ? Lid(h, "logo") : null,
        ),
        "corte",
      )
  },
})

export const ClacLogo = ClacLogoNoDeps.pipe(Component.provide(PlayLogoSound.layer.pipe(Layer.provide(Sfx.layer))))

// ——— the footer's seal ———

export const ClacSealMessage = UiSchema.TaggedEnum({ KnockedSeal: {}, RestedSeal: {}, CutToTitle: {}, SplicedIn: {} })

/** Plays a sound of the path, from the seal. */
export class PlaySealSound extends Command.Service<PlaySealSound>()("secreto/PlaySealSound", {
  args: { sound: Sound, times: Schema.Int, after: Schema.Int },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sfx = yield* Sfx
      return ({ sound, times, after }) => Effect.andThen(Effect.sleep(after), sfx.play(sound, times))
    }),
  )
}

/** A beat after the third knock, the page cuts to its title. */
export const CutAway = Command.make("SecretoCutAway", {}, () =>
  Effect.as(Effect.sleep("450 millis"), ClacSealMessage.CutToTitle()),
)

/** The splice's white, at its whitest: the page jumps to its top under it. */
export const ToTop = Command.make("SecretoToTop", {}, () =>
  Effect.sleep("140 millis").pipe(
    Effect.andThen(Effect.sync(() => window.scrollTo({ top: 0, behavior: "instant" }))),
    Effect.as(Component.noop),
  ),
)

/**
 * The footer's seal, Corte Pictures': knocked, it wobbles and knocks back, and the third knock
 * spins it, splices the page to its top and signs its title, every time. The word beside it still
 * goes home. While Clac on the stage has been found and the seal hasn't, the tiny Clac sits on it.
 */
export const ClacSealNoDeps = Html.component({
  name: "ClacSeal",
  props: Schema.Struct({ href: Schema.String }),
  model: Schema.Struct({ knocks: Schema.Int, knocked: Schema.Int, splicing: Schema.Boolean }),
  message: ClacSealMessage,
  reads: { secreto: Secreto },
}).make({
  init: () => ({ knocks: 0, knocked: 0, splicing: false }),
  update: {
    KnockedSeal: ($) => {
      const knocks = $.model.knocks + 1
      const step = $.evolve({ knocks: knocks >= 3 ? 0 : knocks, knocked: $.model.knocked + 1 }).run(
        PlaySealSound.make({ sound: "knock", times: Math.min(3, knocks), after: 0 }),
      )
      return knocks >= 3 ? step.run(CutAway.make()) : step
    },
    RestedSeal: ($) => $.evolve({ knocks: 0 }),
    CutToTitle: ($) =>
      $.evolve({ splicing: true })
        .run(ToTop.make())
        .run(Secreto.set(poked($.reads.secreto, "seal")))
        .run(PlaySealSound.make({ sound: "scratch", times: 1, after: 400 }))
        .run(Say.make({ lines: lines(poked($.reads.secreto, "seal"), "seal") })),
    SplicedIn: ($) => $.evolve({ splicing: false }),
  },
  subscriptions: ({ model }) => [
    model.knocks > 0 &&
      Subscription.make("rest", model.knocked, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(between), ClacSealMessage.RestedSeal())),
      ),
    model.splicing &&
      Subscription.make("splice", model.knocked, () =>
        Stream.fromEffect(Effect.as(Effect.sleep("420 millis"), ClacSealMessage.SplicedIn())),
      ),
  ],
  view: (h, { knocks, knocked, splicing }) => {
    const secret = h.reads.secreto
    const on = effects(secret)
    return h.a.attr("href", h.props.href).children(
      h.span
        .class(`${styles.mark} ${styles.seal} ${wobbleOf(knocked, knocks === 0 ? 3 : knocks)}`)
        .on("click", ClacSealMessage.KnockedSeal(), { preventDefault: "always" })
        .children(
          h.img.attrs({ src: "/brand/clac-seal.svg", alt: "Corte Pictures, est. 2026", width: "64", height: "64" }),
          on.eyes ? Eyes(h, "seal", false, glanceOf(secret)) : null,
          knocks === 1 && !secret.found.includes("seal") ? Lid(h, "seal") : null,
          on.tiny && secret.found.includes("hero") && !secret.found.includes("seal") && !secret.spliced
            ? h.span.class(styles.astride).children(Sitting(h))
            : null,
        ),
      "corte",
      splicing ? h.span.class(styles.splice).attr("aria-hidden", "true").children() : null,
    )
  },
})

export const ClacSeal = ClacSealNoDeps.pipe(Component.provide(PlaySealSound.layer.pipe(Layer.provide(Sfx.layer))))
