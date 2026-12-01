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

// What you ask your coding agent, and the line of corte it writes. Everything is TypeScript, and
// any frame renders on its own, so the agent can look at its work before it exports.
const prompts = [
  {
    prompt: "add a title card that says HELLO, WORLD.",
    file: "Trailer.ts",
    change: '+ h.label.geometry(center).style({ fontSize: 96, anchor: "middle" }).children("HELLO, WORLD.")',
    tone: "solar",
  },
  {
    prompt: "give the card a little more space",
    file: "Trailer.ts",
    change: "+ const space = Infinity",
    tone: "lilac",
  },
  { prompt: "let me watch it while you edit", file: "terminal", change: "$ corte preview Trailer.ts", tone: "paper" },
  {
    prompt: "burn in subtitles from the voiceover",
    file: "Trailer.ts",
    change: '+ { role: "voice", caption: "Welcome to corte." }\n+ captions: { draw: Captions.box() }',
    tone: "orange",
  },
  {
    prompt: "check the timing, then export it",
    file: "terminal",
    change: "$ corte strip Trailer.ts --frames 0,30,60,90\n$ corte render Trailer.ts --output launch.mp4",
    tone: "lime",
  },
  { prompt: "make it pop", file: "Trailer.ts", change: "+ spring({ frame, fps, damping: 7 })", tone: "violet" },
] as const

const features = [
  {
    word: "Compose.",
    line: "Video as Effect UI components. Every frame is a pure view of its number.",
    tone: "violet",
  },
  { word: "Animate.", line: "Easing, springs, keyframes and typewriter text. Plain math on frame.", tone: "solar" },
  {
    word: "Score.",
    line: "Voice, music, ducking and captions, synthesized or recorded, mixed to AAC.",
    tone: "orange",
  },
  { word: "Render.", line: "resvg or Skia, to MP4, MOV, WebM or GIF. No browser, no Chromium.", tone: "lime" },
] as const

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
    return h.div.class("landing").children(
      h.section
        .class("hero")
        .children(
          h.div
            .class("hero-copy")
            .children(
              h.p.class("eyebrow").children("A video library for TypeScript"),
              h.h1.class("wordmark").children("corte", h.span.class("dot").children(".")),
              h.p.class("pronounce").children("/ˈkor.te/ · Spanish for “cut”"),
              h.p.class("tagline").children("TypeScript in. ", h.span.class("lime").children("MP4 out.")),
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
          h.figure
            .class("trailer")
            .children(
              h.video.attrs({
                src: "/trailer.mp4",
                poster: "/trailer.jpg",
                preload: "metadata",
                playsinline: "",
                controls: "",
              }),
              h.figcaption.children("The launch trailer. It was made with corte."),
            ),
        ),

      h.section.class("frame-fn").children(
        h.div
          .class("section-head")
          .children(
            h.h2.children("Every frame is a function."),
            h.p.children(
              "Drag the playhead. Each frame below is rebuilt from scratch by one function of its number, the same scene corte renders to MP4.",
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
              })
              .value(String(frame))
              .on("input", ({ value }) => LandingMessage.ScrubbedFrame({ value })),
            h.output.class("counter").children(`frame ${String(frame).padStart(3, "0")}`),
          ),
        ),
        Code(h, demoSource, "ts"),
      ),

      h.section
        .class("prompts")
        .children(
          h.div
            .class("section-head")
            .children(
              h.h2.children("Prompt it. It's all TypeScript."),
              h.p.children(
                "Your agent writes corte like any other code, and checks its own work: one frame renders on its own, ",
                "a strip of frames is one command, you watch along in the preview, and the MP4 comes last.",
              ),
            ),
          h.ul
            .class("prompt-wall")
            .children(
              ...prompts.map(({ prompt, file, change, tone }) =>
                h.li
                  .class(`prompt tone-${tone}`)
                  .children(
                    h.p.class("ask").children(h.span.class("caret").children("›"), prompt),
                    h.p.class("edited").children(file === "terminal" ? "ran" : `edited ${file}`),
                    Change(h, change),
                  ),
              ),
            ),
        ),

      h.section
        .class("montage")
        .children(
          ...features.map(({ word, line, tone }, index) =>
            h.article
              .class(`feature tone-${tone}`)
              .children(h.span.class("count").children(`0${index + 1} / 04`), h.h3.children(word), h.p.children(line)),
          ),
        ),

      h.section.class("cta").children(
        h.div
          .class("clapper")
          .attr("aria-hidden", "true")
          .children(
            h.div.class("clapper-top"),
            h.div.class("clapper-board").children(h.span.children("SCENE  01"), h.span.children("TAKE  FINAL_FINAL")),
          ),
        h.h2.children("¡Corten!"),
        h.p.children("That's a wrap. Write your first composition in five minutes."),
        h.a.class("button primary").attr("href", start).children("Get started"),
      ),
    )
  },
})
