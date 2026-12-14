import { comparisonTitle, engineNames } from "./pageTitles.ts"
import { type Competitor, SiteRoute } from "./routes.ts"

// A dated comparison. Keep the evidence pinned even when the live guides move on.
export const reviewed = "2026-12-13"
const revision = "837c8208937e55c3638eacd8c351f1fb7be6f09a"
const raceRevision = "0e06d11860de456a3ea3f838bb4d9524fe1f2c52"
const repo = "https://github.com/fedeya/corte"
const guide = (slug: string) => `${repo}/blob/${revision}/apps/docs/src/content/${slug}.md`
export const corteVersion = "0.2.0"
export const buildNote =
  "corte 0.2.0 is a preview built from source. Each film links to its exact build. The published npm release at review time was 0.1.2."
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
    choice: "your product needs editable React templates, a live player or distributed rendering on AWS Lambda.",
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
    choice: "you want to animate HTML and let editors refine clips and keyframes on a visual timeline.",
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
      { label: "Three.js depth textures", href: "https://threejs.org/docs/pages/DepthTexture.html" },
      { label: "HyperFrames 3D example", href: `${hyperframes}/docs/guides/path-tracing.mdx` },
      { label: "HyperFrames skills and rendering", href: `${hyperframes}/README.md` },
      { label: "Volume automation", href: `${hyperframes}/docs/reference/audio-effects.mdx` },
      { label: "Studio audio effects", href: `${hyperframes}/docs/studio/audio-effects.mdx` },
      { label: "CLI reference", href: cli },
    ],
  },
}

const license = `${repo}/blob/${revision}/LICENSE`
const remotionLicense = "https://github.com/remotion-dev/remotion/blob/v4.0.549/LICENSE.md"
const hyperframesLicense = `${hyperframes}/LICENSE`
const soundGuide = guide("audio-and-captions")
const renderGuide = guide("rendering")
const skill = `${repo}/blob/${revision}/skills/corte/SKILL.md`
const director = `${repo}/blob/${revision}/skills/corte-director/SKILL.md`

// Arrows are recommendations for a task. The links describe how each tool does the work.
const rows = [
  {
    topic: "Authoring",
    fit: "either",
    corte: "TypeScript, Effect timelines and native 2D views in Effect UI.",
    source: guide("getting-started"),
    remotion: ["React components driven by the frame number.", `${remotion}/the-fundamentals`],
    hyperframes: ["HTML, CSS and JavaScript on a seekable timeline.", `${hyperframes}/README.md`],
  },
  {
    topic: "Directing 3D shots",
    fit: "corte",
    corte: "Built-in cameras, volumetric fog and GPU particles. Shaders can read depth and surface normals.",
    source: guide("pixels-and-3d"),
    remotion: ["Add React Three Fiber through ThreeCanvas and drive it by frame.", `${remotion}/three-canvas`],
    hyperframes: [
      "Build the scene in Three.js and sync it to the HTML timeline.",
      `${hyperframes}/docs/concepts/frame-adapters.mdx`,
    ],
  },
  {
    topic: "Timing a cut",
    fit: "corte",
    corte: "Schedule shots with typed moments, beats or the end of a spoken line.",
    source: guide("films"),
    remotion: ["Calculate start frames from the audio duration and frame rate.", `${remotion}/calculate-metadata`],
    hyperframes: ["Move clips in Studio or generate start times in seconds.", cli],
  },
  {
    topic: "Original sound design",
    fit: "corte",
    corte: "Synthesize a score or Foley effects in code. Sync a sound’s peak to a cut.",
    source: soundGuide,
    remotion: ["Use @remotion/sfx clips or generate and import your own audio.", `${remotion}/sfx`],
    hyperframes: [
      "Choose library effects or supply custom audio clips. Place them on the timeline.",
      `${hyperframes}/docs/prompting/media-and-audio.mdx`,
    ],
  },
  {
    topic: "Local narration",
    fit: { remotion: "corte", hyperframes: "either" },
    corte: "Run Kokoro, Kitten, Supertonic or Chatterbox locally after installing the model.",
    source: soundGuide,
    remotion: ["Generate speech with a TTS tool and play the result with Audio.", `${remotion}/media/audio`],
    hyperframes: ["Generate speech locally with Kokoro through the CLI.", cli],
  },
  {
    topic: "Mixing dialogue",
    fit: "either",
    corte: "Route by role and bus, add filters and duck music under speech.",
    source: soundGuide,
    remotion: ["Set a volume curve per component with a frame function.", `${remotion}/audio/volume`],
    hyperframes: [
      "Automate levels, group tracks and carve out space for speech in Studio.",
      `${hyperframes}/docs/studio/audio-effects.mdx`,
    ],
  },
  {
    topic: "Captioning footage",
    fit: "other",
    corte: "Scripted lines get captions. Recordings need timed text.",
    source: soundGuide,
    remotion: ["Transcribe locally or import SRT or VTT subtitles.", `${remotion}/captions`],
    hyperframes: ["Transcribe with word timings and export SRT or VTT.", cli],
  },
  {
    topic: "Agent workflows",
    fit: "either",
    corte: "A filmmaking skill and an experimental director skill for planning and review.",
    source: director,
    remotion: ["Skills for agents working with React video components.", `${remotion}/agents/skills`],
    hyperframes: ["Skills for creation, editing, asset sourcing and review.", `${hyperframes}/README.md`],
  },
  {
    topic: "Checking a film",
    fit: "either",
    corte: "Read the scene tree, mix levels, shot lengths and cut-to-beat timing as JSON.",
    source: renderGuide,
    remotion: ["Render selected frames as stills for an agent or a test to review.", `${remotion}/cli/still`],
    hyperframes: ["Audit layout, movement and contrast. Inspect audio and capture snapshots.", cli],
  },
  {
    topic: "Catching regressions",
    fit: "either",
    corte: "Compare approved frames by shot. Check a local export against its render record.",
    source: renderGuide,
    remotion: ["Render reference frames and compare them in your test suite.", `${remotion}/renderer/render-frames`],
    hyperframes: ["Compare renders for visual changes, missed cuts and audio offsets with diff.", cli],
  },
  {
    topic: "Rendering",
    fit: "either",
    corte: "Native Skia, wgpu for 3D and FFmpeg. No Chromium required.",
    source: renderGuide,
    remotion: ["Render in Chrome locally or distribute work with Remotion Lambda.", `${remotion}/lambda`],
    hyperframes: [
      "Capture in Chrome and encode with FFmpeg locally or in the cloud.",
      `${hyperframes}/docs/guides/rendering.mdx`,
    ],
  },
  {
    topic: "Revising a render",
    fit: "corte",
    corte: "Incremental rendering can reuse unchanged encoded segments across edits.",
    source: renderGuide,
    remotion: ["Select a frame range to render just the part you changed.", `${remotion}/options/frames`],
    hyperframes: ["Resume an interrupted render from checkpoints with the same project and settings.", cli],
  },
  {
    topic: { remotion: "In-app editing", hyperframes: "Visual editing" },
    fit: "other",
    corte: {
      remotion: "Preview locally. Build your own in-app controls.",
      hyperframes: "Edit shot timing in TypeScript. Save to preview.",
    },
    source: renderGuide,
    remotion: ["Use Studio to edit and embed Player for live previews in React.", `${remotion}/player`],
    hyperframes: ["Drag clips and adjust keyframes in Studio.", `${hyperframes}/docs/studio/audio-effects.mdx`],
  },
  {
    topic: "Commercial licensing",
    fit: { remotion: "corte", hyperframes: "either" },
    corte: "MIT. The engine has no headcount threshold or per-render fee.",
    source: license,
    remotion: [
      "Free for eligible users. For-profit companies with more than three employees need a Company License for commercial use.",
      remotionLicense,
    ],
    hyperframes: ["Apache 2.0 for the framework. Hosted services have separate terms.", hyperframesLicense],
  },
] as const

const chooseCorte = "your AI agent needs to direct a film, create its soundtrack and verify edits in one native engine."
const questions = (engine: Competitor) => [
  engine === "remotion"
    ? {
        question: "Is corte an open-source alternative to Remotion?",
        answer:
          "Yes. The MIT-licensed engine renders TypeScript films natively. React components need rewriting. Keep Remotion if your product relies on Remotion Player or Lambda.",
        href: license,
      }
    : {
        question: "Is corte better than HyperFrames for cinematic video?",
        answer:
          "Choose corte for a production built around 3D cameras, custom shaders and a synthesized soundtrack. Choose HyperFrames for HTML layouts and visual editing. Both can animate 3D. We did not rank image quality.",
        href: guide("pixels-and-3d"),
      },
  {
    question: "Can an AI coding agent create a complete video with corte?",
    answer:
      "Yes. In First Light, one TypeScript file generates a 3D city, directs 14 shots, synthesizes the score and uses Kokoro for narration. An agent can check the scene, audio levels and cut timing with the CLI.",
    href: skill,
  },
  {
    question: "Can corte render video without a browser?",
    answer:
      "Yes. Skia draws 2D frames, wgpu renders 3D scenes and FFmpeg encodes the movie. The optional browser preview is separate from export. 3D requires a compatible graphics device.",
    href: renderGuide,
  },
  {
    question: "Can corte generate music, sound effects and narration?",
    answer:
      "Yes. Sound.synth generates audio samples, Foley provides editable effects and Tempo schedules beats and bars. Speech models run locally after installation. Model and font licenses are separate from the engine’s MIT license.",
    href: soundGuide,
  },
  {
    question: "Which engine fits an AI video generation platform?",
    answer:
      engine === "remotion"
        ? "Use corte for a service that generates films and checks the scene, mix and render automatically. Use Remotion when customers edit React templates in a live player or you want its Lambda deployment tools."
        : "Use corte to generate and verify original scenes and sound on your own workers. Use HyperFrames if agents adapt existing web designs and editors need a visual timeline to finish the work.",
    href: engine === "remotion" ? `${remotion}/player` : `${hyperframes}/README.md`,
  },
]

const checkout = (commit: string) => `git clone https://github.com/fedeya/corte.git
cd corte
git checkout ${commit}
bun install --frozen-lockfile
bun run build:native`

export const firstLight = {
  title: "First Light",
  movie: "/compare/first-light.mp4",
  poster: "/compare/first-light.jpg",
  source: "/compare/FirstLight.ts",
  captions: "/compare/first-light.vtt",
  soundCues: "/compare/first-light-sounds.vtt",
  report: "/compare/first-light.json",
  description:
    "A point of light becomes a city. A director’s note changes a midnight train ride into the first departure at sunrise.",
  production:
    "One TypeScript file builds the city, moves the camera and scores 14 shots. The same beat drives the percussion and the lights along the boulevard. Kokoro voices the script locally.",
  revision:
    "At 00:35 the director asks for sunrise, the train first and a faster pace. Play 00:40–00:50 from each render. We wrote both edits in code.",
  edits: [
    {
      id: "night" as const,
      label: "First cut",
      tempo: 96,
      line: "Above the rooftops, the last train home.",
      shots: [
        { name: "Roof", seconds: 5 },
        { name: "Rail", seconds: 5 },
      ],
    },
    {
      id: "dawn" as const,
      label: "Director’s cut",
      tempo: 120,
      line: "The first train brings the morning.",
      shots: [
        { name: "Rail", seconds: 3 },
        { name: "Roof", seconds: 3 },
        { name: "Rise", seconds: 4 },
      ],
    },
  ],
  scene:
    "At frame 512, corte reports 96,000 particles from a GPU program called Stardust. The frame report records the inputs, particle count and output buffers.",
  sound:
    "A synthesized rail pass follows the train into its new slot. When the narrator speaks, the mix lowers the score and effects. The final master measured −14.0 LUFS and −1.5 dBTP.",
  verification:
    "With the same build, corte reused 1,080 of 1,440 encoded frames and remixed the audio. In an earlier draft, a package rebuild during rendering left zero reusable segments.",
  script: snippet(
    "ts",
    `const night = Effect.gen(function* () {
  yield* take("Roof", 8, 0, slow, "Above the rooftops, the last train home.")
  yield* take("Rail", 8)
})
const dawn = Effect.gen(function* () {
  yield* take("Rail", 6, 1, fast, "The first train brings the morning.")
  yield* take("Roof", 6, 1, fast)
  yield* take("Rise", 8, 1, fast)
})`,
  ),
  instructions:
    "Each take names a camera path and sets its length in beats. Then come light (0 for night, 1 for dawn), seconds per beat and an optional line. Six beats at 120 BPM give the train three seconds.",
  commands: snippet(
    "sh",
    `${checkout(revision)}
bun run build
# Save FirstLight.ts here. Use a new cache for the two renders.
export CORTE_CACHE="$PWD/.first-light"
bun run corte install speech kokoro
bun run corte check FirstLight.ts --json
bun run corte frame FirstLight.ts --at 512 --output orbit.jpg --json
bun run corte render FirstLight.ts --input '{"cut":"night"}' --incremental --concurrency 6 --crf 18 --max-bitrate 12M --loudness -14 --output night.mp4 --json
bun run corte rhythm FirstLight.ts night.mp4 --input '{"cut":"night"}' --json
bun run corte render FirstLight.ts --incremental --concurrency 6 --crf 18 --max-bitrate 12M --loudness -14 --output dawn.mp4 --json
bun run corte rhythm FirstLight.ts dawn.mp4 --json
bun run corte listen dawn.mp4 --json`,
  ),
}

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

export const turbine = {
  title: "Hear the turbine on its own",
  clip: "/compare/engine.wav",
  description:
    "The same file draws both ships, synthesizes a 120 BPM score and generates this pitch drop as the turbine passes the camera.",
  sync: snippet("ts", 'yield* Sound.play(launch, { sync: "closest", gain: 0.35 })'),
}

export const race = {
  title: "Inside the orbital race",
  intro: "Switch views of frame 313 to see what the lights and shaders add. Select Sound to hear the flyby.",
  edit: "What if the voiceover changes?",
  change:
    "For this experiment we used Perihelion, a separate 3D race rendered in corte. A longer line moves the camera cut and engine sound 37 frames later. The stills show frame 50.",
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
    "In one incremental render, corte reused all 90 encoded tunnel frames and remixed the audio. A warm cache can reuse more.",
  checksTitle: "What the agent caught in corte",
  checks: [
    {
      title: "Longer dialogue",
      result: "The cockpit frame changed. All three tunnel samples matched after the shot moved 37 frames later.",
    },
    {
      title: "A 100 ms animation shift",
      result:
        "Advancing the tunnel animation changed all three tunnel samples. The cockpit sample stayed identical. Restoring the source passed all four checks.",
    },
    {
      title: "A stale MP4",
      result:
        "Changing only the mix kept the duration at 167 frames. The rhythm check rejected the old MP4 with render_mismatch_error.",
    },
  ],
  limits:
    "The snapshot tests edit the source with the same input. Different inputs are incomparable. Render identity needs the local record. Copies can be unverified. These checks cover sampled frames and recorded inputs, not every external asset.",
  checkCommands: snippet(
    "sh",
    `# In the corte checkout, after rendering long.mp4
# Check the real export, then request a different mix of equal duration.
bun run corte rhythm Perihelion.ts long.mp4 --input '{"take":"long"}' --json
bun run corte rhythm Perihelion.ts long.mp4 --input '{"take":"long","duck":false}' --json
# The second command should fail with render_mismatch_error.

dir=$(mktemp -d ./race-checks.XXXXXX)
film="$dir/Trial.ts"
cp Perihelion.ts "$film"
take='{"take":"short"}'
bun run corte snapshot save "$film" --input "$take" --frames 15,40,85,129 --json
# Each edit below should fail the check on a different shot.
sed 's/short: "Clear to launch."/short: "Gate is open. You are clear to launch."/' Perihelion.ts > "$film"
bun run corte snapshot check "$film" --input "$take" --json
sed 's/scene(view, 9.5 + view.reads.time.age/scene(view, 9.6 + view.reads.time.age/' Perihelion.ts > "$film"
bun run corte snapshot check "$film" --input "$take" --json
cp Perihelion.ts "$film"
bun run corte snapshot check "$film" --input "$take" --json`,
  ),
  proof: [
    { label: "Snapshot and render checks", href: "/compare/checks.json" },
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
    `${checkout(raceRevision)}
# Save Perihelion.ts here. The local voice requires Kokoro.
bun run corte install speech kokoro
for engine in remotion hyperframes; do
  bun run corte render Perihelion.ts --input "{\\"opponent\\":\\"$engine\\"}" --loudness -14 --output "race-$engine.mp4"
done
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
  firstLight.script,
  firstLight.commands,
  ...layers.map((layer) => layer.example),
  turbine.sync,
  race.cue,
  race.duck,
  race.verify,
  race.commands,
  race.checkCommands,
  ...Object.values(engines).flatMap((engine) => [engine.timingExample, engine.mix, engine.inspect, engine.commands]),
]

export const comparison = (engine: Competitor) => {
  const other = engines[engine]
  const name = engineNames[engine]
  const title = comparisonTitle(engine)
  const path = SiteRoute.print(SiteRoute.Compare({ params: { engine } }))
  return {
    ...other,
    firstLight,
    chooseCorte,
    questions: questions(engine),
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
    },
    movie: `/compare/${engine}.mp4`,
    experiment: `We used ${name} to assemble two clips and three audio tracks created in corte. Both edits cut at frame 77.`,
    rows: rows.map((row) => ({
      topic: typeof row.topic === "string" ? row.topic : row.topic[engine],
      fit: typeof row.fit === "string" ? row.fit : row.fit[engine],
      corte: typeof row.corte === "string" ? row.corte : row.corte[engine],
      source: row.source,
      other: row[engine][0],
      evidence: row[engine][1],
    })),
    sources: [
      { label: `corte ${corteVersion} · ${revision.slice(0, 8)}`, href: `${repo}/tree/${revision}` },
      { label: `Perihelion · ${raceRevision.slice(0, 8)}`, href: `${repo}/tree/${raceRevision}` },
      { label: `${name} ${other.version} · ${other.date}`, href: other.tag },
      { label: "corte license", href: license },
      { label: `${name} license`, href: engine === "remotion" ? remotionLicense : hyperframesLicense },
      { label: "Published package", href: "https://registry.npmjs.org/corte-video/0.1.2" },
      { label: "Agent skill", href: skill },
      { label: "Director skill", href: director },
      { label: "3D renderer", href: `${repo}/blob/${revision}/packages/space/native/Cargo.toml` },
      ...other.links,
    ],
  }
}
export type Comparison = ReturnType<typeof comparison>
