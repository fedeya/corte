import type { Spec } from "corte/Composition"

// Every Cut: eight features, and each one is cut off, every time by a different kind of cut,
// since in Spanish "corte" is all of them. 30 fps; the music is 120 BPM, a beat every 15 frames.

export const fps = 30

// The director is a capybara, and at the very end he turns out to speak Spanish.
export const Speakers = ["NARRATOR", "DIRECTOR", "DIRECTOR_ES", "BALL", "TEXT", "DUCK", "ANNOUNCER", "KITTEN", "KOKORO", "SUPERTONIC", "BROWSER"] as const
export type Speaker = typeof Speakers[number]

/** A line of the script, at a frame of its scene. The caption is the text unless it says otherwise. */
export interface Line {
  readonly speaker: Speaker
  readonly text: string
  readonly frame: number
  readonly caption?: string
  /** Faster than the speaker's own pace, up to twice. */
  readonly speed?: number
  /** A language other than the speaker's own. */
  readonly language?: string
}

export type Feature = "frames" | "text" | "effects" | "motion" | "media" | "sound" | "voices" | "render"
export type Cut = "take" | "snip" | "clipboard" | "slash" | "blackout" | "butcher" | "price" | "corten"

/**
 * A feature shown for `bit` frames, then cut: the cut takes `cut.frames`, and its card shows from
 * `cut.card`, long enough to read.
 */
export interface Segment {
  readonly feature: Feature
  readonly title: string
  readonly bit: number
  readonly cut: { readonly kind: Cut; readonly frames: number; readonly card: number }
  /** What "corte" means this time, for the card and the closing dictionary. */
  readonly definition: string
  readonly lines: ReadonlyArray<Line>
}

export const intro = {
  durationInFrames: 136,
  clap: 128,
  lines: [
    { speaker: "NARRATOR", text: "Kor-teh. Spanish for cut.", frame: 10, caption: "Corte. Spanish for “cut.”" },
    { speaker: "DIRECTOR", text: "Feature reel, take one. Action!", frame: 66 },
  ],
} as const satisfies { readonly durationInFrames: number; readonly clap: number; readonly lines: ReadonlyArray<Line> }

/** The director's "No." to the browser at the door: the render bit's hook, frames and file hang on it. */
export const renderNo = 114

export const segments: ReadonlyArray<Segment> = [
  {
    feature: "frames", title: "Every frame is a function", bit: 186, cut: { kind: "take", frames: 44, card: 14 },
    definition: "the end of a take.",
    lines: [
      { speaker: "NARRATOR", text: "Every frame is a function of its number.", frame: 4 },
      { speaker: "BALL", text: "Frame forty-two? Again?", frame: 74, caption: "Frame 42? Again?" },
      { speaker: "BALL", text: "Not again!", frame: 150 },
      { speaker: "DIRECTOR", text: "Cut!", frame: 186 },
    ],
  },
  {
    feature: "text", title: "Text and layout", bit: 172, cut: { kind: "snip", frames: 58, card: 18 },
    definition: "a snip.",
    lines: [
      { speaker: "NARRATOR", text: "Text, laid out from the font's own metrics.", frame: 6 },
      { speaker: "TEXT", text: "It's getting tight in here!", frame: 84 },
      { speaker: "DIRECTOR", text: "Cut!!", frame: 172, caption: "Cut!" },
    ],
  },
  {
    feature: "effects", title: "Effects", bit: 176, cut: { kind: "clipboard", frames: 52, card: 22 },
    definition: "⌘X.",
    lines: [
      { speaker: "NARRATOR", text: "Gradients, shadows, blur, blend modes, masks.", frame: 6 },
      { speaker: "NARRATOR", text: "And color filters, and more, and more.", frame: 106 },
      { speaker: "DIRECTOR", text: "Cut! Too much!", frame: 176 },
    ],
  },
  {
    feature: "motion", title: "Animation", bit: 168, cut: { kind: "slash", frames: 54, card: 6 },
    definition: "a clean slash.",
    lines: [
      { speaker: "NARRATOR", text: "Easing, springs, keyframes, staggers.", frame: 6 },
      { speaker: "ANNOUNCER", text: "And the spring overshoots!", frame: 86 },
      { speaker: "ANNOUNCER", text: "It's still going!", frame: 130 },
      { speaker: "DIRECTOR", text: "Cut it!", frame: 168 },
    ],
  },
  {
    feature: "media", title: "Images and video", bit: 168, cut: { kind: "blackout", frames: 60, card: 14 },
    definition: "a power cut.",
    lines: [
      { speaker: "NARRATOR", text: "Images and video, decoded by FFmpeg.", frame: 6 },
      { speaker: "NARRATOR", text: "It's TVs all the way down.", frame: 110, caption: "It's TVs all the way down." },
      { speaker: "DIRECTOR", text: "Cut! Is that our old trailer?", frame: 168 },
    ],
  },
  {
    feature: "sound", title: "Sound", bit: 162, cut: { kind: "butcher", frames: 62, card: 18 },
    definition: "a cut of beef, for the grill.",
    lines: [
      { speaker: "NARRATOR", text: "When anyone talks, the music ducks.", frame: 6 },
      { speaker: "DUCK", text: "Quack.", frame: 74 },
      { speaker: "DUCK", text: "Quack!", frame: 102, speed: 1.2 },
      { speaker: "DUCK", text: "Quack!!", frame: 128, speed: 1.4, caption: "QUACK!" },
      { speaker: "DIRECTOR", text: "Cut.", frame: 162 },
    ],
  },
  {
    feature: "voices", title: "Voices", bit: 258, cut: { kind: "price", frames: 58, card: 26 },
    definition: "a price cut: free, MIT.",
    lines: [
      { speaker: "KITTEN", text: "Kitten. Twenty-eight megs!", frame: 12, caption: "Kitten. 28 megs!" },
      { speaker: "KOKORO", text: "I'm Kokoro. Smooth, isn't it?", frame: 86 },
      { speaker: "SUPERTONIC", text: "Y yo hablo treinta y un idiomas.", frame: 149, caption: "And I speak 31 languages." },
      // And then it shows off, faster and faster, over itself, until the director can't take it.
      { speaker: "SUPERTONIC", text: "Bonjour !", frame: 200, language: "fr", speed: 1.3 },
      { speaker: "SUPERTONIC", text: "Hallo!", frame: 210, language: "de", speed: 1.4 },
      { speaker: "SUPERTONIC", text: "Ciao!", frame: 220, language: "it", speed: 1.5 },
      { speaker: "SUPERTONIC", text: "こんにちは！", frame: 230, language: "ja", speed: 1.6, caption: "Konnichiwa!" },
      { speaker: "DIRECTOR", text: "Cut! We'll call you.", frame: 258 },
    ],
  },
  {
    feature: "render", title: "Native rendering", bit: 192, cut: { kind: "corten", frames: 30, card: 30 },
    definition: "TypeScript in. MP4 out.",
    lines: [
      { speaker: "NARRATOR", text: "All rendered natively. No browser.", frame: 6 },
      { speaker: "BROWSER", text: "Hi. I'm definitely not a browser.", frame: 36, speed: 1.5 },
      { speaker: "DIRECTOR", text: "No.", frame: renderNo },
      { speaker: "DIRECTOR_ES", text: "¡Corten!", frame: 192, caption: "¡Corten! (Cut!)" },
    ],
  },
]

/**
 * The storm, after the last cut: the director sets `cuts` to Infinity and the film obeys, cutting
 * faster and faster, splitting into ever more pieces, until one cut grows past the frame. Silence.
 */
const stormFrames = { durationInFrames: 196, typed: 10, infinity: 36, burst: 150, black: 170 }

// The director, past reason: "¡Corten!" over and over, faster each time.
const chant: ReadonlyArray<Line> = [0, 24, 44, 60, 72, 82, 90, 97, 102, 106].map((after, index) => ({
  speaker: "DIRECTOR_ES", text: "¡Corten!", frame: stormFrames.infinity + after,
  speed: Math.min(2, 1 + index * 0.12), caption: index < 6 ? "¡Corten!" : "¡CORTEN!",
}))

export const storm = {
  ...stormFrames,
  lines: [{ speaker: "DIRECTOR", text: "More cuts.", frame: 2 }, ...chant] satisfies ReadonlyArray<Line>,
}

/** The storm's cuts, frames into it: each comes sooner than the last, until there is one a frame. */
export const stormCuts: ReadonlyArray<number> = (() => {
  const list: Array<number> = []
  for (let at = storm.infinity, gap = 14; at < storm.burst; gap *= 0.87) {
    list.push(at)
    at += Math.max(1, Math.round(gap))
  }
  return list
})()

export const finale = {
  durationInFrames: 186,
  lines: [
    { speaker: "DIRECTOR", text: "That's a wrap!", frame: 12 },
    { speaker: "NARRATOR", text: "Kor-teh. TypeScript in, MP4 out.", frame: 56, caption: "Corte. TypeScript in, MP4 out." },
  ],
} as const satisfies { readonly durationInFrames: number; readonly lines: ReadonlyArray<Line> }

/** Where every segment starts in the whole film, after the intro. */
const through = (count: number) =>
  segments.slice(0, count).reduce<number>((total, segment) => total + segment.bit + segment.cut.frames, intro.durationInFrames)
export const starts: ReadonlyArray<number> = segments.map((_, index) => through(index))
export const stormStart = through(segments.length)
export const finaleStart = stormStart + storm.durationInFrames

export const video = {
  width: 1920,
  height: 1080,
  fps,
  durationInFrames: finaleStart + finale.durationInFrames,
} satisfies Spec

/**
 * The song plays while a feature does, stops when it is cut, and picks up where it left off. In
 * the storm it sticks on a stretch that keeps getting shorter, and stops dead when everything does.
 */
export const music: ReadonlyArray<{ readonly from: number; readonly to: number; readonly stops: boolean; readonly stutter?: true }> = [
  ...segments.map((segment, index) => ({ from: starts[index] ?? 0, to: (starts[index] ?? 0) + segment.bit, stops: true })),
  { from: stormStart + storm.infinity, to: stormStart + storm.black - 2, stops: false, stutter: true },
  { from: finaleStart, to: video.durationInFrames, stops: false },
]

export const output = "out/launch/every-cut.mp4"
