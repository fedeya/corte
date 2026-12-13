import { expect, it } from "@effect/vitest"
import { Duration, Effect, Result } from "effect"
import { Assets, Moment, Text, Video, VideoUI } from "corte-video"
import { Typography } from "corte-video/kit"
import { services, skia } from "../../../tests/support.ts"

const size = { width: 540, height: 300 }
const at = (age: number) => Video.makeNow({ age, length: "4 seconds", fps: 30 })

it.effect("fits the same word entrance to a beat after a revision, preserving spaces and punctuation", () =>
  Effect.gen(function* () {
    for (const text of ["¡Hola,  sol!", "¡Hola,  nuevo sol!"]) {
      const Title = Video.view({
        name: "Title",
        reads: { time: Video.Time },
        view: (h) =>
          Typography.Rise(h, {
            time: h.reads.time,
            text,
            at: (_, i, count) => Duration.seconds(i / (count - 1)),
            length: "0.5 seconds",
          }).style({ fontSize: 42, fill: "#FFFFFF" }),
      })
      const sample = (age: number) => VideoUI.prerender(Title, {}, size, { shared: [[Video.Time, at(age)]] })
      const { scene } = yield* sample(1)
      const label = scene.root.children[0]
      expect(label).toMatchObject({ _tag: "Text", text })
      if (label?._tag !== "Text") return
      expect(label.runs?.[0]?.text).toContain("¡Hola,")
      expect(label.runs?.at(-1)).toMatchObject({ text: "sol!", opacity: 0 })
      const settled = (yield* sample(1.5)).scene.root.children[0]
      expect(settled?._tag === "Text" && settled.runs).toBeUndefined()
    }
  }).pipe(Effect.provide(services)),
)

it.effect("types graphemes at the film mark, counting whitespace and keeping the final alignment after seeking", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const Message = Video.view({
      name: "Message",
      reads: { time: Video.Time },
      view: (h) =>
        Typography.Typewriter(h, {
          time: h.reads.time,
          text: "n\u0303 A",
          start: Moment.makeUnsafe("105 millis"),
          stagger: "100 millis",
        })
          .geometry({ align: "center" })
          .style({ fontSize: 55, fill: "#FFFFFF" }),
    })
    const sample = (age: number) => VideoUI.prerender(Message, {}, size, { shared: [[Video.Time, at(age)]] })
    const later = yield* canvas.rgba((yield* sample(0.3)).scene)
    const early = (yield* sample(0.1)).scene
    expect(early.root.children[0]).toMatchObject({
      runs: [{ text: "n\u0303" }, { text: " ", opacity: 0 }, { text: "A", opacity: 0 }],
    })
    expect(yield* canvas.rgba(early)).not.toEqual(later)
    expect(yield* canvas.rgba((yield* sample(0.3)).scene)).toEqual(later)
  }).pipe(Effect.provide(services)),
)

it.effect(
  "matches a plain laid label after every line or cluster enters, including a ligature and a clipped line",
  () =>
    Effect.gen(function* () {
      const face = Assets.font(
        "Fell",
        new URL("../../../examples/cuadro/assets/fonts/IMFellEnglish-Italic.ttf", import.meta.url),
      )
      const { canvas, loaded } = yield* skia({ fonts: [face] })
      for (const width of [180, 410]) {
        const layout = Result.getOrThrow(
          Text.layout("office  open\nopen for business today", {
            fonts: loaded.fonts,
            fontSize: 46,
            width,
            maxLines: 2,
          }),
        )
        expect(layout.clusters.some((c) => c.end - c.start > 1)).toBe(true)
        const time = at(3)
        const still = (draw: (h: Video.H) => ReturnType<Video.H["label"]["layout"]>) =>
          VideoUI.prerender(
            Video.view({ name: "Laid", view: (h) => draw(h).style({ fill: "#FFFFFF" }) }),
            {},
            size,
          ).pipe(Effect.flatMap(({ scene }) => canvas.rgba(scene)))
        const plain = yield* still((h) => h.label.layout(layout))
        const opening = yield* still((h) =>
          Typography.Rise(h, { time: at(0.2), layout, by: "line", length: "0.1 seconds", stagger: "1 second" }),
        )
        expect(opening.some((byte) => byte > 0)).toBe(true)
        expect(opening.some((byte, i) => byte !== plain[i])).toBe(true)
        const typing = yield* still((h) => Typography.Typewriter(h, { time: at(0.15), layout }))
        expect(typing.some((byte) => byte > 0)).toBe(true)
        for (const by of ["line", "cluster"] as const) {
          expect(yield* still((h) => Typography.Rise(h, { time, layout, by, stagger: "40 millis" }))).toEqual(plain)
        }
        expect(yield* still((h) => Typography.Typewriter(h, { time, layout }))).toEqual(plain)
      }
    }).pipe(Effect.provide(services)),
)

it.effect("lights only the repeated word whose cue is open and keeps typed words after their starts", () =>
  Effect.gen(function* () {
    const cues = [
      { text: "sí ", start: Moment.zero, end: Moment.makeUnsafe("1 second") },
      { text: "sí", start: Moment.makeUnsafe("1 second"), end: Moment.makeUnsafe("2 seconds") },
    ]
    const time = at(1)
    const Caption = Video.view({
      name: "Caption",
      view: (h) =>
        h.group.children(
          Typography.Highlight(h, { time, fill: "#FFFF00", cues }).style({ fontSize: 44, fill: "#FFFFFF" }),
          Typography.Typewriter(h, { time, cues }).style({ fontSize: 44, fill: "#FFFFFF" }),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Caption, {}, size)
    expect(scene.root.children[0]).toMatchObject({
      text: "sí sí",
      runs: [{ text: "sí " }, { text: "sí", fill: "#FFFF00" }],
    })
    const lit = scene.root.children[0]
    expect(lit?._tag === "Text" && lit.runs?.[0]?.fill).toBeUndefined()
    expect(scene.root.children[1]).toMatchObject({ text: "sí sí" })
    const typed = scene.root.children[1]
    expect(typed?._tag === "Text" && typed.runs).toBeUndefined()
  }).pipe(Effect.provide(services)),
)

it.effect("counts a two-frame stagger from its first frame, including at 29 fps", () =>
  Effect.gen(function* () {
    const Count = Video.view({
      name: "Count",
      reads: { time: Video.Time },
      view: (h) =>
        Typography.Typewriter(h, { text: "ABC", time: h.reads.time, start: "1 frame", stagger: "2 frames" }).style({
          fontSize: 50,
          fill: "#FFFFFF",
        }),
    })
    for (const fps of [29, 60]) {
      for (let frame = 0; frame <= 5; frame++) {
        const time = Video.makeNow({ age: frame / fps, length: "10 frames", fps })
        const { scene } = yield* VideoUI.prerender(Count, {}, size, { shared: [[Video.Time, time]] })
        const label = scene.root.children[0]
        expect(
          label?._tag === "Text" &&
            (label.runs ?? [label])
              .filter((r) => r.opacity !== 0)
              .map((r) => r.text)
              .join(""),
        ).toBe("ABC".slice(0, Math.ceil(frame / 2)))
      }
    }
  }).pipe(Effect.provide(services)),
)
