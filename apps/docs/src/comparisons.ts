import { comparisonTitle, engineNames } from "./pageTitles.ts"
import { type Competitor, SiteRoute } from "./routes.ts"

// A dated comparison. Keep the evidence pinned even when the live guides move on.
export const reviewed = "2026-12-13"
const revision = "0e06d11860de456a3ea3f838bb4d9524fe1f2c52"
const repo = "https://github.com/fedeya/corte"
const guide = (slug: string) => `${repo}/blob/${revision}/apps/docs/src/content/${slug}.md`
export const corteVersion = "0.2.0"
export const buildNote = "corte 0.2.0 is a preview built from source. The examples use the pinned revision below."
const remotion = "https://www.remotion.dev/docs"
const hyperframes = "https://github.com/heygen-com/hyperframes/blob/v0.10.42"
const cli = `${hyperframes}/docs/packages/cli.mdx`

const engines = {
  remotion: {
    version: "4.0.549",
    date: "2026-12-07",
    tag: "https://github.com/remotion-dev/remotion/tree/v4.0.549",
    choices: [
      "Choose corte when an agent needs to inspect both frames and audio.",
      "Choose Remotion for interactive video in a React app.",
    ],
    decision:
      "Use corte when a camera move, a caption and a sound need to follow the same cue. Use Remotion Player when customers need to edit a title and see the result live.",
    question: "Does a dissolve change the running time?",
    answer:
      "Two 60-frame shots with a 12-frame fade still take 120 frames in corte. Remotion’s `TransitionSeries.Transition` overlaps the sequences, so they occupy 108 frames. Its `Overlay` preserves timing for effects like flashes.",
    evidence: `${remotion}/transitions/transitionseries`,
    source: "/compare/Launch.tsx.txt",
    file: "Launch.tsx",
    timing:
      "Remotion uses the recorded duration to place two React sequences. Derive the cut from metadata to automate a batch.",
    code: "const cut = Math.floor(2.536125 * fps) + 1\nconst engineStart = cut - 27",
    audio:
      "This Remotion edit raises the music over eight frames. Use a volume function for direct control of the curve.",
    mix: 'interpolate(frame, [cut, cut + 8], [0.12, 0.34], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })',
    review: "In Remotion, render the cut as a still and use the same frame number in a React test.",
    inspect: "bunx remotion still Launch.tsx Launch cut.png --frame=77",
    commands: `bun init -y
bun add remotion@4.0.549 @remotion/cli@4.0.549 react@19.3.1 react-dom@19.3.1
unzip launch-media.zip -d public
bunx remotion render Launch.tsx Launch launch.mp4`,
    links: [
      { label: "Sequences", href: `${remotion}/sequence` },
      { label: "Dynamic duration", href: `${remotion}/calculate-metadata` },
      { label: "Remotion Player", href: `${remotion}/player` },
      { label: "Remotion Lambda", href: `${remotion}/lambda` },
      { label: "Client-side rendering", href: `${remotion}/client-side-rendering` },
      { label: "CLI reference", href: `${remotion}/cli` },
    ],
  },
  hyperframes: {
    version: "0.10.42",
    date: "2026-12-13",
    tag: "https://github.com/heygen-com/hyperframes/tree/v0.10.42",
    choices: [
      "Choose corte for narrated films with precise sound cues and native 3D.",
      "Choose HyperFrames to animate HTML and edit keyframes visually.",
    ],
    decision:
      "Use corte to apply the same dialogue-driven mix across a series. Use HyperFrames Studio when an editor wants to adjust keyframes and volume curves by hand.",
    question: "What if a voice take gets longer?",
    answer:
      "In corte, a shot can wait for the new take to finish and move the next cut automatically. In HyperFrames, preview a clip move with `timeline move --plan` before applying it.",
    evidence: cli,
    source: "/compare/launch.html.txt",
    file: "index.html",
    timing: "HyperFrames stores the two start times in HTML. Studio lets an editor move the clips visually.",
    code: 'id="tunnel" class="clip" data-start="2.566667"\nid="engine" data-start="1.666667"',
    audio:
      "This HyperFrames edit uses volume keyframes. Studio also offers voiceover carving and a visual curve editor.",
    mix: '{"target":"volume","points":[{"t":0,"v":0.353},{"t":2.566667,"v":0.353},{"t":2.833333,"v":1}]}',
    review: "In HyperFrames, inspect track times as JSON or preview an edit with a dry run.",
    inspect: "bunx hyperframes timeline --json\nbunx hyperframes timeline move '#engine' +0.1 --plan",
    commands: `bun init -y
bun add hyperframes@0.10.42
unzip launch-media.zip
bunx hyperframes render . --fps 30 -o launch.mp4`,
    links: [
      { label: "HyperFrames skills and rendering", href: `${hyperframes}/README.md` },
      { label: "Volume automation", href: `${hyperframes}/docs/reference/audio-effects.mdx` },
      { label: "Studio audio effects", href: `${hyperframes}/docs/studio/audio-effects.mdx` },
      { label: "CLI reference", href: cli },
    ],
  },
}

const rows = [
  {
    topic: "Timing",
    corte: "A TypeScript timeline shares cues across shots, voices and music.",
    source: "films",
    remotion: ["React components read a local frame number inside each Sequence.", `${remotion}/sequence`],
    hyperframes: [
      "HTML tracks set clip timing and GSAP controls the motion.",
      `${hyperframes}/docs/guides/gsap-animation.mdx`,
    ],
  },
  {
    topic: "3D",
    corte: "Compose cameras, lights and volumetric fog in typed 3D views.",
    source: "pixels-and-3d",
    remotion: ["Reuse Three.js scenes and materials with React Three Fiber.", `${remotion}/three`],
    hyperframes: ["Combine Three.js with SVG, CSS and Lottie on one page.", `${hyperframes}/README.md`],
  },
  {
    topic: "Mixing",
    corte: "Trigger compression on the music bus directly from dialogue.",
    source: "audio-and-captions",
    remotion: ["Animate clip volume with a function of the current frame.", `${remotion}/audio/volume`],
    hyperframes: [
      "Automate track effects or carve space for speech in music.",
      `${hyperframes}/docs/studio/audio-effects.mdx`,
    ],
  },
  {
    topic: "Captions",
    corte: "Generate speech locally and use each line’s timing for subtitles.",
    source: "audio-and-captions",
    remotion: ["Import or transcribe captions and style them in React.", `${remotion}/captions`],
    hyperframes: ["Transcribe footage to word timestamps and export SRT or VTT.", cli],
  },
  {
    topic: "Agent review",
    corte: "Read scene geometry, motion paths and mix levels as JSON.",
    source: "rendering",
    remotion: ["Use agent skills to render stills or review frames in Studio.", `${remotion}/agents/skills`],
    hyperframes: ["Check layout, motion and contrast in Chrome and compare snapshots.", cli],
  },
  {
    topic: "Rendering",
    corte: "Bun runs the film, Skia draws frames and FFmpeg encodes without Chrome.",
    source: "rendering",
    remotion: ["Render locally in Chrome, in the browser or on AWS Lambda.", `${remotion}/options/browser-executable`],
    hyperframes: ["Headless Chrome captures the page and FFmpeg encodes the video.", `${hyperframes}/README.md`],
  },
  {
    topic: "Revisions",
    corte: "Check one shot and reuse unchanged frames and encoded segments.",
    source: "rendering",
    remotion: ["Preview changes in Player or render a frame range.", `${remotion}/cli/render`],
    hyperframes: ["Edit clips visually and render just the affected seconds.", cli],
  },
] as const

const checkout = `git clone https://github.com/fedeya/corte.git
cd corte
git checkout ${revision}
bun install --frozen-lockfile
bun run build:native`

export const layers = [
  {
    id: "geometry",
    label: "Geometry",
    text: "A clay view strips away the paint. Look for the fins against the rings.",
    code: "let lambert=max(0.,dot(normal,normalize(vec3f(-.55,.72,.52))));",
  },
  {
    id: "lighting",
    label: "Lighting",
    text: "The painted hull reflects two point lights. The engine cores are bright, but the glow is still off.",
    code: 'g.pointLight.position([1.5, 2.8, 1.2]).style({ color: "#b6ddff", intensity: 6, range: 10 })',
  },
  {
    id: "depth",
    label: "Depth",
    text: "Orange marks the ships nearest the camera. Blue rings recede down the tunnel.",
    code: "let near=1.-smoothstep(3.,38.,z.distance);",
  },
  {
    id: "normals",
    label: "Normals",
    text: "Color encodes which way each surface faces. A sharp color change reveals an edge.",
    code: "let normal=normalAt(uv);",
  },
  {
    id: "final",
    label: "Final",
    text: "Bloom spreads the engine light. A lens shader adds horizontal streaks and darkens the corners.",
    code: 'bloom: { strength: pass === "final" ? 0.21 : 0, threshold: 1, radius: 19 }',
  },
  {
    id: "fly",
    label: "Sound",
    text: "Play the flyby. The turbine pitch drops as each ship passes the camera over a 120 BPM score.",
    code: "yield* Sound.play(pass, { offset: `${hit - 0.86} seconds`, gain: 0.35 })",
  },
] as const
export const takes = [
  { id: "short", label: "Original", line: "Clear to launch.", cut: 40, engine: 13 },
  { id: "long", label: "Revised", line: "Gate is open. You are clear to launch.", cut: 77, engine: 50 },
] as const

export const race = {
  title: "Inside the tunnel",
  intro: "Explore frame 313 of the blue ship’s run. Select Sound to play the three-second flyby.",
  edit: "Change the pilot’s line",
  change:
    "Both posters show frame 50. The longer call keeps the camera on the cockpit and moves the cut and turbine 37 frames later. Only the script changed.",
  cue: 'yield* Sound.play(launch, { sync: "closest", gain: 0.35 })\nyield* Film.shot(Tunnel, { length: "3 seconds" })',
  timing:
    "corte waits for the voice, then cuts on the next frame. The turbine starts 900 ms earlier so its closest pass lands on the cut.",
  audio:
    "Both mixes use the same recording and input levels. Listen for the music and engine to drop under the pilot’s voice.",
  duck: 'Futz.underDialogue({ threshold: -30, ratio: 4, release: "240 millis" })',
  verify: `bun run corte timeline Perihelion.ts --input '{"take":"long"}' --json
bun run corte listen long.mp4 --json`,
  inspect:
    "In the revised timeline the engine starts at frame 50. Add 27 frames to reach the cut at 77. The exported mix measured −14.1 LUFS integrated and −1.6 dBTP true peak.",
  reuse:
    "In our second incremental render, corte reused two encoded segments covering all 90 tunnel frames. It mixed the audio again. Cache contents affect reuse.",
  proof: [
    { label: "Original timeline", href: "/compare/short.json" },
    { label: "Revised timeline", href: "/compare/long.json" },
    { label: "Render report excerpt", href: "/compare/revision.json" },
  ],
  method:
    "corte rendered both camera angles. Remotion and HyperFrames each assembled the revised edit from those two clips and three audio tracks. All three cut at frame 77 at 30 fps. We did not benchmark speed, quality or cost.",
  delivery: "The web copies use H.264. We raised the two browser renders by 7.4 dB for playback.",
  commands: `${checkout}
# Save Perihelion.ts here. The local voice requires Kokoro.
bun run corte install speech kokoro
bun run corte frame Perihelion.ts --input '{"pass":"depth"}' --at 313 --output depth.jpg
bun run corte inspect Perihelion.ts --at 313 --json
bun run corte render Perihelion.ts --range 285:375 --output fly.mp4
for take in short long; do
  input="{\\"take\\":\\"$take\\"}"
  bun run corte timeline Perihelion.ts --input "$input" --json
  bun run corte render Perihelion.ts --input "$input" --incremental --loudness -14 --output "$take.mp4" --json
done
bun run corte listen long.mp4 --json`,
}

export const comparison = (engine: Competitor) => {
  const other = engines[engine]
  const name = engineNames[engine]
  const title = comparisonTitle(engine)
  const path = SiteRoute.print(SiteRoute.Compare({ params: { engine } }))
  return {
    ...other,
    summary: other.choices.join(" "),
    name,
    title,
    reviewed,
    corteVersion,
    path,
    film: {
      movie: `/compare/perihelion-${engine}.mp4`,
      poster: `/compare/perihelion-${engine}.jpg`,
      source: "/compare/Perihelion.ts",
      captions: `/compare/perihelion-${engine}.vtt`,
      description:
        engine === "remotion"
          ? "Two spacecraft race through orbit. Compare scene and audio inspection in corte with live React previews in Remotion Player."
          : "Two spacecraft race through orbit. Compare scene and audio inspection in corte with visual keyframe editing in HyperFrames Studio.",
    },
    movie: `/compare/${engine}.mp4`,
    rows: rows.map((row) => ({
      topic: row.topic,
      corte: row.corte,
      source: guide(row.source),
      other: row[engine][0],
      evidence: row[engine][1],
    })),
    sources: [
      { label: `corte ${corteVersion} · ${revision.slice(0, 8)}`, href: `${repo}/tree/${revision}` },
      { label: `${name} ${other.version} · ${other.date}`, href: other.tag },
      ...other.links,
    ],
  }
}
export type Comparison = ReturnType<typeof comparison>
