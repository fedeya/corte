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

const snippet = (language: "ts" | "tsx" | "html" | "wgsl" | "json" | "sh", code: string) => ({ language, code })
export type Example = ReturnType<typeof snippet>

const engines = {
  remotion: {
    version: "4.0.549",
    date: "2026-12-07",
    tag: "https://github.com/remotion-dev/remotion/tree/v4.0.549",
    advantage: "Live previews in a React app",
    tradeoff: "Derive cuts from audio length",
    summary:
      "Use corte when a camera move, a caption and a sound need to follow the same cue. Use Remotion Player when customers need to edit a title and see the result live.",
    question: "Does a dissolve change the running time?",
    answer:
      "Two 60-frame shots with a 12-frame fade still take 120 frames in corte. Remotion’s `TransitionSeries.Transition` overlaps the sequences, so they occupy 108 frames. Its `Overlay` preserves timing for effects like flashes.",
    evidence: `${remotion}/transitions/transitionseries`,
    source: "/compare/Launch.tsx.txt",
    file: "Launch.tsx",
    timing:
      "Remotion uses the recorded duration to place two React sequences. Derive the cut from metadata to automate a batch.",
    timingExample: snippet("tsx", "const cut = Math.floor(2.536125 * fps) + 1\nconst engineStart = cut - 27"),
    audio:
      "This Remotion edit raises the music over eight frames. Use a volume function for direct control of the curve.",
    mix: snippet(
      "tsx",
      'interpolate(frame, [cut, cut + 8], [0.12, 0.34], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })',
    ),
    review:
      "Render frame 77 as a still. On the downloadable Remotion edit, FFmpeg measured −14.7 LUFS integrated and −1.6 dBTP true peak.",
    inspect: snippet(
      "sh",
      "bunx remotion still Launch.tsx Launch cut.png --frame=77\nffmpeg -hide_banner -i remotion.mp4 -vn -af ebur128=peak=true -f null -",
    ),
    commands: snippet(
      "sh",
      `bun init -y
bun add remotion@4.0.549 @remotion/cli@4.0.549 react@19.3.1 react-dom@19.3.1
unzip launch-media.zip -d public
bunx remotion render Launch.tsx Launch launch.mp4`,
    ),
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
    advantage: "Visual keyframes for HTML",
    tradeoff: "Retime clips after voice edits",
    summary:
      "Use corte to apply the same dialogue-driven mix across a series. Use HyperFrames Studio when an editor wants to adjust keyframes and volume curves by hand.",
    question: "What if a voice take gets longer?",
    answer:
      "In corte, a shot can wait for the new take to finish and move the next cut automatically. In HyperFrames, preview a clip move with `timeline move --plan` before applying it.",
    evidence: cli,
    source: "/compare/launch.html.txt",
    file: "index.html",
    timing: "HyperFrames stores the two start times in HTML. Studio lets an editor move the clips visually.",
    timingExample: snippet(
      "html",
      '<video id="tunnel" class="clip" data-start="2.566667" data-duration="3" data-track-index="0" src="Tunnel.mp4" muted playsinline></video>\n<audio id="engine" data-start="1.666667" data-duration="2" data-track-index="2" data-volume="0.35" src="engine.wav"></audio>',
    ),
    audio:
      "This HyperFrames edit uses volume keyframes. Studio also offers voiceover carving and a visual curve editor.",
    mix: snippet(
      "json",
      '{"target":"volume","points":[{"t":0,"v":0.353},{"t":2.566667,"v":0.353},{"t":2.833333,"v":1}]}',
    ),
    review:
      "Preview a clip move before applying it. On the downloadable HyperFrames edit, hyperframes audio measured −14.7 LUFS integrated and −1.6 dBTP true peak.",
    inspect: snippet(
      "sh",
      "bunx hyperframes timeline --json\nbunx hyperframes timeline move '#engine' +0.1 --plan\nbunx hyperframes audio hyperframes.mp4 --json",
    ),
    commands: snippet(
      "sh",
      `bun init -y
bun add hyperframes@0.10.42
unzip launch-media.zip
bunx hyperframes render . --fps 30 -o launch.mp4`,
    ),
    links: [
      { label: "HyperFrames skills and rendering", href: `${hyperframes}/README.md` },
      { label: "Volume automation", href: `${hyperframes}/docs/reference/audio-effects.mdx` },
      { label: "Studio audio effects", href: `${hyperframes}/docs/studio/audio-effects.mdx` },
      { label: "CLI reference", href: cli },
    ],
  },
}

// Each verdict applies to the task in the first column, not to the engine overall.
const rows = [
  {
    topic: "Build the 3D flyby",
    fit: "both",
    corte: "Light the ships in Space. A shader reads depth and normals to trace their edges.",
    source: "pixels-and-3d",
    remotion: ["Animate the camera in ThreeCanvas from the current video frame.", `${remotion}/three-canvas`],
    hyperframes: ["Drive a Three.js scene from the HTML timeline with a frame adapter.", `${hyperframes}/README.md`],
  },
  {
    topic: "Check the camera angle",
    report: "/compare/camera.json",
    fit: "corte",
    corte: "An agent can read the field of view from the scene JSON. Frame 313 uses 46°.",
    source: "rendering",
    remotion: ["Test the camera props you pass to ThreeCanvas at that frame.", `${remotion}/three-canvas`],
    hyperframes: [
      "Expose the camera settings from your Three.js scene for the agent.",
      "https://threejs.org/docs/pages/PerspectiveCamera.html",
    ],
  },
  {
    topic: "Extend the pilot’s line",
    report: "/compare/long.json",
    fit: "corte",
    corte: "The cut and turbine move together, here by 37 frames.",
    source: "films",
    remotion: ["Compute both start frames from the new recording’s duration.", `${remotion}/calculate-metadata`],
    hyperframes: ["Move both clips or generate new start times.", cli],
  },
  {
    topic: "Keep the pilot audible",
    fit: { remotion: "corte", hyperframes: "both" },
    corte: "Dialogue ducking lowers the score and engines during speech.",
    source: "audio-and-captions",
    remotion: ["Time each dip with a volume function.", `${remotion}/audio/volume`],
    hyperframes: [
      "Use voiceover carving or draw a volume curve in Studio.",
      `${hyperframes}/docs/studio/audio-effects.mdx`,
    ],
  },
  {
    topic: "Caption a recording",
    fit: "other",
    corte: "Scripts get automatic captions. Recordings need timed text.",
    source: "audio-and-captions",
    remotion: ["Transcribe locally or import SRT or VTT.", `${remotion}/captions`],
    hyperframes: ["Transcribe to word timestamps and export SRT or VTT.", cli],
  },
  {
    topic: "Check the final mix",
    fit: { remotion: "corte", hyperframes: "both" },
    corte: "Read loudness and true peak from the MP4 with corte listen.",
    source: "rendering",
    remotion: [
      "Run a separate meter on the export. We used FFmpeg’s ebur128.",
      "https://ffmpeg.org/ffmpeg-filters.html#ebur128-1",
    ],
    hyperframes: ["Read both measurements and clipping counts with hyperframes audio.", cli],
  },
  {
    topic: "Render the revised cut",
    report: "/compare/revision.json",
    fit: "both",
    corte: "The native renderer reused 90 encoded frames and remixed the audio.",
    source: "rendering",
    remotion: [
      "We sequenced the two clips in React and rendered with Chrome. Lambda is also available.",
      `${remotion}/lambda`,
    ],
    hyperframes: ["We retimed two HTML clips. Chrome captured the frames for FFmpeg.", `${hyperframes}/README.md`],
  },
  {
    topic: "Preview edits live",
    fit: "other",
    corte: "Save TypeScript changes to refresh the preview.",
    source: "rendering",
    remotion: ["Let a viewer change the pilot’s name in a React app with Player.", `${remotion}/player`],
    hyperframes: ["Drag the cut and adjust keyframes in Studio.", `${hyperframes}/docs/studio/audio-effects.mdx`],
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
    example: snippet("wgsl", "let lambert=max(0.,dot(normal,normalize(vec3f(-.55,.72,.52))));"),
  },
  {
    id: "lighting",
    label: "Lighting",
    text: "The painted hull reflects two point lights. The engine cores are bright, but the glow is still off.",
    example: snippet(
      "ts",
      'g.pointLight.position([1.5, 2.8, 1.2]).style({ color: "#b6ddff", intensity: 6, range: 10 })',
    ),
  },
  {
    id: "depth",
    label: "Depth",
    text: "Orange marks the ships nearest the camera. Blue rings recede down the tunnel.",
    example: snippet("wgsl", "let near=1.-smoothstep(3.,38.,z.distance);"),
  },
  {
    id: "normals",
    label: "Normals",
    text: "Color encodes which way each surface faces. A sharp color change reveals an edge.",
    example: snippet("wgsl", "let normal=normalAt(uv);"),
  },
  {
    id: "final",
    label: "Final",
    text: "Bloom spreads the engine light. A lens shader adds horizontal streaks and darkens the corners.",
    example: snippet("ts", 'bloom: { strength: pass === "final" ? 0.21 : 0, threshold: 1, radius: 19 }'),
  },
  {
    id: "fly",
    label: "Sound",
    text: "Play the flyby. The turbine pitch drops as each ship passes the camera over a 120 BPM score.",
    example: snippet("ts", "yield* Sound.play(pass, { offset: `${hit - 0.86} seconds`, gain: 0.35 })"),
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
  cue: snippet(
    "ts",
    'yield* Sound.play(launch, { sync: "closest", gain: 0.35 })\nyield* Film.shot(Tunnel, { length: "3 seconds" })',
  ),
  timing:
    "corte waits for the voice, then cuts on the next frame. The turbine starts 900 ms earlier so its closest pass lands on the cut.",
  audio:
    "Both mixes use the same recording and input levels. Listen for the music and engine to drop under the pilot’s voice.",
  duck: snippet("ts", 'Futz.underDialogue({ threshold: -30, ratio: 4, release: "240 millis" })'),
  verify: snippet(
    "sh",
    `bun run corte inspect Perihelion.ts --at 313 --json
bun run corte timeline Perihelion.ts --input '{"take":"long"}' --json
bun run corte listen long.mp4 --json`,
  ),
  inspect:
    "At frame 313 of the full race, the camera has a 46° field of view. In the revised edit the engine starts at frame 50. Add 27 frames to reach the cut at 77. The exported mix measured −14.1 LUFS integrated and −1.6 dBTP true peak.",
  reuse:
    "In our second incremental render, corte reused two encoded segments covering all 90 tunnel frames. It mixed the audio again. Cache contents affect reuse.",
  proof: [
    { label: "Frame 313 camera", href: "/compare/camera.json" },
    { label: "Original timeline", href: "/compare/short.json" },
    { label: "Revised timeline", href: "/compare/long.json" },
    { label: "Render report excerpt", href: "/compare/revision.json" },
  ],
  method:
    "corte rendered both camera angles. Remotion and HyperFrames each assembled the revised edit from those two clips and three audio tracks. All three cut at frame 77 at 30 fps. We did not benchmark speed, quality or cost.",
  delivery: "The web copies use H.264. We raised the two browser renders by 7.4 dB for playback.",
  commands: snippet(
    "sh",
    `${checkout}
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
  ),
}

export const comparisonSnippets = [
  ...layers.map((layer) => layer.example),
  race.cue,
  race.duck,
  race.verify,
  race.commands,
  ...Object.values(engines).flatMap((engine) => [engine.timingExample, engine.mix, engine.inspect, engine.commands]),
]

export const comparison = (engine: Competitor) => {
  const other = engines[engine]
  const name = engineNames[engine]
  const title = comparisonTitle(engine)
  const path = SiteRoute.print(SiteRoute.Compare({ params: { engine } }))
  return {
    ...other,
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
      fit: typeof row.fit === "string" ? row.fit : row.fit[engine],
      corte: row.corte,
      source: guide(row.source),
      report: "report" in row ? row.report : undefined,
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
