import { Head, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Schema } from "effect"
import { Change, Code, CodeSpans } from "../code.ts"
import { demo, demoFrame, demoSource } from "../player/demo.ts"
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

// The slate's small print: who shoots, with what, to what.
const credits = [
  { label: "Director", value: "You, or your agent" },
  { label: "Camera", value: "resvg · Skia. No browser" },
  { label: "Sound", value: "Voice, music, captions" },
  { label: "Format", value: "MP4 · MOV · WebM · GIF" },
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
    does: "Clips placed by frame, music ducked under voice, effects synthesized in TypeScript, lines said by AI voices on your machine, and captions timed from them.",
    guides: ["audio-and-captions"],
    modules: ["Audio", "Speech", "Sound", "Captions"],
  },
  {
    department: "Editing",
    does: "Named shots back to back, with cuts, fades, wipes, slides, irises and zooms, and cues the picture and the sound both keep time with.",
    guides: ["compositions"],
    modules: ["Sequence", "Composition"],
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
  head: () => [Head.title("TypeScript in. MP4 out.")],
  view: (h, { time, playing }) => {
    const frame = Math.floor(time / frameMs) % demo.durationInFrames
    const start = SiteRoute.print(SiteRoute.Guide({ params: { slug: "getting-started" } }))
    const api = SiteRoute.print(SiteRoute.Reference({ params: { module: "composition" } }))
    const cut = (transition: string) => h.div.class("cut").attr("aria-hidden", "true").children(transition)
    return h.div.class("landing").children(
      h.section
        .class("hero")
        .children(
          h.div
            .class("slate")
            .children(
              h.div
                .class("sticks")
                .attr("aria-hidden", "true")
                .children(h.div.class("stick upper"), h.div.class("stick lower")),
              h.div
                .class("board")
                .children(
                  h.div
                    .class("cell board-title")
                    .children(
                      h.div.children(h.p.class("label").children("Prod."), h.h1.class("wordmark").children("corte")),
                      h.p.class("pronounce").children(h.strong.children("/ˈkor.te/"), "Spanish for “cut”"),
                    ),
                  h.div
                    .class("board-row take")
                    .children(
                      h.div
                        .class("cell")
                        .children(h.p.class("label").children("Scene"), h.p.class("value").children("TypeScript in.")),
                      h.div
                        .class("cell")
                        .children(h.p.class("label").children("Take"), h.p.class("value").children("MP4 out.")),
                    ),
                  h.div
                    .class("board-row credits")
                    .children(
                      ...credits.map(({ label, value }) =>
                        h.div
                          .class("cell")
                          .children(h.p.class("label").children(label), h.p.class("value").children(value)),
                      ),
                    ),
                ),
            ),
          h.div
            .class("hero-foot")
            .children(
              h.p
                .class("lede")
                .children(
                  "Compose video as Effect UI components, where every frame is a pure function of its number, ",
                  "and render it natively. No browser, no Chromium, no timeline to keep in sync.",
                ),
              h.div
                .class("actions")
                .children(
                  h.a.class("button primary").attr("href", start).children("Get started"),
                  h.a.class("button").attr("href", api).children("API reference"),
                  h.code.class("install").children(...CodeSpans(h, "bun add corte", "sh")),
                ),
            ),
        ),

      cut("Cut to:"),

      h.section.class("frame-fn").children(
        h.div
          .class("section-head")
          .children(
            h.p.class("label").children("Scene 02 · The leader"),
            h.h2.children("Every frame is a function."),
            h.p.children(
              "Drag the playhead. Each frame below is rebuilt from scratch by one function of its number, live in this page: the same scene corte renders to MP4. ",
              "Nothing is kept from one frame to the next, so any frame can be drawn alone, in any order, on any core.",
            ),
          ),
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
        Code(h, demoSource, "ts"),
      ),

      cut("Smash cut to:"),

      h.section
        .class("workflow")
        .children(
          h.div
            .class("section-head")
            .children(
              h.p.class("label").children("Scene 03 · Int. terminal"),
              h.h2.children("A file and two commands."),
              h.p.children(
                "No timeline to drag and no project file. The film is the code, and the code is all there is.",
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
                "What a set splits between trades, corte keeps in one library. Each is a module you can use alone.",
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
              h.p.class("label").children("Scene 05 · The dailies"),
              h.h2.children("Your agent can check its own work."),
              h.p.children(
                "An agent writes corte like any other code. It can't watch a film, so every step of one prints something it can read: ",
                "a frame, a sheet of frames, the timeline, the mix.",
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
        h.p.children("That's a wrap. Write your first composition in five minutes."),
        h.a.class("button primary").attr("href", start).children("Get started"),
      ),
    )
  },
})
