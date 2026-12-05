import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Scene } from "corte"
import { mono, resvg, services } from "./support.ts"

const viewport = { width: 400, height: 240 }
const frame = (...nodes: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({
    width: viewport.width,
    height: viewport.height,
    root: Scene.Group({ children: [Scene.Rect({ x: 0, y: 0, width: 400, height: 240, fill: "#000000" }), ...nodes] }),
  })

it.effect("breaks text at newlines and wraps it at a width, a line height apart", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const lines = yield* look(
      frame(Scene.Text({ x: 20, y: 40, fontSize: 20, fill: "#FFFFFF", lineHeight: 1.5, text: "one\ntwo\nthree" })),
    )
    expect(lines.svg).toContain(
      '<tspan x="20" y="40">one</tspan><tspan x="20" y="70">two</tspan><tspan x="20" y="100">three</tspan>',
    )

    // JetBrains Mono: 0.6 em a character, so "aaaa " fits five to a 70 px line at 20 px.
    const wrapped = yield* look(
      frame(
        Scene.Text({
          x: 20,
          y: 40,
          fontSize: 20,
          fill: "#FFFFFF",
          family: mono.family,
          maxWidth: 70,
          text: "aaaa bbbb cccc",
        }),
      ),
    )
    expect(wrapped.svg).toContain(
      '<tspan x="20" y="40">aaaa</tspan><tspan x="20" y="64">bbbb</tspan><tspan x="20" y="88">cccc</tspan>',
    )
    const columns = wrapped.inkColumns()
    expect(columns.at(-1) ?? 0).toBeLessThanOrEqual(20 + 70)

    // Growing upward: the last line sits on y.
    const up = yield* look(
      frame(
        Scene.Text({
          x: 20,
          y: 200,
          fontSize: 20,
          fill: "#FFFFFF",
          family: mono.family,
          maxWidth: 70,
          baseline: "last",
          text: "aaaa bbbb cccc",
        }),
      ),
    )
    expect(up.svg).toContain('<tspan x="20" y="200">cccc</tspan>')
    expect(up.svg).toContain('<tspan x="20" y="152">aaaa</tspan>')
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a badge whole when wrapping, and boxes every line", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const badge = { fill: "#FF0000", padding: { x: 6, y: 2 } } as const
    const { svg } = yield* look(
      frame({
        _tag: "Text",
        x: 20,
        y: 40,
        fontSize: 20,
        fill: "#FFFFFF",
        family: mono.family,
        maxWidth: 120,
        box: { fill: "#202020", padding: 10 },
        text: "NEW some words here",
        runs: [{ text: "NEW", box: badge }, { text: " some words here" }],
      }),
    )
    // The badged line places its pieces; the others flow from x.
    expect(svg).toContain('<tspan x="26" y="')
    expect(svg).toMatch(/<tspan x="20" y="64">words here<\/tspan>/)
    // One box around both lines: as wide as the widest, from the first line's top to the last's bottom.
    expect(svg).toMatch(/<rect x="10" y="[\d.]+" width="[\d.]+" height="[\d.]+" rx="0" fill="#202020"\/>/)
  }).pipe(Effect.provide(services)),
)

it.effect("tracks letters out and measures them that wide", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const tight = (yield* look(
      frame(Scene.Text({ x: 20, y: 60, fontSize: 30, fill: "#FFFFFF", text: "TRACK" })),
    )).inkColumns()
    const tracked = yield* look(
      frame(Scene.Text({ x: 20, y: 60, fontSize: 30, fill: "#FFFFFF", letterSpacing: 10, text: "TRACK" })),
    )
    expect(tracked.svg).toContain('letter-spacing="10"')
    // Four gaps between five letters, ten pixels each.
    expect((tracked.inkColumns().at(-1) ?? 0) - (tight.at(-1) ?? 0)).toBeGreaterThan(36)
  }).pipe(Effect.provide(services)),
)

it.effect("stacks children without measuring: columns aligned on the origin, rows with gaps", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg()
    const bar = (width: number, fill: string) => Scene.Rect({ x: 999, y: 999, width, height: 20, fill })
    const column = yield* look(
      frame({
        _tag: "Group",
        translate: { x: 200, y: 20 },
        stack: { gap: 10, align: "center" },
        children: [bar(100, "#FF0000"), bar(40, "#00FF00")],
      }),
    )
    // Each child's own position is ignored: the stack places its bounds.
    expect(column.at(151, 30)).toEqual([255, 0, 0])
    expect(column.at(249, 30)).toEqual([255, 0, 0])
    expect(column.at(200, 45)).toEqual([0, 0, 0])
    expect(column.at(181, 60)).toEqual([0, 255, 0])
    expect(column.at(219, 60)).toEqual([0, 255, 0])
    expect(column.at(160, 60)).toEqual([0, 0, 0])

    const row = yield* look(
      frame({
        _tag: "Group",
        translate: { x: 20, y: 100 },
        stack: { direction: "row", gap: 8, justify: "start" },
        children: [
          bar(30, "#FF0000"),
          Scene.Text({ x: 0, y: 0, fontSize: 20, fill: "#00FF00", family: mono.family, text: "ab" }),
          bar(30, "#0000FF"),
        ],
      }),
    )
    // "ab" is 24 px wide in JetBrains Mono at 20 px: the blue bar starts at 20 + 30 + 8 + 24 + 8.
    expect(row.at(89, 110)).toEqual([0, 0, 0])
    expect(row.at(91, 110)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("clamps animation overshoot instead of failing the frame, and defaults what's optional", () =>
  Effect.gen(function* () {
    const decoded = yield* Scene.decode(
      Scene.Frame({
        width: 10,
        height: 10,
        root: {
          _tag: "Group",
          opacity: 1.04,
          transform: { scale: 0 },
          children: [
            Scene.Rect({ x: 0, y: 0, width: -0.0001, height: 4, fill: "#FFFFFF", opacity: -0.2 }),
            Scene.Text({ x: 0, y: 8, fontSize: 8, fill: "#FFFFFF", text: "ok" }),
            { _tag: "Group", transform: { scale: -1, origin: { x: 5, y: 5 } }, children: [] },
          ],
        },
      }),
    )
    expect(decoded.root).toMatchObject({ opacity: 1, transform: { scale: 0 } })
    expect(decoded.root.children[0]).toMatchObject({ width: 0, opacity: 0 })
    expect(decoded.root.children[2]).toMatchObject({ transform: { scale: -1 } })
    // Clamping covers animation's edges, not nonsense.
    const nan = yield* Effect.flip(
      Scene.decode(
        Scene.Frame({
          width: 10,
          height: 10,
          root: Scene.Group({ children: [Scene.Rect({ x: Number.NaN, y: 0, width: 4, height: 4, fill: "#FFFFFF" })] }),
        }),
      ),
    )
    expect(nan._tag).toBe("SchemaError")

    // A rect with no radius is square and text with no opacity is opaque; zero-size nodes draw nothing.
    const { look } = yield* resvg()
    const { svg, at } = yield* look(
      frame(
        Scene.Rect({ x: 10, y: 10, width: 20, height: 20, fill: "#FFFFFF" }),
        Scene.Rect({ x: 50, y: 10, width: 0, height: 20, fill: "#FFFFFF" }),
        Scene.Text({ x: 100, y: 40, fontSize: 0, fill: "#FFFFFF", text: "hidden" }),
      ),
    )
    expect(svg).toContain('rx="0"')
    expect(svg).not.toContain("hidden")
    expect(at(10, 10)).toEqual([255, 255, 255])
  }).pipe(Effect.provide(services)),
)
