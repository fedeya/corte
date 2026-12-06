// What the For agents page says (pages/AgentsPage.ts), as data, as features.ts is the Features
// page's: the page draws it, and `content.ts` reads and highlights the films and lines it shows,
// from features/. Text in backticks is code.
//
// Every output here is a command's, as it printed it: features/agents/agents.sh runs each again and
// renders the pictures into public/features/agents. Some lines are left out, none changed: progress,
// and the lines that name where a file was written on this machine. Two won't come out the same
// again: a render's times, and the picture `corte generate` made, which features/agents/poses.sh
// made once (agents.sh runs the dry run).

import { type Cameo, type Picture, picture, type Terminal, terminal } from "./features.ts"

export const page = {
  title: "For agents",
  headline: "Eyes and ears, in text.",
  summary:
    "An agent can't watch a render or listen to a mix. corte tells it what's on screen and in the mix, and what to change when something's off.",
  /** The line under the headline on the page's card. */
  card: "What a render shows and how it sounds, for an agent that can't watch or listen.",
} as const

/** A film the page shows, by its path under features/: `agents/wrong/Corner.ts`. */
export interface Film {
  readonly _tag: "Film"
  readonly path: string
}
const film = (path: string): Film => ({ _tag: "Film", path })

/** A line of a film changed: what it was, what it is, and a word on it. */
export interface Change {
  readonly _tag: "Change"
  readonly file: string
  readonly note: string
  readonly was: string
  readonly is: string
}
const change = (file: string, note: string, was: string, is: string): Change => ({
  _tag: "Change",
  file,
  note,
  was,
  is,
})

/** A picture corte made, at its size in pixels. */
export interface Still extends Picture {
  readonly width: number
  readonly height: number
}
const still = (path: string, alt: string, width = 1280, height = 720): Still => ({
  ...picture(path, alt),
  width,
  height,
})

/** One thing the page shows: a film's code, a change to one or a picture, beside what a command printed of it. */
export interface Beat {
  /** Without one, what was printed takes the width. */
  readonly left?: Film | Change | Still
  readonly right: Still | Terminal
  /** The command that made the picture in it, under that picture. */
  readonly made?: string
}

/** A section of the page: an intertitle, a sentence or two, and its beats. */
export interface Section {
  /** Its anchor, `/features/agents#types`. */
  readonly id: string
  /** What it runs, over its title and in the page's contents. */
  readonly commands: string
  readonly title: string
  readonly lede: string
  readonly cameo: Cameo
  readonly beats: ReadonlyArray<Beat>
}

/** The loop the page opens on: Mega's name too long for his marquee, found, fixed, checked again. */
export const loop = {
  film: film("agents/Marquee.ts"),
  before: still(
    "/features/agents/before.webp",
    "Mega in his director's chair beside a marquee, his name in three lines spilling past it",
  ),
  found: terminal(
    "$ corte check Marquee.ts",
    "30 frames · 30 fps, each built and laid out as a render does",
    "",
    "The picture",
    "frame 0         0.0s  error text_overflow in Marquee: Marquee › group[1] › label[0]: its 3 lines at 110 px are 397.9 high, past the 220 it has: shorten it, give it more room, or a minFontSize (on 30 frames, to frame 29)",
  ),
  fix: change(
    "Marquee.ts",
    "one line",
    '.style({ textAlign: "center" })',
    '.style({ textAlign: "center", minFontSize: 40 })',
  ),
  after: still(
    "/features/agents/after.webp",
    "Mega in his director's chair beside a marquee, “Mega, the Megaphone” fitting it in two lines",
  ),
  passed: terminal(
    "$ corte check Marquee.ts",
    "30 frames · 30 fps, each built and laid out as a render does",
    "Every frame builds, and draws only what the composition declares",
  ),
} as const

export const sections: ReadonlyArray<Section> = [
  {
    id: "types",
    commands: "tsc",
    title: "Wrong before it runs",
    lede: "A film is TypeScript, so mistakes show up before anything renders, and the error says how to fix them.",
    cameo: { pose: "mega-script", side: "right" },
    beats: [
      {
        left: film("agents/wrong/Corner.ts"),
        right: terminal(
          "$ tsc --noEmit",
          `Corner.ts(12,47): error TS2322: Type 'number' is not assignable to type '"a node's corner goes in at: .geometry({ at: { x, y }, width, height })"'.`,
        ),
      },
      {
        left: film("agents/wrong/Unvoiced.ts"),
        right: terminal(
          "$ tsc --noEmit",
          "Unvoiced.ts(16,3): error TS2345: Argument of type 'Composition<SceneTreeError | LayoutError | ShotBetweenFramesError, Mega, { readonly [x: string]: never; }>' is not assignable to parameter of type 'Composition<SceneTreeError | LayoutError | ShotBetweenFramesError, Mega, { readonly [x: string]: never; }> & { ...; }'.",
          `  Property '"Provide these with Composition.provide"' is missing in type 'Composition<SceneTreeError | LayoutError | ShotBetweenFramesError, Mega, { readonly [x: string]: never; }>' but required in type '{ readonly "Provide these with Composition.provide": Mega; }'.`,
        ),
      },
    ],
  },
  {
    id: "check",
    commands: "corte check",
    title: "Every frame checked",
    lede: "`corte check` lays out every frame without drawing it, and catches what the types can't: text that overflows its box, a colour it can't draw, a font no one loaded. Add `--json` to any command to get one object back.",
    cameo: { pose: "mega-wind", side: "left" },
    beats: [
      {
        left: film("agents/wrong/Seethrough.ts"),
        right: terminal(
          "$ corte check Seethrough.ts --json",
          `{"ok":false,"code":"check_failed","message":"1 thing to fix: declare what's named, fix the frames that fail, and make what overflows fit","frames":60,"undeclared":[],"broken":[{"firstFrame":0,"frames":60,"code":"scene_tree_error","message":"The view \\"TaDa\\" drew an invalid scene: Expected a color, such as #FF00DC, #F0D, rgb(255 0 220) or hsl(308 100% 50%), without alpha; got \\"#14131180\\", got \\"#14131180\\"\\n  at [\\"root\\"][\\"fill\\"]"}],"picture":[],"footage":[]}`,
        ),
      },
    ],
  },
  {
    id: "see",
    commands: "corte frame · inspect · find",
    title: "What a frame shows",
    lede: "`corte frame` saves a frame as an image. `corte inspect` says where everything in it landed and whether the text fits. `corte find` reads the text off a frame or a video, and says where it is.",
    cameo: { pose: "clac-looks", side: "right" },
    beats: [
      {
        left: still(
          "/features/agents/hello.webp",
          "Frame 45 of Hello.ts: Clac on his spotlight, “Hello, film.” under him",
          1080,
          1080,
        ),
        right: terminal(
          "$ corte inspect Hello.ts --at 45 --json | jq '.layout[4]'",
          "{",
          '  "node": "r.1",',
          '  "kind": "Text",',
          '  "box": {',
          '    "left": 189.4079999999999,',
          '    "top": 728.4934923208023,',
          '    "right": 890.5920000000001,',
          '    "bottom": 874.5694923208023',
          "  },",
          '  "text": {',
          '    "text": "Hello, film.",',
          '    "fontSize": 120,',
          '    "fits": true,',
        ),
        made: "corte frame Hello.ts --at 45 --output hello.webp",
      },
      {
        left: still("/features/agents/before.webp", "Mega's marquee, his name spilling past it"),
        right: terminal(
          "$ corte find before.webp --text Megaphone",
          "before.webp · image, 1280×720",
          '"Megaphone" (frames 0–0) at [556, 434, 1258, 560], 100% sure',
          "",
          "$ corte find after.webp --text Megaphone",
          "after.webp · image, 1280×720",
          '"Megaphone" (frames 0–0) at [616, 363, 1178, 464], 100% sure',
        ),
      },
    ],
  },
  {
    id: "motion",
    commands: "corte motion · strip",
    title: "How it moves",
    lede: "`corte motion` prints the path each thing takes, and can draw it. `corte strip` lays frames from across the film on one labelled sheet.",
    cameo: { pose: "clac-hop", side: "left" },
    beats: [
      {
        left: still(
          "/features/tabs/animation.webp",
          "The paths of three Clacs: one bouncing lower each time, one on a spring that overshoots, one easing out",
          1920,
          1080,
        ),
        made: "corte motion Animation.ts --view Bounce,Spring,Ease",
        right: terminal(
          "$ corte motion Animation.ts --view Bounce,Spring,Ease",
          "Animation.ts · frames 0–62 · 63 looked at",
          "Bounce: 1 path, drawn in 63 samples",
          "  path 0 in Easings: frames 0–62, from (440, 115) to (1760, 335), 1524.5 px, at most 1194.8 px/s",
          "Spring: 1 path, drawn in 63 samples",
          "  path 0 in Easings: frames 0–62, from (440, 615) to (1760, 495.1), 1421.1 px, at most 1252.9 px/s",
          "Ease: 1 path, drawn in 63 samples",
          "  path 0 in Easings: frames 0–62, from (440, 895) to (1760, 895), 1320 px, at most 1947 px/s",
        ),
      },
      {
        left: film("Hello.ts"),
        right: still(
          "/features/agents/strip.webp",
          "Six frames of Hello.ts on one sheet, each labelled: an empty stage at frame 0, then Clac sprung up over “Hello, film.”",
          1472,
          1048,
        ),
        made: "corte strip Hello.ts --output strip.webp",
      },
    ],
  },
  {
    id: "hear",
    commands: "corte timeline · listen · captions",
    title: "How the mix sounds",
    lede: "`corte timeline` lists every line and the gaps between them. `corte listen` measures the loudness, checks each voice stands out over the music, and transcribes it with Whisper, so a garbled line shows up. `corte captions` writes SRT or VTT.",
    cameo: { pose: "clac-hears", side: "left" },
    beats: [
      {
        left: film("examples/Sound.ts"),
        right: terminal(
          "$ corte timeline Sound.ts",
          "86 frames · 30 fps",
          "Stage · [0, 86) · 86 frames · 0.000–2.854 s",
          "",
          "Sounds and lines",
          "[0, 43)      0.000–1.404 s  dialogue  MEGA: Cut! What is this mess?",
          "[43, 51)     1.404–1.704 s  silence   8 frames without a line, nothing plays",
          "[51, 86)     1.704–2.854 s  dialogue  CLAC: That's a wrap.",
          "",
          "$ corte listen Sound.ts",
          "Listening with Whisper small…",
          "-22.5 LUFS · true peak -9.4 dBTP · platforms play at about -14",
          "",
          "Voices, in dB over what plays under them, and what was heard",
          "[0, 43)         clear dB  ✓  MEGA: ¡Corten! ¿Qué es este quilombo?",
          "[51, 86)        clear dB  ✓  CLAC: That's a wrap.",
          "",
          "Warnings",
          "frame 0           0.0s  The mix is -22.5 LUFS; platforms play videos at about -14, so it will sound quiet next to others",
        ),
      },
    ],
  },
  {
    id: "snapshots",
    commands: "corte snapshot",
    title: "Same as approved",
    lede: "Approve a few frames with `corte snapshot save`. After an edit, `corte snapshot check` redraws just those and says which changed, how much and where, with a picture of the difference. Here, Mega's stage got darker.",
    cameo: { pose: "clac-photos", side: "right" },
    beats: [
      {
        left: change(
          "Editing.ts",
          "Mega's stage, darker",
          'const Mega = Stage("Mega", MegaDirects, "left", mid)',
          'const Mega = Stage("Mega", MegaDirects, "left", dark)',
        ),
        right: terminal(
          "$ corte snapshot save Editing.ts --frames 30,63,100",
          "approved Clac@30, frame 30 of the film: snapshots/Editing/Clac@30.825b5799.png",
          "approved Mega@3, frame 63 of the film: snapshots/Editing/Mega@3.223f1f6e.png",
          "approved Mega@40, frame 100 of the film: snapshots/Editing/Mega@40.b965d035.png",
          "3 frames approved in snapshots/Editing",
          "",
          "$ corte snapshot check Editing.ts",
          "Clac@30: unchanged, at frame 30 of the film",
          "Mega@3: changed, 70.56% of its pixels in [42, 0]–[1238, 720], 41.0 of 255 off on average, at frame 63: out/snapshots/Editing/Mega@3.223f1f6e.diff.png",
          "Mega@40: changed, 83.17% of its pixels in [0, 0]–[1280, 720], 48.5 of 255 off on average, at frame 100: out/snapshots/Editing/Mega@40.b965d035.diff.png",
          "2 of 3 approved frames not as approved: 2 changed, 0 missing, 0 not comparable",
        ),
      },
      {
        right: still(
          "/features/agents/snapshot-diff.jpg",
          "Mega@40 as approved, as it is now on a darker stage, and in red the pixels that changed",
          3866,
          720,
        ),
        made: "corte snapshot check Editing.ts",
      },
    ],
  },
  {
    id: "render",
    commands: "corte render · find",
    title: "What a render did",
    lede: "`corte render` says where the time went and which frame was slowest. `corte find` searches the finished video: when the picture changes, and when a word is on screen.",
    cameo: { pose: "clac-stopwatch", side: "left" },
    beats: [
      {
        right: terminal(
          "$ corte render Editing.ts --output editing.mp4",
          "Rendering 120 frames · 1280×720 at 30 fps · resvg · 16 at once",
          "FFmpeg is finishing the file",
          "Prepare 0.033s · scene 0.043s · raster 1.284s",
          "Preparing: modules 17ms · composition 11ms · timeline 2.9ms · fonts 1.6ms",
          "Clac  60 frames · 437.96 fps · scene 0.4ms + raster 9.8ms a frame (raster 9.0ms · svg 0.4ms) · 6.32 cores busy · 869 MiB · 191 kb/s",
          "Mega  60 frames · 1000 fps · scene 0.3ms + raster 11.6ms a frame (raster 11ms · svg 0.1ms) · 9.58 cores busy · 1066 MiB · 141 kb/s",
          "▲ Frame 0, the slowest of Clac, takes 5.3ms alone: building 0.2ms, drawing 5.1ms (raster 5.0ms). Measure it again after a change",
          "  → corte frame Editing.ts --at 0 --output frame.png --measure",
        ),
      },
      {
        left: still(
          "/features/tabs/editing.webp",
          "Frame 63 of Editing.ts: Mega's shot opening over Clac's in an iris",
        ),
        made: "corte frame Editing.ts --at 63",
        right: terminal(
          "$ corte find editing.mp4 --changes",
          "editing.mp4 · video, 1280×720, 4.000 s, 120 frames at 30 fps",
          "changes from 1.633 s to 2.367 s (frames 49–71): 17.47% of the region, in [0, 0, 1280, 720], darker after",
          "",
          "$ corte find editing.mp4 --text Mega",
          "editing.mp4 · video, 1280×720, 4.000 s, 120 frames at 30 fps",
          '"Mega" from 2.100 s to 2.200 s (frames 63–65) at [81, 267, 602, 470], 100% sure',
          '"Mega" from 2.200 s to 4.000 s (frames 66–119) at [74, 265, 603, 472], 100% sure',
        ),
      },
    ],
  },
]

/** How an agent learns corte, what its machine can do, and the pictures it can make: the last section. */
export const skills = {
  id: "skills",
  commands: "corte install skill · doctor · generate",
  title: "Your agent, set up",
  cameo: { pose: "mega-teach", side: "right" } satisfies Cameo,
  lede: "`corte install skill` teaches Claude Code, Codex, Cursor, opencode and others to use corte. `corte doctor` says what's installed and how to get what's missing. `corte generate image` makes pictures: every Clac and Mega on this page. To have an agent read up on corte, point it at `corte.fedeya.sh/llms.txt`, which says what corte is and where every page is.",
  install: terminal(
    "$ corte install skill -a claude-code -y",
    "Installed corte in .claude/skills/corte, for claude-code",
    "Installed corte-director in .claude/skills/corte-director, for claude-code",
    `Ask your agent to "use the corte skill to make a video about …", or type /corte in Claude Code; corte-director, experimental, takes an idea from pitches to a film`,
  ),
  doctor: terminal(
    "$ corte doctor",
    "corte doctor · darwin-arm64",
    "✓ ffmpeg                   9.0.2, with libx264 · rendering movies, reading video and sound",
    "✓ gpu                      corte-space-darwin-arm64 · 3D (Space) and shaders",
    "✓ voice:kokoro             Kokoro 82M · Speech.model",
    "✓ hearing                  Whisper small · corte listen's words",
    "✓ reading:pp-ocrv6-medium  PP-OCRv6 medium · corte find --text, recommended",
    "✗ generate:openai          no OPENAI_API_KEY · corte generate --with openai",
    "                           → export OPENAI_API_KEY=…",
    "✓ blender                  Blender 5.3.0 · making and converting 3D models",
  ),
  generate: terminal(
    '$ corte generate image "$looks" --ref ../../../examples/rollo/assets/ref/clac.png --output assets/clac-looks.png --json',
    "Making 1 picture with chatgpt/gpt-image-2 (sent to OpenAI, on the ChatGPT plan Codex is signed in to)…",
    `{"ok":true,"output":"assets/clac-looks.png","size":"1920x1080","generated":true,"from":"out/takes/da0406fda66289a96023a489f61ee4110b6f66a2cbb354da1469446716475edd.png","take":1,"generator":"chatgpt/gpt-image-2","source":"1672x941","enlarged":1.15,"credits":"assets/CREDITS.md","sheet":"out/sheets/clac-looks-67f3325a.png","seconds":23.534,"warnings":[]}`,
    "",
    '$ corte generate image "$looks" --ref ../../../examples/rollo/assets/ref/clac.png --output assets/clac-looks.png --dry-run',
    "Would make 0 of 1 picture with chatgpt/gpt-image-2 (sent to OpenAI, on the ChatGPT plan Codex is signed in to); the rest are kept from before.",
    "  assets/clac-looks.png · 1920x1080 (asked as 16:9) · take 1 · kept, nothing to send",
  ),
} as const

/** Every film the page shows. */
export const films: ReadonlyArray<Film> = [
  loop.film,
  ...sections.flatMap((section) => section.beats.flatMap((beat) => (beat.left?._tag === "Film" ? [beat.left] : []))),
]

/** Every line the page shows changed, before and after, for the build to highlight. */
export const changes: ReadonlyArray<string> = [
  loop.fix,
  ...sections.flatMap((section) => section.beats.flatMap((beat) => (beat.left?._tag === "Change" ? [beat.left] : []))),
].flatMap((change) => [change.was, change.is])
