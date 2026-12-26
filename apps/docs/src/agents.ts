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
import { agentsTitle } from "./pageTitles.ts"

export const page = {
  title: agentsTitle,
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
  /** Pieces of its lines to look at: each line that holds one is marked. */
  readonly marks: ReadonlyArray<string>
}
const film = (path: string, ...marks: ReadonlyArray<string>): Film => ({ _tag: "Film", path, marks })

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

/**
 * One thing the page shows, under a title and a sentence on what to look at: a film's code, a
 * change to one or a picture, beside what a command printed of it.
 */
export interface Beat {
  readonly title: string
  readonly note: string
  /** Without one, what was printed takes the width. */
  readonly left?: Film | Change | Still
  readonly right: Still | Terminal
  /** The command that made the picture in it, under that picture. */
  readonly made?: string
  /** Pieces of what was printed to look at, marked where they're printed. */
  readonly marks?: ReadonlyArray<string>
}

/** A section of the page: an intertitle, a sentence under it, and its beats. */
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
  /** What the reader should see in the first check: what's wrong, and what to do about it. */
  foundMarks: ["text_overflow", "shorten it, give it more room, or a minFontSize"],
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
    "Every frame builds, and draws only what the film declares",
  ),
  passedMarks: ["Every frame builds"],
} as const

export const sections: ReadonlyArray<Section> = [
  {
    id: "types",
    commands: "tsc",
    title: "Wrong before it runs",
    lede: "A film is TypeScript, so the type checker finds a mistake before anything renders. corte writes what to do into its types, so the error says it.",
    cameo: { pose: "mega-script", side: "right" },
    beats: [
      {
        title: "The error says what to write",
        note: "A position goes inside `at`. The type that `x` doesn't match is that sentence.",
        left: film("agents/wrong/Corner.ts", "x: 60, y: 260"),
        right: terminal(
          "$ tsc --noEmit",
          `Corner.ts(12,47): error TS2322: Type 'number' is not assignable to type '"a node's corner goes in at: .geometry({ at: { x, y }, width, height })"'.`,
        ),
        marks: ["a node's corner goes in at: .geometry({ at: { x, y }, width, height })"],
      },
      {
        title: "A voice no one provided",
        note: "Mega speaks, but the film doesn't say which voice he has. The missing property is named after the fix: `Film.provide`.",
        left: film("agents/wrong/Unvoiced.ts", "Mega.say("),
        right: terminal(
          "$ tsc --noEmit",
          `Unvoiced.ts(16,3): error TS2345: Argument of type 'Film<{ readonly [x: string]: never; }, SceneTreeError | LayoutError | ShotBetweenFramesError, Mega>' is not assignable to parameter of type 'Film<{ readonly [x: string]: never; }, SceneTreeError | LayoutError | ShotBetweenFramesError, Mega> & { readonly "Provide these with Film.provide": Mega; }'.`,
          `  Property '"Provide these with Film.provide"' is missing in type 'Film<{ readonly [x: string]: never; }, SceneTreeError | LayoutError | ShotBetweenFramesError, Mega>' but required in type '{ readonly "Provide these with Film.provide": Mega; }'.`,
        ),
        marks: ['"Provide these with Film.provide": Mega;'],
      },
    ],
  },
  {
    id: "check",
    commands: "corte check",
    title: "Every frame checked",
    lede: "Some mistakes only show once a frame is built. `corte check` builds every frame without drawing it: text that overflows, a colour it can't draw, a font no one loaded.",
    cameo: { pose: "mega-wind", side: "left" },
    beats: [
      {
        title: "A colour it can't draw",
        note: "The fill is missing the last digit of its alpha byte. TypeScript only sees a string. With `--json`, every command answers with one object an agent can read.",
        left: film("agents/wrong/Seethrough.ts", '"#1413118"'),
        right: terminal(
          "$ corte check Seethrough.ts --json | jq",
          "{",
          '  "ok": false,',
          '  "code": "check_failed",',
          `  "message": "1 thing to fix: declare what's named, fix the frames that fail, and make what overflows fit",`,
          '  "frames": 60,',
          '  "undeclared": [],',
          '  "broken": [',
          "    {",
          '      "firstFrame": 0,',
          '      "frames": 60,',
          '      "code": "scene_tree_error",',
          String.raw`      "message": "The view \"TaDa\" drew an invalid scene: Expected a CSS color such as #FF00DC, #FF00DC80, tomato, rgb(255 0 220 / 50%) or oklch(70% 0.15 200), got \"#1413118\"\n  at [\"root\"][\"fill\"]"`,
          "    }",
          "  ],",
          '  "picture": [],',
          '  "footage": []',
          "}",
        ),
        marks: ["Expected a CSS color", "#1413118"],
      },
    ],
  },
  {
    id: "see",
    commands: "corte frame · inspect · find",
    title: "What a frame shows",
    lede: "One frame, three ways: as a picture, as the boxes everything landed in, and as the words on it.",
    cameo: { pose: "clac-looks", side: "right" },
    beats: [
      {
        title: "Where each thing landed",
        note: "`corte inspect` gives every node's box at a frame and, for text, its size and whether it fits. `corte frame` saved the picture.",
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
        marks: ['"fits": true'],
      },
      {
        title: "Where a word is",
        note: "`corte find --text` reads a picture and gives each word's box. Before the loop's fix, “Megaphone” is wider than the marquee; after it, it fits.",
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
        marks: ["[556, 434, 1258, 560]", "[616, 363, 1178, 464]"],
      },
    ],
  },
  {
    id: "motion",
    commands: "corte motion · strip",
    title: "How it moves",
    lede: "One frame can't show motion. These follow a film over time.",
    cameo: { pose: "clac-hop", side: "left" },
    beats: [
      {
        title: "The path each thing takes",
        note: "`corte motion` follows views across frames: where each starts and ends, how far it goes and how fast. It draws the paths too, on the left.",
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
          "  path 0 in Easings: frames 0–62, from (440, 615) to (1760, 495), 1423 px, at most 1258 px/s",
          "Ease: 1 path, drawn in 63 samples",
          "  path 0 in Easings: frames 0–62, from (440, 895) to (1760, 895), 1320 px, at most 1947 px/s",
        ),
      },
      {
        title: "The whole film on one sheet",
        note: "`corte strip` lays frames from across the film side by side, each labelled with its frame.",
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
    lede: "An agent can't hear the mix, so corte lists what plays when, measures it, and writes down what it heard.",
    cameo: { pose: "clac-hears", side: "left" },
    beats: [
      {
        title: "What plays when",
        note: "`corte timeline` lists every line and every gap, in frames and in seconds.",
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
        ),
      },
      {
        title: "How loud, and what was heard",
        note: "`corte listen` measures the loudness, checks each voice stands out over the music, and transcribes it with Whisper, so a garbled line shows. This mix is too quiet.",
        right: terminal(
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
        marks: ["The mix is -22.5 LUFS; platforms play videos at about -14"],
      },
      {
        title: "The captions",
        note: "`corte captions` writes the lines as SRT or VTT, timed as they play.",
        right: terminal(
          "$ corte captions Sound.ts --output sound.srt",
          "$ cat sound.srt",
          "1",
          "00:00:00,000 --> 00:00:01,700",
          "MEGA: Cut! What is this mess?",
          "",
          "2",
          "00:00:01,700 --> 00:00:02,867",
          "CLAC: That's a wrap.",
        ),
      },
    ],
  },
  {
    id: "snapshots",
    commands: "corte snapshot",
    title: "Same as approved",
    lede: "Approve a few frames once. After any edit, corte says whether they still look the same.",
    cameo: { pose: "clac-photos", side: "right" },
    beats: [
      {
        title: "Approve, edit, check",
        note: "`snapshot save` keeps three frames. The edit darkens Mega's stage, and `snapshot check` finds the two frames it changed, how much and where.",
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
        marks: ["2 of 3 approved frames not as approved"],
      },
      {
        title: "The difference, as a picture",
        note: "For each changed frame: as approved, as it is now, and in red the pixels that changed.",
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
    lede: "A render says where its time went, and the video it made can be searched like a frame.",
    cameo: { pose: "clac-stopwatch", side: "left" },
    beats: [
      {
        title: "Where the time went",
        note: "Each shot's speed, time a frame, memory and bitrate, then the slowest frame and the command that measures it alone.",
        right: terminal(
          "$ corte render Editing.ts --output editing.mp4",
          "Rendering 120 frames · 1280×720 at 30 fps · 16 at once",
          "FFmpeg is finishing the file",
          "Prepare 0.033s · scene 0.043s · raster 1.284s",
          "Preparing: modules 17ms · film 11ms · timeline 2.9ms · fonts 1.6ms",
          "Clac  60 frames · 437.96 fps · scene 0.4ms + raster 9.8ms a frame (raster 9.0ms · svg 0.4ms) · 6.32 cores busy · 869 MiB · 191 kb/s",
          "Mega  60 frames · 1000 fps · scene 0.3ms + raster 11.6ms a frame (raster 11ms · svg 0.1ms) · 9.58 cores busy · 1066 MiB · 141 kb/s",
          "▲ Frame 0, the slowest of Clac, takes 5.3ms alone: building 0.2ms, drawing 5.1ms (raster 5.0ms). Measure it again after a change",
          "  → corte frame Editing.ts --at 0 --output frame.png --measure",
        ),
        marks: ["Frame 0, the slowest of Clac"],
      },
      {
        title: "When the picture changes, and when a word shows",
        note: "`corte find` on the finished video: Mega's shot opens over frames 49–71, and his name is on screen from 2.1 s to the end.",
        left: still(
          "/features/tabs/editing.webp",
          "Frame 63 of Editing.ts: Mega's shot opening over Clac's in an iris",
        ),
        made: "corte frame Editing.ts --at 63",
        right: terminal(
          "$ corte find editing.mp4 --changes",
          "editing.mp4 · video, 1280×720, 4.000 seconds, 120 frames at 30 fps",
          "changes from 1.633333333 seconds to 2.400 seconds exclusive (frames 49–71, lastStart 2.366666667 seconds): 17.47% of the region, in [0, 0, 1280, 720], darker after",
          "",
          "$ corte find editing.mp4 --text Mega",
          "editing.mp4 · video, 1280×720, 4.000 seconds, 120 frames at 30 fps",
          '"Mega" from 2.100 seconds to 2.200 seconds (frames 63–65) at [81, 267, 602, 470], 100% sure',
          '"Mega" from 2.200 seconds to 4.000 seconds (frames 66–119) at [74, 265, 603, 472], 100% sure',
        ),
        marks: ["frames 49–71", "from 2.100 seconds"],
      },
    ],
  },
  {
    id: "skills",
    commands: "corte install skill · doctor · generate",
    title: "Your agent, set up",
    lede: "Teach an agent corte, see what this machine can do, and make the pictures a film needs. For an agent to read up on corte, point it at `corte.film/llms.txt`.",
    cameo: { pose: "mega-teach", side: "right" },
    beats: [
      {
        title: "Teach your agent",
        note: "`corte install skill` installs corte's skills for Claude Code, Codex, Cursor, opencode and others.",
        right: terminal(
          "$ corte install skill -a claude-code -y",
          "Installed corte in .claude/skills/corte, for claude-code",
          "Installed corte-director in .claude/skills/corte-director, for claude-code",
          `Ask your agent to "use the corte skill to make a video about …", or type /corte in Claude Code; corte-director, experimental, takes an idea from competing pilots to a film`,
        ),
      },
      {
        title: "What this machine has",
        note: "`corte doctor` lists each tool corte can use, what it's for, and how to get one that's missing.",
        right: terminal(
          "$ corte doctor",
          "corte doctor · darwin-arm64",
          "✓ ffmpeg                   9.0.2, with libx264 · rendering movies, reading video and sound",
          "✓ gpu                      corte-native-darwin-arm64 · 3D (Space)",
          "✓ voice:kokoro             Kokoro 82M · Speech.model",
          "✓ hearing                  Whisper small · corte listen's words",
          "✓ reading:pp-ocrv6-medium  PP-OCRv6 medium · corte find --text, recommended",
          "✗ generate:openai          no OPENAI_API_KEY · corte generate --with openai",
          "                           → export OPENAI_API_KEY=…",
          "✓ blender                  Blender 5.3.0 · making and converting 3D models",
        ),
        marks: ["no OPENAI_API_KEY"],
      },
      {
        title: "Make a picture",
        note: "Every Clac and Mega on this page came from `corte generate image`, with the cartoon's model sheet as the reference. `--dry-run` says what it would send.",
        right: terminal(
          '$ corte generate image "$looks" --ref ../../../examples/rollo/assets/ref/clac.png --output assets/clac-looks.png --json',
          "Making 1 picture with chatgpt/gpt-image-2 (sent to OpenAI, on the ChatGPT plan Codex is signed in to)…",
          `{"ok":true,"output":"assets/clac-looks.png","size":"1920x1080","generated":true,"from":"out/takes/da0406fda66289a96023a489f61ee4110b6f66a2cbb354da1469446716475edd.png","take":1,"generator":"chatgpt/gpt-image-2","source":"1672x941","enlarged":1.15,"credits":"assets/CREDITS.md","sheet":"out/sheets/clac-looks-67f3325a.png","seconds":23.534,"warnings":[]}`,
          "",
          '$ corte generate image "$looks" --ref ../../../examples/rollo/assets/ref/clac.png --output assets/clac-looks.png --dry-run',
          "Would make 0 of 1 picture with chatgpt/gpt-image-2 (sent to OpenAI, on the ChatGPT plan Codex is signed in to); the rest are kept from before.",
          "  assets/clac-looks.png · 1920x1080 (asked as 16:9) · take 1 · kept, nothing to send",
        ),
      },
    ],
  },
]

/** Every film the page shows. */
export const films: ReadonlyArray<Film> = [
  loop.film,
  ...sections.flatMap((section) => section.beats.flatMap((beat) => (beat.left?._tag === "Film" ? [beat.left] : []))),
]

/** Every output the page prints, with the pieces of it it marks, for the build to check they're there. */
export const printouts: ReadonlyArray<{ readonly terminal: Terminal; readonly marks: ReadonlyArray<string> }> = [
  { terminal: loop.found, marks: loop.foundMarks },
  { terminal: loop.passed, marks: loop.passedMarks },
  ...sections.flatMap((section) =>
    section.beats.flatMap((beat) =>
      beat.right._tag === "Terminal" ? [{ terminal: beat.right, marks: beat.marks ?? [] }] : [],
    ),
  ),
]

/** Every line the page shows changed, before and after, for the build to highlight. */
export const changes: ReadonlyArray<string> = [
  loop.fix,
  ...sections.flatMap((section) => section.beats.flatMap((beat) => (beat.left?._tag === "Change" ? [beat.left] : []))),
].flatMap((change) => [change.was, change.is])
