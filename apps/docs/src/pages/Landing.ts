import { Head, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { Schema } from "effect"
import { Change, Code, CodeSpans } from "../code.ts"
import { demo, demoFrame } from "../player/demo.ts"
import { SceneSvg } from "../player/SceneSvg.ts"
import { SiteRoute } from "../routes.ts"

const LandingMessage = UiSchema.TaggedEnum({
  TickedFrame: { delta: Schema.Finite },
  ClickedPlay: {},
  ClickedPause: {},
  ScrubbedFrame: { value: Schema.String },
})

const frameMs = 1000 / demo.fps
const loopMs = demo.durationInFrames * frameMs

const guide = (slug: string) => SiteRoute.print(SiteRoute.Guide({ params: { slug } }))
const moduleOf = (name: string) => SiteRoute.print(SiteRoute.Reference({ params: { module: name.toLowerCase() } }))

// What the skill does with a one-line brief, and where it stops for you.
const studio = [
  {
    word: "Pitch.",
    line: "Writers pitch ideas and a judge checks them against the rules of that kind of video. You pick one of three films.",
  },
  { word: "Script.", line: "A timed script: every shot, every line and every cue, with the frames each one gets." },
  {
    word: "Design.",
    line: "The look and the sound, chosen before a shot is built: palette, type, motion, voices and score.",
  },
  { word: "Shoot.", line: "Every shot built as a view, with its sound, and looked at frame by frame as it goes." },
  { word: "Dailies.", line: "It reads its own contact sheets and listens to its own mix. You watch the animatic." },
  { word: "Cut.", line: "The render, with captions and sound. You hear the result before it calls it done." },
] as const

// Why Effect: what it gives an agent that writes a film without watching it.
const stock = [
  {
    word: "Pure views.",
    line: "A shot is an Effect UI component: a function of the frame it reads. What it draws at frame 90 never depends on frame 89, so any frame can be drawn, and checked, alone.",
  },
  {
    word: "Typed errors.",
    line: "What can fail is in the signature, each failure with its reason, so an agent reads what to change instead of guessing from a stack trace.",
  },
  {
    word: "Checked needs.",
    line: "A film that needs a service nobody provides doesn't compile. The type checker says so at the entry, before a single frame renders.",
  },
] as const

// A film, start to finish: the file, then the two commands.
const film = `import { Animation, Composition, Video, VideoUI } from "corte"

const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame, fps } = h.reads.time
    const pop = Animation.spring({ frame, fps, damping: 10 })
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width: 1280, height: 720 }).style({ fill: "#0B0B0B" }),
      h.label
        .geometry({ x: 640, y: 384 })
        .style({ fontSize: 72 * pop, fill: "#F4F1EA", anchor: "middle" })
        .children("HELLO, WORLD."),
    )
  },
})

export default Composition.entry(
  VideoUI.composition({
    video: { width: 1280, height: 720, fps: 30, durationInFrames: 90 },
    assets: { fonts: { Inter: new URL("./Inter-SemiBold.otf", import.meta.url) } },
    component: Title,
  }),
)`

const steps = [
  {
    word: "Write.",
    line: "A film is a TypeScript module. Its views are Effect UI components that read the frame they are at, so a frame never depends on the one before it.",
    command: undefined,
  },
  {
    word: "Preview.",
    line: "The picture, a scrubber, the scenes and the sound, in a page that redraws when you save. The frames come from the same rasterizer as the export.",
    command: "corte preview Title.ts",
  },
  {
    word: "Render.",
    line: "To MP4, MOV with alpha, WebM or GIF, through FFmpeg. Frames are drawn natively, several at once.",
    command: "corte render Title.ts --output title.mp4",
  },
] as const

// What's in the library, by the department that would do it on a set.
const crew = [
  {
    department: "Art",
    does: "Shapes, paths, images and video clips; gradients, blur, shadows, blend modes and masks. A group can be drawn to pixels of its own, then dithered to a palette or given grain.",
    guides: ["drawing"],
    modules: ["Video", "Scene"],
  },
  {
    department: "Titles",
    does: "Text laid out from the fonts' own metrics: lines, wrapping, boxes, badges and stacks, and text along any curve. Nothing is measured in the view.",
    guides: ["text-and-layout"],
    modules: ["Video"],
  },
  {
    department: "Animation",
    does: "Easing, interpolation, physical springs, keyframes, staggers and typewriter text, with random numbers and noise that come out the same on every render.",
    guides: ["animation"],
    modules: ["Animation"],
  },
  {
    department: "Effects",
    does: "Pixels drawn by code, and 3D on the GPU: meshes made in TypeScript or read from glTF, materials from chalk to glass, lamps, soft shadows, focus and motion blur.",
    guides: ["pixels-and-3d"],
    modules: ["Pixels", "Space"],
  },
  {
    department: "Sound",
    does: "Sounds played where the timeline is, effects synthesized in TypeScript, lines said by AI voices on your machine, music ducked under them, and captions timed from them.",
    guides: ["audio-and-captions"],
    modules: ["Sound", "Speech", "Mix", "Captions"],
  },
  {
    department: "Editing",
    does: "A film from its timeline: shots one after another, cut on the beat or on a line, with fades, wipes, slides, irises and zooms, and the moments the picture and the sound both keep time with.",
    guides: ["compositions"],
    modules: ["Film", "Tempo", "Cut", "Composition"],
  },
  {
    department: "Lab",
    does: "resvg everywhere or Skia, one frame, a contact sheet or the whole film. Rasterizer, encoder and assets are Effect services: swap one, keep the rest.",
    guides: ["rendering"],
    modules: ["Movie", "Rasterizer", "Strip"],
  },
] as const

// How a coding agent checks a film it can't watch: every command prints something it can read.
const dailies = [
  { command: "corte frame Film.ts --at 90 --output frame.png", line: "One frame, on its own, to a PNG." },
  { command: "corte strip Film.ts --output sheet.png", line: "A labeled contact sheet of frames across the film." },
  {
    command: "corte timeline Film.ts",
    line: "Every shot, clip and cue with the frames it spans, and what looks wrong.",
  },
  {
    command: "corte listen Film.ts",
    line: "How far each line stands over the music, how loud the mix is, and what was heard.",
  },
  { command: "corte inspect Film.ts --at 90 --json", line: "The scene a frame is made of, as data." },
  { command: "corte install skill", line: "corte's skill for coding agents: from a one-line idea to a reviewed film." },
] as const

const two = (value: number) => String(value).padStart(2, "0")

/** A frame as a slate reads it: hours, minutes, seconds, frames. */
const timecode = (frame: number) =>
  `00:${two(Math.floor(frame / demo.fps / 60))}:${two(Math.floor(frame / demo.fps) % 60)}:${two(frame % demo.fps)}`

export const Landing = Html.component({
  name: "Landing",
  model: Schema.Struct({ time: Schema.Finite, playing: Schema.Boolean }),
  message: LandingMessage,
}).make({
  init: () => ({ time: 0, playing: true }),
  update: ($, message) =>
    LandingMessage.match(message, {
      // A tab back from the background sends one long frame; cap it.
      TickedFrame: ({ delta }) => ({ ...$.model, time: ($.model.time + Math.min(delta, 100)) % loopMs }),
      ClickedPlay: () => ({ ...$.model, playing: true }),
      ClickedPause: () => ({ ...$.model, playing: false }),
      ScrubbedFrame: ({ value }) => ({ time: Number(value) * frameMs, playing: false }),
    }),
  subscriptions: ({ model }) => [
    model.playing && HtmlSubscription.onAnimationFrame((delta) => LandingMessage.TickedFrame({ delta })),
  ],
  head: () => [Head.title("Give your agent a film studio")],
  view: (h, { time, playing }) => {
    const frame = Math.floor(time / frameMs) % demo.durationInFrames
    const start = SiteRoute.print(SiteRoute.Guide({ params: { slug: "getting-started" } }))
    const api = SiteRoute.print(SiteRoute.Reference({ params: { module: "composition" } }))
    const cut = (transition: string) => h.div.class("cut").attr("aria-hidden", "true").children(transition)
    return h.div.class("landing").children(
      h.section.class("hero").children(
        h.div
          .class("hero-copy")
          .children(
            h.p.class("label").children(h.b.children("corte"), " /ˈkor.te/ · Spanish for “cut”"),
            h.h1.children("Give your agent a film studio."),
            h.p
              .class("lede")
              .children(
                "corte is a video library made for coding agents, built on Effect. Picture, 3D, voices, music and captions are all TypeScript, ",
                "and every step prints something an agent can read, so it checks its own film before you watch it.",
              ),
            h.div
              .class("actions")
              .children(
                h.a.class("button primary").attr("href", start).children("Get started"),
                h.a.class("button").attr("href", api).children("API reference"),
                h.code.class("install").children(...CodeSpans(h, "bun add corte && bunx corte install skill", "sh")),
              ),
          ),
        // The player is the slate: its sticks clap as the page loads.
        h.figure.class("slate").children(
          h.div
            .class("sticks")
            .attr("aria-hidden", "true")
            .children(h.div.class("stick upper"), h.div.class("stick lower")),
          h.div.class("player").children(
            h.div.class("stage").children(SceneSvg(h, demoFrame(frame), "demo")),
            h.div.class("controls").children(
              h.button
                .class("play")
                .attr("aria-label", playing ? "Pause" : "Play")
                .on("click", playing ? LandingMessage.ClickedPause() : LandingMessage.ClickedPlay())
                .children(playing ? "❚❚" : "▶"),
              h.input
                .class("scrubber")
                .attrs({
                  type: "range",
                  min: "0",
                  max: String(demo.durationInFrames - 1),
                  step: "1",
                  "aria-label": "Frame",
                  style: `--played:${((frame / (demo.durationInFrames - 1)) * 100).toFixed(2)}%`,
                })
                .value(String(frame))
                .on("input", ({ value }) => LandingMessage.ScrubbedFrame({ value })),
              h.output.class("counter").children(timecode(frame)),
            ),
          ),
          h.figcaption.children("Live, not a video: each frame is drawn in this page from its number. Drag it."),
        ),
      ),

      cut("Cut to:"),

      h.section
        .class("prompts")
        .children(
          h.div
            .class("section-head")
            .children(
              h.p.class("label").children("Scene 02 · The brief"),
              h.h2.children("Ask for a film. Get a film."),
              h.p.children(
                "corte ships a skill that works like a small studio. It stops for you three times: to pick the film, to watch the animatic, and to hear the result.",
              ),
            ),
          h.p
            .class("brief")
            .children(h.span.children("›"), "use the corte skill to make a 30-second sketch about our launch"),
          h.ol
            .class("prompt-wall studio")
            .children(
              ...studio.map(({ word, line }, index) =>
                h.li
                  .class("prompt")
                  .children(
                    h.span.class("count").children(`0${index + 1} / 06`),
                    h.h3.children(word),
                    h.p.class("gloss").children(line),
                  ),
              ),
            ),
        ),

      cut("Smash cut to:"),

      h.section
        .class("prompts")
        .children(
          h.div
            .class("section-head")
            .children(
              h.p.class("label").children("Scene 03 · The dailies"),
              h.h2.children("It can't watch the film. So corte tells it."),
              h.p.children(
                "An agent can't see a render or hear a mix. Every command prints something it can read instead: ",
                "a frame, a sheet of frames, the timeline, how each line sits over the music.",
              ),
            ),
          h.ul
            .class("prompt-wall")
            .children(
              ...dailies.map(({ command, line }) =>
                h.li.class("prompt").children(Change(h, `$ ${command}`), h.p.class("gloss").children(line)),
              ),
            ),
        ),

      cut("Match cut to:"),

      h.section
        .class("crew")
        .children(
          h.div
            .class("section-head")
            .children(
              h.p.class("label").children("Scene 04 · The crew"),
              h.h2.children("Every department, in one import."),
              h.p.children(
                "Other libraries draw the picture and leave the rest to you. corte gives the agent the whole set, so nothing it needs is out of reach.",
              ),
            ),
          h.ul
            .class("call-sheet")
            .children(
              ...crew.map(({ department, does, guides, modules }) =>
                h.li.children(
                  h.h3.children(department),
                  h.p.children(does),
                  h.p
                    .class("refs")
                    .children(
                      ...guides.map((slug) => h.a.attr("href", guide(slug)).children("Guide")),
                      ...modules.map((name) => h.a.attr("href", moduleOf(name)).children(name)),
                    ),
                ),
              ),
            ),
        ),

      cut("Cut to:"),

      h.section
        .class("prompts")
        .children(
          h.div
            .class("section-head")
            .children(
              h.p.class("label").children("Scene 05 · The stock"),
              h.h2.children("Shot on Effect."),
              h.p.children(
                "corte is built on ",
                h.a.attr("href", "https://effect.website").children("Effect"),
                " and ",
                h.a
                  .attr("href", "https://github.com/Effect-TS/effect/tree/main/packages/effect/src/ui")
                  .children("Effect UI"),
                " because they suit agents: the type checker catches a mistake before a render does.",
              ),
            ),
          h.ul
            .class("prompt-wall studio")
            .children(
              ...stock.map(({ word, line }) =>
                h.li.class("prompt").children(h.h3.children(word), h.p.class("gloss").children(line)),
              ),
            ),
        ),

      cut("Dissolve to:"),

      h.section
        .class("workflow")
        .children(
          h.div
            .class("section-head")
            .children(
              h.p.class("label").children("Scene 06 · Int. terminal"),
              h.h2.children("The film is one file."),
              h.p.children(
                "No timeline to drag and no project file, which is why an agent can write it, diff it and fix it like any other code. So can you.",
              ),
            ),
          h.div
            .class("workflow-grid")
            .children(
              h.div.class("workflow-file").children(h.p.class("label").children("Title.ts"), Code(h, film, "ts")),
              h.ol
                .class("steps")
                .children(
                  ...steps.map(({ word, line, command }, index) =>
                    h.li.children(
                      h.span.class("count").children(`0${index + 1} / 03`),
                      h.h3.children(word),
                      h.p.children(line),
                      command === undefined ? null : Change(h, `$ ${command}`),
                    ),
                  ),
                ),
            ),
        ),

      h.section.class("cta invert").children(
        h.div
          .class("clapper")
          .attr("aria-hidden", "true")
          .children(
            h.div.class("clapper-top"),
            h.div
              .class("clapper-board")
              .children(
                h.span.children("SCENE", h.b.children("01")),
                h.span.children("TAKE", h.b.children("FINAL_FINAL")),
              ),
          ),
        h.h2.children("¡Corten!"),
        h.p.children("That's a wrap. Hand your agent the skill and ask for a film."),
        h.a.class("button primary").attr("href", start).children("Get started"),
      ),
    )
  },
})
