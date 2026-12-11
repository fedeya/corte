import { Effect } from "effect"
import { Animation, Assets, Composition, Easing, Film, Sound, Transition, Video } from "corte-video"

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

/** A small line under a shot that says what it shows. */
const Note = (h: Video.H, text: string, frame: number) =>
  h.label
    .geometry({ at: { x: "50%", y: "88%" }, anchor: { x: "center", y: "center" } })
    .style({
      fontSize: 34,
      fill: muted,
      font: Inter,
      opacity: Animation.progress(frame, { from: 30, to: 50, easing: Easing.easeOut }),
    })
    .children(text)

// ---------------------------------------------------------------------------
// 1. Words rise into place one after another, out of a blur.
// ---------------------------------------------------------------------------

const Rise = Video.view({
  name: "Rise",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    let index = 0
    return h.group.style({ fill: paper }).children(
      h.label
        .geometry({ align: "center", width: 1760 })
        .style({ fontSize: 150, fill: ink, font: Crimson, textAlign: "center", lineHeight: 1.05 })
        .children(
          ...words("Text that moves, set once.").map((word) => {
            if (blank(word)) return word
            const p = Animation.progress(frame, { from: 8 + index * 6, to: 30 + index++ * 6, easing: Easing.easeOut })
            return h.span.style({ opacity: p, translate: { x: 0, y: (1 - p) * 90 }, blur: (1 - p) * 14 }).children(word)
          }),
        ),
      Note(h, "each word is a span of one label, wrapped and centered as a whole", frame),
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
    const { frame, fps } = h.reads.time
    const title = letters("AVATAR TYPE")
    return h.group.style({ fill: paper }).children(
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 220, fill: lime, font: Bungee })
        .children(
          ...title.map((letter, i) => {
            const fall = Animation.spring({ frame: frame - i * 3, fps, damping: 11, stiffness: 140, from: 0, to: 1 })
            const wave = Math.sin((frame - 70) / 7 - i * 0.6) * Animation.progress(frame, { from: 60, to: 80 })
            return h.span
              .style({
                opacity: Animation.progress(frame - i * 3, { from: 0, to: 4 }),
                translate: { x: 0, y: (1 - fall) * -520 + wave * 26 },
                transform: { rotation: (1 - fall) * (i % 2 === 0 ? -40 : 40) + wave * 6 },
              })
              .children(letter)
          }),
        ),
      Note(h, "AV, VA, TY: every pair keeps its kerning, split one letter at a time", frame),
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
    const { frame } = h.reads.time
    // Up and back down in the first half of every second, from the second one on.
    const beat = (frame % 30) / 15
    const jump = frame < 30 || beat > 1 ? 0 : Math.sin(Math.PI * beat)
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
      Note(h, "the rest of the paragraph stays put", frame),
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
    const { frame } = h.reads.time
    const line = letters("¡Pingüino, ñandú y café!")
    const typed = Math.floor((frame - 10) / 2)
    return h.group.style({ fill: paper }).children(
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 110, fill: ink, font: Inter, textAlign: "center" })
        .children(
          ...line.map((letter, i) => {
            const age = frame - 10 - i * 2
            const pop = Animation.progress(age, { from: 0, to: 6, easing: Easing.backOut })
            return h.span
              .style({
                opacity: i <= typed ? 1 : 0,
                fill: i === typed ? lime : ink,
                transform: { scale: 0.4 + 0.6 * pop, origin: { x: "center", y: "end" } },
              })
              .children(letter)
          }),
        ),
      Note(h, "typed letter by letter, centered from the first one: accents stay whole", frame),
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
    const { frame } = h.reads.time
    const name = letters("corte")
    return h.group.style({ fill: paper }).children(
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 300, fill: ink, font: Crimson })
        .children(
          ...name.map((letter, i) => {
            const p = Animation.progress(frame, { from: 10 + i * 4, to: 46 + i * 4, easing: Easing.easeInOut })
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
      Note(h, "h.span.style({ translate, transform, blur, opacity })", frame),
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
      yield* Effect.sleep(`${8 / fps} seconds`)
      for (let word = 0; word < 5; word++) {
        yield* Sound.play(tick, { gain: 0.5 })
        yield* Effect.sleep(`${6 / fps} seconds`)
      }
      yield* Effect.sleep("2.2 seconds")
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
