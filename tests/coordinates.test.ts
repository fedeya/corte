import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { Effect, Schema } from "effect"
import * as Grid from "../packages/cli/src/reading/grid.ts"
import * as Shapes from "../packages/cli/src/reading/shapes.ts"
import { Scene } from "corte"

// Where things are on a drawing and a frame, read without eyes: the shapes an SVG has under a point
// (`corte find --point`) and the frame's coordinates drawn over it (`corte frame --grid`).

const svg = (text: string) => new TextEncoder().encode(text)
const under = (text: string, x: number, y: number) => Effect.runPromise(Shapes.under(svg(text), { x, y }, "t.svg"))
const failing = (text: string, x: number, y: number) =>
  Effect.runPromise(Effect.flip(Shapes.under(svg(text), { x, y }, "t.svg")))

// A drawing of 100 by 50 user units shown at 200 by 100 pixels: a rounded card in a group moved and
// turned, a ringed dot over it, half transparent, and a line with no fill.
const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="200" height="100">
  <style>.card { fill: green }</style>
  <g id="body" transform="translate(10 5) rotate(10)">
    <rect id="card" class="card" x="0" y="0" width="30" height="20" rx="3"/>
    <circle id="dot" cx="50" cy="20" r="8" fill="red" stroke="black" stroke-width="2" opacity=".5"/>
  </g>
  <path d="M0 48 H100" fill="none" stroke="blue"/>
</svg>`

// Where the dot's centre lands: turned 10° about the group's origin, moved, then doubled.
const turn = (10 * Math.PI) / 180
const dot = {
  x: 2 * (10 + 50 * Math.cos(turn) - 20 * Math.sin(turn)),
  y: 2 * (5 + 50 * Math.sin(turn) + 20 * Math.cos(turn)),
}

describe("the shapes under a point of an SVG", () => {
  it("names each shape by its order and id, inside its groups, with what paints it, top first", async () => {
    const found = await under(drawing, dot.x, dot.y)
    expect(found).toMatchObject({ width: 200, height: 100 })
    expect(found.shapes.map(({ shape, id, groups, hit, fill }) => ({ shape, id, groups, hit, fill }))).toEqual([
      { shape: 2, id: "dot", groups: ["body"], hit: "fill", fill: "#ff0000" },
    ])
    // Its box and outline in the drawing's pixels: 16 px round its centre, the stroke 2 units, 4 px.
    const [shape] = found.shapes
    expect(shape?.stroke).toEqual({ color: "#000000", width: 4 })
    expect(shape?.box.left).toBeCloseTo(dot.x - 16, 0)
    expect(shape?.box.right).toBeCloseTo(dot.x + 16, 0)
    expect(shape?.d.startsWith(`M ${Math.round((dot.x + 16 * Math.cos(turn)) * 100) / 100}`)).toBe(true)
  })

  it("tells a stroke from a fill, and reads CSS as resvg does", async () => {
    const ring = await under(drawing, dot.x + 16 * Math.cos(turn), dot.y + 16 * Math.sin(turn))
    expect(ring.shapes.map(({ id, hit }) => ({ id, hit }))).toEqual([{ id: "dot", hit: "stroke" }])
    // The card's corner, inside its rounding: green from its class, not black.
    const card = await under(drawing, 2 * 15 + 20, 2 * 10 + 14)
    expect(card.shapes.map(({ id, fill }) => ({ id, fill }))).toEqual([{ id: "card", fill: "#008000" }])
    const line = await under(drawing, 100, 96)
    expect(line.shapes.map(({ shape, hit }) => ({ shape, hit }))).toEqual([{ shape: 3, hit: "stroke" }])
  })

  it("finds nothing where nothing is drawn, and refuses a point off the drawing", async () => {
    expect((await under(drawing, 190, 10)).shapes).toEqual([])
    const off = await failing(drawing, 300, 10)
    expect(off).toBeInstanceOf(Shapes.PointOutsideError)
    expect(off.message).toBe("The point 300,10 is off the drawing, which is 200×100: give it inside 0,0 and 200,100")
    const png = await failing("not an svg", 1, 1)
    expect(png).toMatchObject({ _tag: "NotAVectorError", file: "t.svg" })
  })

  it("reads a picture as its box, a clip where it cuts, and a group wholly elsewhere without stopping", async () => {
    // A viewBox sliced from its corner, a picture, a clipped nested drawing, and a faded group far
    // from every point asked: resvg stops its process on a layer wholly off its picture.
    const mixed = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 20 10" preserveAspectRatio="xMinYMin slice">
      <image x="2" y="2" width="4" height="4" href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="/>
      <svg x="12" y="0" width="4" height="4" viewBox="0 0 1 1"><rect width="2" height="2" fill="blue"/></svg>
      <g opacity="0.5"><rect x="17" y="7" width="2" height="2" fill="red"/></g>
    </svg>`
    expect((await under(mixed, 8, 8)).shapes).toMatchObject([
      { shape: 1, kind: "picture", box: { left: 4, top: 4, right: 12, bottom: 12 } },
    ])
    expect((await under(mixed, 28, 2)).shapes).toMatchObject([{ shape: 2, fill: "#0000ff" }])
    // Past the nested drawing's edge, its rect is clipped away.
    expect((await under(mixed, 33, 4)).shapes).toEqual([])
    expect((await under(mixed, 36, 16)).shapes).toMatchObject([{ shape: 3, fill: "#ff0000" }])
  })

  it("reaches a stroke stretched more one way than the other", async () => {
    // A line 2 units wide, stretched ten times across: it paints 40 to 60.
    const stretched = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="20">
      <path d="M5 0V20" stroke="black" stroke-width="2" transform="scale(10 1)"/>
    </svg>`
    expect((await under(stretched, 55, 10)).shapes).toMatchObject([{ shape: 1, hit: "stroke" }])
    expect((await under(stretched, 65, 10)).shapes).toEqual([])
  })

  it("keeps a shape under a soft mask apart from the shape it covers", async () => {
    // Half a mask over the top square mixes it with the one below: each is still named, top first.
    const masked = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">
      <mask id="half"><rect width="10" height="10" fill="#808080"/></mask>
      <rect width="10" height="10" fill="red"/>
      <g mask="url(#half)"><rect width="10" height="10" fill="blue"/></g>
    </svg>`
    expect((await under(masked, 5, 5)).shapes.map(({ shape, hit }) => ({ shape, hit }))).toEqual([
      { shape: 2, hit: "fill" },
      { shape: 1, hit: "fill" },
    ])
    // Just past a clipped stroke's end, within the most its corners could reach: nothing, and no stop.
    const clipped = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20">
      <clipPath id="all"><rect width="20" height="20"/></clipPath>
      <g clip-path="url(#all)"><path d="M0 10H10" stroke="black" stroke-width="2"/></g>
    </svg>`
    expect((await under(clipped, 13, 10)).shapes).toEqual([])
  })

  it("finds the inside of the frame Clac holds up, as #140 measured it by hand", async () => {
    const bytes = readFileSync(new URL("../examples/rollo/assets/keys/clac-show.svg", import.meta.url))
    const found = await Effect.runPromise(Shapes.under(bytes, { x: 2000, y: 1200 }, "clac-show.svg"))
    expect(found.shapes.map(({ shape }) => shape)).toEqual([2, 1])
    const [inside] = found.shapes
    expect(inside?.box).toEqual({ left: 1689.1, top: 730.9, right: 2450.1, bottom: 1673.1 })
    expect(inside?.d.startsWith("M 2409.49 730.92 C")).toBe(true)
  })

  it("reads x,y and says what a point is when it isn't one", () => {
    const decode = Schema.decodeUnknownSync(Shapes.PointText)
    expect(decode(" 12.5, 40 ")).toEqual({ x: 12.5, y: 40 })
    expect(() => decode("12")).toThrow('A point is x,y in the picture\'s pixels, 2000,1200; got "12"')
  })
})

describe("the frame's coordinates over a picture", () => {
  it("steps by a round number, closer over a crop drawn larger", () => {
    expect(Grid.stepFor({ left: 0, top: 0, right: 1920, bottom: 1080 }, 1)).toBe(200)
    expect(Grid.stepFor({ left: 0, top: 0, right: 1280, bottom: 720 }, 1)).toBe(100)
    expect(Grid.stepFor({ left: 110, top: 42, right: 186, bottom: 78 }, 7)).toBe(10)
    // Too small a step for its numbers to fit between lines is passed over.
    expect(Grid.stepFor({ left: 0, top: 0, right: 320, bottom: 180 }, 1)).toBe(50)
  })

  it("draws a line at each step of the area shown, over the picture as it was", () => {
    const picture = Scene.Frame({ width: 532, height: 252, root: Scene.Group({ fill: "#202020", children: [] }) })
    const { picture: gridded, step } = Grid.over(picture, { left: 110, top: 42, right: 186, bottom: 78 }, 7)
    expect(step).toBe(10)
    expect(gridded).toMatchObject({ width: 532, height: 252 })
    const [laid, grid] = gridded.root.children
    expect(laid).toMatchObject({ children: [picture.root] })
    const lines = grid?._tag === "Group" ? grid.children[1] : undefined
    // 110 to 180 across, 50 to 70 down: the frame's own numbers, 70 px apart in the crop.
    const d = lines?._tag === "Path" ? lines.d : ""
    expect(d.match(/M\d+(\.\d+)? 0V252/g)?.length).toBe(8)
    expect(d.match(/M0 \d+(\.\d+)?H532/g)?.length).toBe(3)
    expect(d.startsWith("M0 0V252M70 0V252")).toBe(true)
  })
})
