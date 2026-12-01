import type { Spec } from "corte/Composition"

// Every Cut: ten features, and each one is cut off, every time by a different kind of cut,
// since in Spanish "corte" is all of them. 30 fps; the music is 120 BPM, a beat every 15 frames.

export const fps = 30

// The director is a capybara, and at the very end he turns out to speak Spanish.
export const Speakers = [
  "NARRATOR",
  "DIRECTOR",
  "DIRECTOR_ES",
  "BALL",
  "TEXT",
  "DUCK",
  "ANNOUNCER",
  "KITTEN",
  "KOKORO",
  "SUPERTONIC",
  "PIXEL",
  "BROWSER",
] as const
export type Speaker = (typeof Speakers)[number]

/**
 * A line of the script, at a frame of its scene, or placed by a cue: `after` one ends or `at` one
 * starts. Its `id` makes it a cue too. The caption is the text unless it says otherwise.
 */
export interface Line {
  readonly speaker: Speaker
  readonly text: string
  readonly frame?: number
  readonly id?: string
  readonly after?: string
  readonly gap?: number
  readonly at?: string
  readonly offset?: number
  readonly caption?: string
  /** Faster than the speaker's own pace, up to twice. */
  readonly speed?: number
  /** A language other than the speaker's own. */
  readonly language?: string
}

export type Feature =
  | "frames"
  | "text"
  | "effects"
  | "motion"
  | "media"
  | "sound"
  | "voices"
  | "layers"
  | "space"
  | "render"
export type Cut =
  | "take"
  | "snip"
  | "clipboard"
  | "slash"
  | "blackout"
  | "butcher"
  | "price"
  | "court"
  | "tango"
  | "corten"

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
  /** The cues its picture keeps time with. */
  readonly cues?: ReadonlyArray<string>
}

export const intro = {
  durationInFrames: 136,
  clap: 128,
  lines: [
    { speaker: "NARRATOR", text: "Kor-teh. Spanish for cut.", frame: 10, caption: "Corte. Spanish for “cut.”" },
    { speaker: "DIRECTOR", text: "Feature reel, take one. Action!", frame: 66 },
  ],
} as const satisfies { readonly durationInFrames: number; readonly clap: number; readonly lines: ReadonlyArray<Line> }

export const segments: ReadonlyArray<Segment> = [
  {
    feature: "frames",
    title: "Every frame is a function",
    bit: 186,
    cut: { kind: "take", frames: 44, card: 14 },
    definition: "the end of a take.",
    cues: ["again", "not-again"],
    lines: [
      { speaker: "NARRATOR", text: "Every frame is a function of its number.", frame: 4 },
      { speaker: "BALL", text: "Frame forty-two? Again?", frame: 74, caption: "Frame 42? Again?", id: "again" },
      { speaker: "BALL", text: "Not again!", frame: 150, id: "not-again" },
      { speaker: "DIRECTOR", text: "Cut!", frame: 186 },
    ],
  },
  {
    feature: "text",
    title: "Text and layout",
    bit: 172,
    cut: { kind: "snip", frames: 58, card: 18 },
    definition: "a snip.",
    cues: ["tight"],
    lines: [
      { speaker: "NARRATOR", text: "Text, laid out from the font's own metrics.", frame: 6 },
      { speaker: "TEXT", text: "It's getting tight in here!", frame: 84, id: "tight" },
      { speaker: "DIRECTOR", text: "Cut!!", frame: 172, caption: "Cut!" },
    ],
  },
  {
    feature: "effects",
    title: "Effects",
    bit: 176,
    cut: { kind: "clipboard", frames: 52, card: 22 },
    definition: "⌘X.",
    cues: ["more"],
    lines: [
      { speaker: "NARRATOR", text: "Gradients, shadows, blur, blend modes, masks.", frame: 6 },
      { speaker: "NARRATOR", text: "And color filters, and more, and more.", frame: 106, id: "more" },
      { speaker: "DIRECTOR", text: "Cut! Too much!", frame: 176 },
    ],
  },
  {
    feature: "motion",
    title: "Animation",
    bit: 168,
    cut: { kind: "slash", frames: 54, card: 6 },
    definition: "a clean slash.",
    cues: ["overshoots", "still-going"],
    lines: [
      { speaker: "NARRATOR", text: "Easing, springs, keyframes, staggers.", frame: 6 },
      { speaker: "ANNOUNCER", text: "And the spring overshoots!", frame: 86, id: "overshoots" },
      { speaker: "ANNOUNCER", text: "It's still going!", after: "overshoots", gap: 6, id: "still-going" },
      { speaker: "DIRECTOR", text: "Cut it!", frame: 168 },
    ],
  },
  {
    feature: "media",
    title: "Images and video",
    bit: 168,
    cut: { kind: "blackout", frames: 60, card: 14 },
    definition: "a power cut.",
    cues: ["all-the-way-down"],
    lines: [
      { speaker: "NARRATOR", text: "Images and video, decoded by FFmpeg.", frame: 6 },
      { speaker: "NARRATOR", text: "It's TVs all the way down.", frame: 110, id: "all-the-way-down" },
      { speaker: "DIRECTOR", text: "Cut! Is that our old trailer?", frame: 168 },
    ],
  },
  {
    feature: "sound",
    title: "Sound",
    bit: 162,
    cut: { kind: "butcher", frames: 62, card: 18 },
    definition: "a cut of beef, for the grill.",
    cues: ["ducks", "quack-1", "quack-2", "quack-3"],
    lines: [
      { speaker: "NARRATOR", text: "When anyone talks, the music ducks.", frame: 6, id: "ducks" },
      { speaker: "DUCK", text: "Quack.", frame: 74, id: "quack-1" },
      { speaker: "DUCK", text: "Quack!", frame: 102, speed: 1.2, id: "quack-2" },
      { speaker: "DUCK", text: "Quack!!", frame: 128, speed: 1.4, caption: "QUACK!", id: "quack-3" },
      { speaker: "DIRECTOR", text: "Cut.", frame: 162 },
    ],
  },
  {
    feature: "voices",
    title: "Voices",
    bit: 258,
    cut: { kind: "price", frames: 58, card: 26 },
    definition: "a price cut: free, MIT.",
    cues: ["kitten", "kokoro", "supertonic", "bonjour", "hallo", "ciao", "konnichiwa"],
    lines: [
      { speaker: "KITTEN", text: "Kitten. Twenty-eight megs!", frame: 12, caption: "Kitten. 28 megs!", id: "kitten" },
      { speaker: "KOKORO", text: "I'm Kokoro. Smooth, isn't it?", after: "kitten", gap: 3, id: "kokoro" },
      {
        speaker: "SUPERTONIC",
        text: "Y yo hablo treinta y un idiomas.",
        after: "kokoro",
        gap: 2,
        caption: "And I speak 31 languages.",
        id: "supertonic",
      },
      // And then it shows off, faster and faster, over itself, until the director can't take it.
      {
        speaker: "SUPERTONIC",
        text: "Bonjour !",
        after: "supertonic",
        gap: 2,
        language: "fr",
        speed: 1.3,
        id: "bonjour",
      },
      { speaker: "SUPERTONIC", text: "Hallo!", at: "bonjour", offset: 10, language: "de", speed: 1.4, id: "hallo" },
      { speaker: "SUPERTONIC", text: "Ciao!", at: "hallo", offset: 10, language: "it", speed: 1.5, id: "ciao" },
      {
        speaker: "SUPERTONIC",
        text: "こんにちは！",
        at: "ciao",
        offset: 10,
        language: "ja",
        speed: 1.6,
        caption: "Konnichiwa!",
        id: "konnichiwa",
      },
      { speaker: "DIRECTOR", text: "Cut! We'll call you.", frame: 258 },
    ],
  },
  {
    // The security camera caught someone at the stage door. "Enhance." And every time, it gets worse.
    feature: "layers",
    title: "Layers",
    bit: 298,
    cut: { kind: "court", frames: 62, card: 28 },
    definition: "a court of law. Order!",
    cues: ["layers", "enhance-1", "enhance-2", "enhance-3", "one-pixel"],
    lines: [
      { speaker: "NARRATOR", text: "Layers: anything, drawn to pixels of its own.", frame: 6, id: "layers" },
      { speaker: "DIRECTOR", text: "Enhance.", after: "layers", gap: 8, id: "enhance-1" },
      { speaker: "DIRECTOR", text: "Enhance!", after: "enhance-1", gap: 20, id: "enhance-2" },
      { speaker: "DIRECTOR", text: "Enhance!!", after: "enhance-2", gap: 20, caption: "ENHANCE!!", id: "enhance-3" },
      { speaker: "PIXEL", text: "It's one pixel.", after: "enhance-3", gap: 26, id: "one-pixel" },
      { speaker: "DIRECTOR", text: "Order! Order in the cut!", frame: 298 },
    ],
  },
  {
    // The logo in 3D, and the oldest note a designer gets: make it pop. It does.
    feature: "space",
    title: "Pixels and 3D",
    bit: 262,
    cut: { kind: "tango", frames: 60, card: 26 },
    definition: "a sudden stop in a tango.",
    cues: ["3d", "pop-1", "pop-2"],
    lines: [
      {
        speaker: "NARRATOR",
        text: "And three-D: modeled in Blender, drawn on the CPU.",
        caption: "And 3D: modeled in Blender, drawn on the CPU.",
        frame: 6,
        id: "3d",
      },
      { speaker: "DIRECTOR", text: "Make it pop.", after: "3d", gap: 6, id: "pop-1" },
      { speaker: "DIRECTOR", text: "More pop!", after: "pop-1", gap: 18, id: "pop-2" },
      { speaker: "DIRECTOR", text: "Perfect. Cut!", frame: 262 },
    ],
  },
  {
    feature: "render",
    title: "Native rendering",
    bit: 224,
    cut: { kind: "corten", frames: 30, card: 30 },
    definition: "TypeScript in. MP4 out.",
    cues: ["natively", "browser", "no"],
    lines: [
      { speaker: "NARRATOR", text: "All rendered natively. No browser.", frame: 6, id: "natively" },
      {
        speaker: "BROWSER",
        text: "Hi. I'm definitely not a browser.",
        after: "natively",
        gap: 4,
        speed: 1.5,
        id: "browser",
      },
      { speaker: "DIRECTOR", text: "No.", after: "browser", gap: 2, id: "no" },
      { speaker: "DIRECTOR_ES", text: "¡Corten!", frame: 224, caption: "¡Corten! (Cut!)" },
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
  speaker: "DIRECTOR_ES",
  text: "¡Corten!",
  frame: stormFrames.infinity + after,
  speed: Math.min(2, 1 + index * 0.12),
  caption: index < 6 ? "¡Corten!" : "¡CORTEN!",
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
    {
      speaker: "NARRATOR",
      text: "Kor-teh. TypeScript in, MP4 out.",
      frame: 56,
      caption: "Corte. TypeScript in, MP4 out.",
    },
  ],
} as const satisfies { readonly durationInFrames: number; readonly lines: ReadonlyArray<Line> }

/** Where every segment starts in the whole film, after the intro. */
const through = (count: number) =>
  segments
    .slice(0, count)
    .reduce<number>((total, segment) => total + segment.bit + segment.cut.frames, intro.durationInFrames)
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
export const music: ReadonlyArray<{
  readonly from: number
  readonly to: number
  readonly stops: boolean
  readonly stutter?: true
}> = [
  ...segments.map((segment, index) => ({
    from: starts[index] ?? 0,
    to: (starts[index] ?? 0) + segment.bit,
    stops: true,
  })),
  { from: stormStart + storm.infinity, to: stormStart + storm.black - 2, stops: false, stutter: true },
  { from: finaleStart, to: video.durationInFrames, stops: false },
]

export const output = "out/launch/every-cut.mp4"
