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

const chooseCorte = "you want camera cuts, captions and sound to follow changes in narration."

const engines = {
  remotion: {
    version: "4.0.549",
    date: "2026-12-07",
    tag: "https://github.com/remotion-dev/remotion/tree/v4.0.549",
    choice: "your customers need to edit and preview videos in a React app.",
    source: "/compare/Launch.tsx.txt",
    file: "Launch.tsx",
    timing: "The recording lasts 2.536125 seconds. At 30 fps, the sound starts 27 frames before the cut.",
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
    choice: "you want to animate HTML and fine-tune the timing in a visual editor.",
    source: "/compare/launch.html.txt",
    file: "index.html",
    timing: "The two start times are in seconds. The engine starts at 1.67 s and the tunnel appears at 2.57 s.",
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

// Only task-specific recommendations get arrows. Authoring and rendering are choices of stack.
const rows = [
  {
    topic: "What you write",
    fit: "either",
    corte: "Shots, dialogue and sound cues in TypeScript.",
    source: "films",
    remotion: ["React components driven by the frame number.", `${remotion}/the-fundamentals`],
    hyperframes: ["An HTML page with timed clips, CSS and JavaScript.", `${hyperframes}/README.md`],
  },
  {
    topic: "3D scenes",
    fit: "either",
    corte: "Built-in cameras, lights and shaders with access to depth and surface normals.",
    source: "pixels-and-3d",
    remotion: ["ThreeCanvas syncs a React Three Fiber scene to the video.", `${remotion}/three-canvas`],
    hyperframes: ["Connect a Three.js scene to the HTML timeline.", `${hyperframes}/README.md`],
  },
  {
    topic: "Changing a voiceover",
    fit: "corte",
    corte: "Wait for a line to end. Later shots and sounds move with it.",
    source: "films",
    remotion: ["Calculate sequence start frames from the new audio duration.", `${remotion}/calculate-metadata`],
    hyperframes: ["Move clips in Studio or generate new start times.", cli],
  },
  {
    topic: "Music under speech",
    fit: { remotion: "corte", hyperframes: "either" },
    corte: "Dialogue can lower the music automatically.",
    source: "audio-and-captions",
    remotion: ["Set the volume per frame with a function.", `${remotion}/audio/volume`],
    hyperframes: [
      "Use voiceover carving or draw a volume curve in Studio.",
      `${hyperframes}/docs/studio/audio-effects.mdx`,
    ],
  },
  {
    topic: "Captioning existing footage",
    fit: "other",
    corte: "Supply timed text for recordings. Scripted lines get captions automatically.",
    source: "audio-and-captions",
    remotion: ["Transcribe locally or import SRT or VTT subtitles.", `${remotion}/captions`],
    hyperframes: ["Transcribe with word timings and export SRT or VTT.", cli],
  },
  {
    topic: "Agent checks",
    fit: "either",
    corte: "Read camera settings, shot times and audio levels as JSON.",
    source: "rendering",
    remotion: ["Render stills and compare selected frames with the brief.", `${remotion}/agents/skills`],
    hyperframes: ["Check layout, clip timing and loudness from the CLI.", cli],
  },
  {
    topic: { remotion: "In-app editing", hyperframes: "Visual editing" },
    fit: "other",
    corte: {
      remotion: "The preview runs locally. Build your own in-app controls.",
      hyperframes: "Edit shot timing in TypeScript. Save to preview.",
    },
    source: "rendering",
    remotion: ["Embed Player to preview changes as customers type.", `${remotion}/player`],
    hyperframes: ["Drag clips and adjust keyframes in Studio.", `${hyperframes}/docs/studio/audio-effects.mdx`],
  },
  {
    topic: "Rendering",
    fit: "either",
    corte: "Native Skia and FFmpeg. Reuse unchanged segments on the next render.",
    source: "rendering",
    remotion: ["Render in Chrome locally or distribute frames across AWS Lambda.", `${remotion}/lambda`],
    hyperframes: [
      "Capture the page in Chrome and encode with FFmpeg locally or in the cloud.",
      `${hyperframes}/docs/guides/rendering.mdx`,
    ],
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
  title: "How corte built the flyby",
  intro: "Switch views of frame 313 to see what the lights and shaders add. Select Sound to hear the flyby.",
  edit: "What if the voiceover changes?",
  change:
    "Both clips are from corte. A longer line moves the camera cut and engine sound 37 frames later. The stills show frame 50.",
  cue: snippet(
    "ts",
    `const call = yield* Pilot.say(calls[take])
// Open on the first frame boundary after the call.
yield* Film.until(Moment.fromFrameUnsafe(Moment.toFrame(call.end, fps) + 1, fps))`,
  ),
  timing:
    "The voice returns its end time. We cut on the next frame. The engine sound starts 0.9 seconds before the cut.",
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
    "corte rendered the 3D footage. We compared editing the clips at 30 fps. We did not benchmark render speed, image quality or cost.",
  delivery: "The web copies use H.264. We raised the browser renders by 7.4 dB for playback.",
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
    chooseCorte,
    summary: `Choose corte if ${chooseCorte} Choose ${name} if ${other.choice}`,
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
    experiment: `We rebuilt the revised edit in ${name} with the same two clips and three audio tracks. Both cut at frame 77.`,
    rows: rows.map((row) => ({
      topic: typeof row.topic === "string" ? row.topic : row.topic[engine],
      fit: typeof row.fit === "string" ? row.fit : row.fit[engine],
      corte: typeof row.corte === "string" ? row.corte : row.corte[engine],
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
