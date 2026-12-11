import { Duration, Effect, Schema } from "effect"
import { Animation, Assets, Composition, Easing, Film, Moment, Sound, Transition, Video } from "corte-video"

// Letters that move on their own: every title here is one label, laid out and shaped once, split
// into spans that move, turn, fade and blur from where layout put them. The line, its kerning and
// the text around a moving word stay where they are.
//
//   bunx corte strip examples/letras/Letras.ts --frames 20,140,260,420,560,700 --output out/letras.png
//   bunx corte render examples/letras/Letras.ts --output out/letras.mp4

const width = 1920
const height = 1080
const fps = 30

const Inter = Assets.font("Inter", new URL("../hello-video/assets/Inter-SemiBold.otf", import.meta.url))
const Bungee = Assets.font("Bungee", new URL("../turbina/assets/fonts/Bungee-Regular.ttf", import.meta.url))
const Fell = Assets.font("Fell", new URL("../cuadro/assets/fonts/IMFellEnglish-Italic.ttf", import.meta.url))
const Crimson = Assets.font("Crimson", new URL("../turbina/assets/fonts/CrimsonText-SemiBold.ttf", import.meta.url))

const ink = "#F3EFE6"
const paper = "#14121A"
const lime = "#DCFF47"
const muted = "#8C8798"

/** `text` in letters as they read: an accented letter or an emoji stays whole. */
const letters = (text: string) => Array.from(new Intl.Segmenter().segment(text), (part) => part.segment)
/** `text` in words, punctuation kept with them, and the spaces between them as words of their own. */
const words = (text: string) => text.split(/(\s+)/).filter((part) => part !== "")
const blank = (part: string) => part.trim() === ""

/** A curve that runs past its end by `over` (0.3 is 30%) and rings back, settled by the window's end. */
const wobble = (over: number) => {
  const turn = (-5 * Math.PI) / Math.log(over)
  return Easing.sample((t) => 1 - Math.exp(-5 * t) * (Math.cos(turn * t) + (5 / turn) * Math.sin(turn * t)))
}
/** How a letter lands when it's dropped: a fifth past its place, and back. */
const bounce = wobble(0.19)

/** A small line under a shot that says what it shows, faded in from a second into it. */
const Note = (h: Video.H, text: string, now: Video.Now) =>
  h.label
    .geometry({ at: { x: "50%", y: "88%" }, anchor: { x: "center", y: "center" } })
    .style({
      fontSize: 34,
      fill: muted,
      font: Inter,
      opacity: Animation.progress(now, { start: "1 second", length: "0.7 seconds" }, { easing: Easing.easeOut }),
    })
    .children(text)

// ---------------------------------------------------------------------------
// 1. Words rise into place one after another, out of a blur.
// ---------------------------------------------------------------------------

/** The line that rises, and its words: the timeline ticks once for each. */
const rising = "Text that moves, set once."

const Rise = Video.view({
  name: "Rise",
  /** When each word starts to rise. */
  props: Schema.Struct({ rises: Schema.Array(Moment.Moment) }),
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const { rises } = h.props
    let index = 0
    return h.group.style({ fill: paper }).children(
      h.label
        .geometry({ align: "center", width: 1760 })
        .style({ fontSize: 150, fill: ink, font: Crimson, textAlign: "center", lineHeight: 1.05 })
        .children(
          ...words(rising).map((word) => {
            if (blank(word)) return word
            const rise = rises[index++]
            const p =
              rise === undefined
                ? 1
                : Animation.progress(now, { start: rise, length: "0.75 seconds" }, { easing: Easing.easeOut })
            return h.span.style({ opacity: p, translate: { x: 0, y: (1 - p) * 90 }, blur: (1 - p) * 14 }).children(word)
          }),
        ),
      Note(h, "each word is a span of one label, wrapped and centered as a whole", now),
    )
  },
})

// ---------------------------------------------------------------------------
// 2. Letters drop and bounce, then ride a wave: the kerning between them stays.
// ---------------------------------------------------------------------------

const Drop = Video.view({
  name: "Drop",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const title = letters("AVATAR TYPE")
    // From two seconds in the letters ride a wave that grows to its full height.
    const riding = Animation.progress(now, { start: "2 seconds", length: "0.7 seconds" })
    return h.group.style({ fill: paper }).children(
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 220, fill: lime, font: Bungee })
        .children(
          ...title.map((letter, i) => {
            // Each letter drops a tenth of a second after the one before it.
            const drop = Duration.seconds(i * 0.1)
            const fall = Animation.progress(now, { start: drop, length: "0.9 seconds" }, { easing: bounce })
            // A crest every second and a half, each letter a little behind the one before it.
            const wave = Math.sin(((now.age - 2.3) / 1.5) * 2 * Math.PI - i * 0.6) * riding
            return h.span
              .style({
                opacity: Animation.progress(now, { start: drop, length: "0.15 seconds" }),
                translate: { x: 0, y: (1 - fall) * -520 + wave * 26 },
                transform: { rotation: (1 - fall) * (i % 2 === 0 ? -40 : 40) + wave * 6 },
              })
              .children(letter)
          }),
        ),
      Note(h, "AV, VA, TY: every pair keeps its kerning, split one letter at a time", now),
    )
  },
})

// ---------------------------------------------------------------------------
// 3. One word inside a wrapped paragraph jumps; the paragraph doesn't reflow.
// ---------------------------------------------------------------------------

const Paragraph = Video.view({
  name: "Paragraph",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // Up and back down in the first half of every second, from the second one on.
    const beat = (now.age % 1) * 2
    const jump = now.age < 1 || beat > 1 ? 0 : Math.sin(Math.PI * beat)
    return h.group.style({ fill: paper }).children(
      h.label
        .geometry({ align: "center", width: 1500 })
        .style({ fontSize: 76, fill: ink, font: Fell, lineHeight: 1.3 })
        .children(
          "The paragraph wraps at its width, its lines sit where layout put them, and one ",
          h.span
            .style({
              fill: lime,
              translate: { x: 0, y: -50 * jump },
              transform: { scale: 1 + 0.4 * jump, rotation: -10 * jump, origin: { x: "center", y: "end" } },
            })
            .children("word"),
          " can leap out of it on every beat without moving a single letter around it.",
        ),
      Note(h, "the rest of the paragraph stays put", now),
    )
  },
})

// ---------------------------------------------------------------------------
// 4. A centered line typed out: it holds its place from the first letter.
// ---------------------------------------------------------------------------

const Typing = Video.view({
  name: "Typing",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const line = letters("¡Pingüino, ñandú y café!")
    // Fifteen letters a second, from a third of a second in.
    const typedAt = (letter: number) => Duration.seconds(1 / 3 + letter / 15)
    return h.group.style({ fill: paper }).children(
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 110, fill: ink, font: Inter, textAlign: "center" })
        .children(
          ...line.map((letter, i) => {
            const pop = Animation.progress(
              now,
              { start: typedAt(i), length: "0.2 seconds" },
              { easing: Easing.backOut },
            )
            return h.span
              .style({
                // On from the moment it's typed.
                opacity: Video.within(now, { start: typedAt(i) }) ? 1 : 0,
                // The letter just typed, until the next one is.
                fill: Video.within(now, { start: typedAt(i), end: typedAt(i + 1) }) ? lime : ink,
                transform: { scale: 0.4 + 0.6 * pop, origin: { x: "center", y: "end" } },
              })
              .children(letter)
          }),
        ),
      Note(h, "typed letter by letter, centered from the first one: accents stay whole", now),
    )
  },
})

// ---------------------------------------------------------------------------
// 5. A name scattered across the frame assembles into its word.
// ---------------------------------------------------------------------------

const Assemble = Video.view({
  name: "Assemble",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const name = letters("corte")
    return h.group.style({ fill: paper }).children(
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 300, fill: ink, font: Crimson })
        .children(
          ...name.map((letter, i) => {
            // Each letter sets off a little after the one before it, and takes over a second to arrive.
            const p = Animation.progress(
              now,
              { start: Duration.seconds(0.3 + i * 0.15), length: "1.2 seconds" },
              { easing: Easing.easeInOut },
            )
            const away = 1 - p
            const x = (Animation.random(7, i, 0) - 0.5) * 1500
            const y = (Animation.random(7, i, 1) - 0.5) * 800
            return h.span
              .style({
                fill: i === name.length - 1 ? lime : ink,
                translate: { x: x * away, y: y * away },
                transform: { rotation: (Animation.random(7, i, 2) - 0.5) * 540 * away, scale: 1 + 1.5 * away },
                blur: 10 * away,
              })
              .children(letter)
          }),
        ),
      Note(h, "h.span.style({ translate, transform, blur, opacity })", now),
    )
  },
})

// ---------------------------------------------------------------------------
// Sound: a soft pad, and a tick for each word that rises.
// ---------------------------------------------------------------------------

const note = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

const pad = Sound.synth("pad", {
  length: "4 seconds",
  role: "music",
  render: (age) =>
    0.07 *
    Math.sin((Math.PI * age) / 4) ** 2 *
    [50, 57, 62, 65].reduce((sum, midi) => sum + Math.sin(2 * Math.PI * note(midi) * age), 0),
})

const tick = Sound.synth("tick", {
  length: "0.12 seconds",
  render: (age) => 0.35 * Math.sin(2 * Math.PI * 1800 * age) * Math.exp(-age * 60),
})

const timeline = Effect.gen(function* () {
  yield* Sound.loop(pad, { gain: 0.8 })
  yield* Film.shot(
    Rise,
    Effect.gen(function* () {
      yield* Effect.sleep("0.3 seconds")
      // A tick as each word starts to rise, a fifth of a second apart.
      const rises: Array<Moment.Moment> = []
      for (const word of words(rising)) {
        if (blank(word)) continue
        rises.push(yield* Film.now)
        yield* Sound.play(tick, { gain: 0.5 })
        yield* Effect.sleep("0.2 seconds")
      }
      yield* Effect.sleep("2.2 seconds")
      return { rises }
    }),
  )
  yield* Film.shot(Drop, { length: "4.5 seconds", transition: Transition.fade("0.4 seconds") })
  yield* Film.shot(Paragraph, { length: "4.5 seconds", transition: Transition.fade("0.4 seconds") })
  yield* Film.shot(Typing, { length: "3.5 seconds", transition: Transition.fade("0.4 seconds") })
  yield* Film.shot(Assemble, { length: "4 seconds", transition: Transition.fade("0.4 seconds") })
})

export default Film.composition({
  video: { width, height, fps },
  assets: { fonts: [Inter, Bungee, Fell, Crimson] },
  timeline: () => timeline,
}).pipe(Composition.entry)
