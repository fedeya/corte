import { Effect, Layer } from "effect"
import { Base64 } from "effect/encoding"
import { Assets, Rasterizer, Resvg, Scene, Skia } from "corte-video"
import { fonts, services } from "./support.ts"

// Frames resvg used to abort the whole process on, with a node out of the frame. Run as a script,
// this draws one of them in its own process and prints what came of it, so a test can watch a
// crash without crashing.

const viewport = { width: 120, height: 80 }
const white = "#FFFFFF"
const black = Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#000000" })
const frame = (...nodes: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({ width: viewport.width, height: viewport.height, root: Scene.Group({ children: [black, ...nodes] }) })
const label = (x: number, opacity: number) =>
  Scene.Text({
    at: { x: x, y: 50 },
    anchor: { x: "center", y: "baseline" },
    fontSize: 24,
    fill: white,
    opacity,
    text: "SPLASH",
    textAlign: "center",
  })
/** A quarter of a picture, cut by a path and moved away from the others. */
const piece = (d: string, x: number, y: number): Scene.Node =>
  Scene.Group({
    at: { x, y },
    children: [
      {
        _tag: "Group",
        clip: { d },
        children: [Scene.Image({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("face"), width: 32, height: 32 })],
      },
    ],
  })

/** The composition's assets: the test fonts, and a picture to cut. */
export const assets: Assets.Options = {
  ...fonts,
  images: [
    Assets.image("face", new URL("../examples/showcase/assets/wave.png", import.meta.url)),
    Assets.image("far", new URL("./fixtures/far.svg", import.meta.url)),
    Assets.image("wide", new URL("./fixtures/wide.svg", import.meta.url)),
  ],
}

export const scenes = {
  // A fading label wholly beside the frame, more than twice its width away on either side.
  label: frame(label(420, 0.5), label(-300, 0.5), label(60, 1)),
  // A splash faded out, in a grainy layer, under groups that move, scale and turn it.
  splash: frame({
    _tag: "Group",
    layer: { filters: [Scene.Filter.Grain({ amount: 0.2, seed: 3 })] },
    children: [
      Scene.Group({
        at: { x: 5, y: 5 },
        children: [
          {
            _tag: "Group",
            transform: { origin: { x: 0, y: 0 }, scale: 1.7, rotation: 4 },
            children: [
              Scene.Group({
                at: { x: 10, y: 0 },
                children: [
                  Scene.Ellipse({
                    at: { x: 200, y: 30 },
                    anchor: "center",
                    width: 48,
                    height: 32,
                    fill: "#FF8800",
                    opacity: 0,
                  }),
                  Scene.Ellipse({ at: { x: 20, y: 20 }, anchor: "center", width: 20, height: 20, fill: white }),
                ],
              }),
            ],
          },
        ],
      }),
    ],
  }),
  // A picture cut into quarters by path clips, flying apart, zoomed in twelve times: one quarter
  // fills the frame, the others lie far beside it.
  pieces: frame({
    _tag: "Group",
    at: { x: -40, y: -40 },
    transform: { origin: { x: 0, y: 0 }, scale: 12 },
    children: [
      piece("M 0 0 L 16 0 L 16 16 L 0 16 Z", 0, 0),
      piece("M 16 0 L 32 0 L 32 16 L 16 16 Z", 40, 0),
      piece("M 0 16 L 16 16 L 16 32 L 0 32 Z", 0, 40),
      piece("M 16 16 L 32 16 L 32 32 L 16 32 Z", -60, -60),
    ],
  }),
  // A pan in a fading scene: a backdrop reaching three frames before this one, under a fading title.
  pan: frame({
    _tag: "Group",
    opacity: 0.8,
    children: [Scene.Rect({ at: { x: -360, y: 0 }, width: 480, height: 80, fill: "#224466" }), label(60, 0.5)],
  }),
  // The same frame with the backdrop cut where it leaves the frame.
  panCut: frame({
    _tag: "Group",
    opacity: 0.8,
    children: [Scene.Rect({ at: { x: -1, y: 0 }, width: 122, height: 80, fill: "#224466" }), label(60, 0.5)],
  }),
  // A blurred backdrop reaching far before the frame, under a fading title.
  blurred: frame({
    _tag: "Group",
    blur: 2,
    children: [Scene.Rect({ at: { x: -200, y: 0 }, width: 500, height: 80, fill: "#224466" }), label(60, 0.5)],
  }),
  // A shadow cast from more than twice the frame's width away: resvg can't reach it.
  cast: frame({
    _tag: "Group",
    shadow: { x: -228, y: 0, blur: 0, color: white },
    children: [
      Scene.Rect({ at: { x: 0, y: 70 }, width: 120, height: 10, fill: "#224466" }),
      Scene.Ellipse({ at: { x: 305, y: 40 }, anchor: "center", width: 10, height: 10, fill: white, opacity: 0.5 }),
    ],
  }),
  // The same shadow cast from a disc with neither a fill nor a stroke: nothing to cast.
  castUnpainted: frame({
    _tag: "Group",
    shadow: { x: -228, y: 0, blur: 0, color: white },
    children: [
      Scene.Rect({ at: { x: 0, y: 70 }, width: 120, height: 10, fill: "#224466" }),
      Scene.Ellipse({ at: { x: 305, y: 40 }, anchor: "center", width: 10, height: 10, opacity: 0.5 }),
    ],
  }),
  // The same shadow in a layer, on the layer's own pixels.
  castInLayer: frame({
    _tag: "Group",
    layer: {},
    children: [
      {
        _tag: "Group",
        shadow: { x: -228, y: 0, blur: 0, color: white },
        children: [
          Scene.Rect({ at: { x: 0, y: 70 }, width: 120, height: 10, fill: "#224466" }),
          Scene.Ellipse({ at: { x: 305, y: 40 }, anchor: "center", width: 10, height: 10, fill: white, opacity: 0.5 }),
        ],
      },
    ],
  }),
  // An SVG whose fading disc, in view, lies far from the backdrop it's grouped with.
  far: frame(Scene.Image({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("far"), width: 120, height: 80 })),
  // An SVG whose backdrop reaches before it, and whose part in view is all one color.
  wide: frame(Scene.Image({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("wide"), width: 120, height: 80 })),
} satisfies Record<string, Scene.Frame>

export type Name = keyof typeof scenes

const isName = (name: string): name is Name => name in scenes

if (import.meta.main) {
  const [name = "", backend = "resvg"] = process.argv.slice(2)
  if (!isName(name)) throw new Error(`No scene named ${name}`)
  const program = Effect.gen(function* () {
    const loaded = yield* Assets.load(assets, { fps: 30, width: viewport.width })
    const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(loaded)
    return yield* canvas.rgba(scenes[name]).pipe(
      Effect.map((rgba) => ({ drawn: Base64.encode(rgba) })),
      Effect.catch((error) => Effect.succeed({ failed: error._tag, message: error.message })),
    )
  }).pipe(
    Effect.scoped,
    Effect.provide((backend === "skia-cpu" ? Skia.layer : Resvg.layer).pipe(Layer.provideMerge(services))),
  )
  console.log(JSON.stringify(await Effect.runPromise(program)))
}
