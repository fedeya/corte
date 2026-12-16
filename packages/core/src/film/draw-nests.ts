import * as Effect from "effect/Effect"
import * as Struct from "effect/Struct"
import { FrameError, FrameIndex, NestInsideItselfError } from "./value.ts"
import * as Decoded from "../scene/decoded.ts"
import * as Tiles from "../scene/tiles.ts"
import * as DrawnBy from "../scene/drawn-by.ts"
import { pictureFit } from "../layout/picture-fit.ts"
import { nestFrame } from "./footage-clip.ts"
import { whole } from "./whole.ts"
import type * as Moment from "../moment.ts"
import type * as Assets from "../assets/assets.ts"
import * as Laying from "../layout/layout.ts"
import * as Scene from "../scene.ts"
import type { Picture } from "./picture.ts"

// What a node of a frame says about where it goes and what it does, kept when a nest's video is
// drawn as the nest's frame in its place.
const placedKeys = ["key", "id", ...Struct.keys(Scene.Geometry.fields), ...Struct.keys(Scene.Effects.fields)] as const

// A nest's frame in the box layout gave its video: a group that goes where the video went, as big
// along each axis it gave no size as layout made it, holding the nest's frame clipped to its canvas,
// scaled as the video's fit says, `contain` when it says none, and clipped to the box.
const placement = (video: Scene.Video, box: Laying.Box, size: Scene.Viewport, root: Scene.Group): Scene.Group => {
  const kept = Struct.pick(video, placedKeys)
  const fit = video.fit ?? "contain"
  const { scaleX, scaleY, x, y } = pictureFit(size, box, fit)
  // The nested picture, cut to its own frame and fitted into the box: a matrix moves what's drawn,
  // and its clip is in the picture's own pixels.
  const canvas = whole(size, {
    pictureBoundary: true,
    at: { x: 0, y: 0 },
    transform: { matrix: [scaleX, 0, 0, scaleY, x, y] },
    clip: "box",
    children: [root],
  })
  return {
    ...kept,
    _tag: "Group",
    nestedPicture: {
      width: size.width,
      height: size.height,
      fit,
      reference: Struct.pick(video, ["asset", "time", "playback"]),
    },
    width: video.width ?? box.width,
    height: video.height ?? box.height,
    children: [{ _tag: "Group", clip: "box", width: "fill", height: "fill", children: [canvas] }],
  }
}

type PictureError = Effect.Error<ReturnType<Picture["withOverlays"]>>

// A frame with each placement of a nest drawn in: the nest's frame its time falls in, as a video's
// is, held before its first and past its last, clipped to its canvas, then fitted into its box and
// clipped to it. A nest's frame may place nests of its own, drawn in the same way.
type NestFrame = NestInsideItselfError["through"][number]
export const drawNests =
  (nestPictures: ReadonlyMap<string, Picture>, fps: Moment.FrameRate, assets: Assets.Loaded, sizes: Laying.Sizes) =>
  (picture: Scene.Frame, ancestors: ReadonlyArray<NestFrame> = []): Effect.Effect<Scene.Frame, PictureError> => {
    if (nestPictures.size === 0) return Effect.succeed(picture)
    let checked = Decoded.has(picture)
    // Where each video goes is layout's to say: each frame laid out once, a placement's box in it is
    // the nest's, and a nest's own frame says where the nests it places go.
    const boxesOf = (frame: Scene.Frame) => Laying.lay(frame, assets.fonts, sizes).boxes
    // Only revisiting the same frame would lead back through the same references.
    const painted = <N extends Scene.Node>(
      given: N,
      around: ReadonlyArray<NestFrame>,
      boxes: Laying.Laid["boxes"],
    ): Effect.Effect<N, PictureError> => {
      const tiles = Tiles.of(given)
      if (tiles.length === 0) return Effect.succeed(given)
      return Effect.map(
        Effect.forEach(tiles, (tile) => Effect.forEach(tile.children, (child) => node(child, around, boxes))),
        (children) => DrawnBy.carry(given, Tiles.replace(given, children)),
      )
    }
    const node = (
      given: Scene.Node,
      around: ReadonlyArray<NestFrame>,
      boxes: Laying.Laid["boxes"],
    ): Effect.Effect<Scene.Node, PictureError> => {
      switch (given._tag) {
        case "Group":
          return group(given, around, boxes)
        case "Instances":
        case "Pixels": {
          const replace = (input: DrawnBy.DrawingInput) =>
            Effect.map(
              Effect.forEach(input.children, (child) => node(child, around, boxes)),
              (children) => ({ ...input, children }),
            )
          if (given.inputs === undefined) return Effect.succeed(given)
          return Effect.map(Effect.forEach(given.inputs, replace), (inputs) => DrawnBy.withInputs(given, inputs))
        }
        case "Video": {
          const nested = nestPictures.get(given.asset)
          if (nested === undefined) return Effect.succeed(given)
          const frame = FrameIndex.make(nestFrame(given.time, fps, nested.timing.end))
          const current = { nest: given.asset, frame }
          const from = around.findIndex((entry) => entry.nest === current.nest && entry.frame === current.frame)
          if (from >= 0) {
            return Effect.fail(
              new FrameError({
                reason: new NestInsideItselfError({ through: [current, ...around.slice(from + 1), current] }),
              }),
            )
          }
          return nested.withOverlays(frame).pipe(
            Effect.flatMap((drawn) => {
              checked &&= Decoded.has(drawn)
              return group(drawn.root, [...around, current], boxesOf(drawn))
            }),
            // The view that drew the video draws the nest in its place.
            Effect.map((root) =>
              DrawnBy.carry(
                given,
                placement(given, boxes.get(given) ?? { x: 0, y: 0, ...nested.viewport }, nested.viewport, root),
              ),
            ),
          )
        }
        default:
          return painted(given, around, boxes)
      }
    }
    const group = (
      given: Scene.Group,
      around: ReadonlyArray<NestFrame>,
      boxes: Laying.Laid["boxes"],
    ): Effect.Effect<Scene.Group, PictureError> =>
      Effect.map(
        Effect.all({
          style: painted(given, around, boxes),
          inputs:
            given.inputs === undefined
              ? Effect.undefined
              : Effect.forEach(given.inputs, (input) =>
                  Effect.map(
                    Effect.forEach(input.children, (child) => node(child, around, boxes)),
                    (children) => ({ ...input, children }),
                  ),
                ),
          children: Effect.forEach(given.children, (child) => node(child, around, boxes)),
          mask:
            given.mask === undefined
              ? Effect.undefined
              : Effect.forEach(given.mask, (child) => node(child, around, boxes)),
        }),
        ({ children, mask, style, inputs }) =>
          DrawnBy.carry(given, {
            ...style,
            children,
            ...(inputs === undefined ? {} : { inputs }),
            ...(mask === undefined ? {} : { mask }),
          }),
      )
    return Effect.map(group(picture.root, ancestors, boxesOf(picture)), (root) => {
      const drawn = Scene.Frame({ width: picture.width, height: picture.height, root })
      return checked ? Decoded.mark(drawn) : drawn
    })
  }
