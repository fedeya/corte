import * as SvgPath from "@corte/shapes/SvgPath"
import type * as Scene from "../scene.ts"
import type * as Metrics from "../text/metrics.ts"
import * as Drawn from "./drawn.ts"
import * as Geometry from "./geometry.ts"
import { withEffects, radiusOf, type Paints } from "./paint.ts"
import { bound, naturally, type BoxNode, type Room, type Sized, type Sizing } from "./sizing.ts"
import type { Groups } from "./groups.ts"
import type { Diagnostics, Where } from "./diagnostics.ts"

/** The natural sizes of the pictures a frame draws, by asset: images, videos and nests. */
export type Sizes = Pick<ReadonlyMap<string, Scene.Viewport>, "get">

export const leafLayout = ({
  sizes,
  fonts,
  sizing: { own, aspectKept, aspectSized },
  warn,
  paints: { paintOf, glyphsOf },
  groups: { layGroup, layInside },
}: {
  readonly sizes: Sizes
  readonly fonts: Metrics.Fonts
  readonly sizing: Pick<Sizing, "own" | "aspectKept" | "aspectSized">
  readonly warn: Diagnostics["warn"]
  readonly paints: Pick<Paints, "paintOf" | "glyphsOf">
  readonly groups: Groups
}) => {
  const leafOf = (
    node: Scene.Rect | Scene.Ellipse | Scene.Instances | Scene.Pixels | Scene.Image | Scene.Video,
    x: number,
    y: number,
    width: number,
    height: number,
    where: Where,
  ): Drawn.Node => {
    switch (node._tag) {
      case "Rect":
        return {
          _tag: "Rect",
          x,
          y,
          width,
          height,
          ...radiusOf(node.radius, width, height),
          ...paintOf(node, x, y, width, height),
        }
      case "Ellipse":
        return {
          _tag: "Ellipse",
          cx: x + width / 2,
          cy: y + height / 2,
          rx: width / 2,
          ry: height / 2,
          ...paintOf(node, x, y, width, height),
        }
      case "Image":
      case "Video":
        return {
          ...(node._tag === "Image"
            ? { _tag: "Image" as const, asset: node.asset }
            : { _tag: "Video" as const, asset: node.asset, time: node.time }),
          x,
          y,
          width,
          height,
          ...(node.fit === undefined ? {} : { fit: node.fit }),
          ...(node.sampling === undefined ? {} : { sampling: node.sampling }),
          ...(node.opacity === undefined ? {} : { opacity: node.opacity }),
        }
      case "Instances": {
        const inputs = node.inputs.map(({ name, children }, index) => {
          const at = {
            at: `${where.at} › ${name === "" ? "instance" : "variant " + name}`,
            node: `${where.node}:${index}`,
          }
          // A template sizes itself like an overlap group. The batch box clips
          // the copies and never forces them to grow to the size of the frame.
          const sized = layGroup(
            { _tag: "Group", children },
            {
              width: undefined,
              height: undefined,
              tightWidth: false,
              tightHeight: false,
              basisWidth: undefined,
              basisHeight: undefined,
            },
            at,
          )
          const drawn = sized.emit(0, 0)
          const ink = Geometry.paintedOf(drawn, fonts)
          // Pad both sides equally so a shadow or stroke cannot move the pivot.
          const extent = (length: number, low = 0, high = length) =>
            Math.max(1, Math.ceil(length + 2 * Math.max(0, -low, high - length)))
          const w = extent(sized.width, ink?.left, ink?.right)
          const h = extent(sized.height, ink?.top, ink?.bottom)
          const dx = (w - sized.width) / 2,
            dy = (h - sized.height) / 2
          const root = dx === 0 && dy === 0 ? drawn : Drawn.Group({ translate: { x: dx, y: dy }, children: [drawn] })
          return { name, width: w, height: h, children: [root] }
        })
        return {
          _tag: "Instances",
          x,
          y,
          width,
          height,
          placements: node.placements,
          inputs,
          sampling: node.sampling,
          blendCopies: node.blendCopies,
          opacity: node.opacity,
        }
      }
      case "Pixels": {
        const inputs = node.inputs?.map((input, index) => ({
          name: input.name,
          ...(input.width === "fill"
            ? { width, height, followsSource: true }
            : { width: input.width, height: input.height }),
          // A texture is its contents' frame: what it holds is laid out there as a frame's root is,
          // and painted in the order of their `zIndex`.
          ...layInside(
            input.children,
            input.width === "fill" ? width : input.width,
            input.height === "fill" ? height : input.height,
            { at: `${where.at} › texture[${index}] "${input.name}"`, node: `${where.node}:${index}` },
            ".",
            { direction: "overlap", fit: "expand" },
          ),
        }))
        return {
          _tag: "Pixels",
          source: node.source,
          ...(node.params === undefined ? {} : { params: node.params }),
          x,
          y,
          width,
          height,
          ...(node.resolution === undefined ? {} : { resolution: node.resolution }),
          ...(node.sampling === undefined ? {} : { sampling: node.sampling }),
          ...(node.opacity === undefined ? {} : { opacity: node.opacity }),
          ...(inputs === undefined ? {} : { inputs }),
        }
      }
    }
  }

  return (node: Exclude<BoxNode, Scene.Text | Scene.Group>, room: Room, where: Where): Sized => {
    switch (node._tag) {
      case "Rect":
      case "Ellipse":
      case "Instances":
      case "Pixels": {
        const sized = aspectSized(node, own(node, "width", room, where), own(node, "height", room, where), room, where)
        const width = sized.width ?? 0
        const height = sized.height ?? 0
        return {
          width,
          height,
          emit: withEffects(node, { width, height }, (x, y) => leafOf(node, x, y, width, height, where)),
        }
      }
      case "Path": {
        const outline = SvgPath.extent(node.d)
        const viewBox = node.viewBox
        const natural =
          viewBox === undefined
            ? { width: Math.max(0, outline?.right ?? 0), height: Math.max(0, outline?.bottom ?? 0) }
            : { width: viewBox.width, height: viewBox.height }
        const givenW = own(node, "width", room, where)
        const givenH = own(node, "height", room, where)
        const aspect = node.aspect ?? (viewBox === undefined ? undefined : natural.width / natural.height)
        let width: number
        let height: number
        if (givenW === undefined && givenH === undefined) {
          if (viewBox === undefined) {
            width = bound(node, "width", natural.width)
            height = bound(node, "height", natural.height)
          } else {
            // Its viewBox's width, at the aspect it's given or its own, scaled into the room and its
            // bounds, keeping that aspect.
            const base =
              node.aspect === undefined ? natural : { width: natural.width, height: natural.width / node.aspect }
            ;({ width, height } = naturally(node, base, room))
          }
        } else {
          const kept = aspect === undefined ? undefined : aspectKept(node, aspect, givenW, givenH, room, where)
          width = kept?.width ?? givenW ?? bound(node, "width", natural.width)
          height = kept?.height ?? givenH ?? bound(node, "height", natural.height)
        }
        return {
          width,
          height,
          emit: withEffects(node, { width, height }, (x, y) => {
            const scaleX = viewBox === undefined ? 1 : width / natural.width
            const scaleY = viewBox === undefined ? 1 : height / natural.height
            return {
              _tag: "Path",
              d: SvgPath.mapped(node.d, {
                scaleX,
                scaleY,
                moveX: x - (viewBox?.x ?? 0) * scaleX,
                moveY: y - (viewBox?.y ?? 0) * scaleY,
              }),
              ...paintOf(node, x, y, width, height),
              ...(node.fillRule === undefined ? {} : { fillRule: node.fillRule }),
            }
          }),
        }
      }
      case "TextPath": {
        const bounds = (["minWidth", "maxWidth", "minHeight", "maxHeight"] as const).filter(
          (key) => node[key] !== undefined,
        )
        if (bounds.length > 0) {
          warn(
            where,
            "ignored",
            `text along a curve follows its curve, unwrapped and unshrunk, so its ${bounds.join(" and ")} has no say on it: remove ${bounds.length === 1 ? "it" : "them"}, or change the curve`,
          )
        }
        const outline = SvgPath.extent(node.path.d)
        const curve = { ...node, minWidth: undefined, maxWidth: undefined, minHeight: undefined, maxHeight: undefined }
        const width = own(curve, "width", room, where) ?? Math.max(0, outline?.right ?? 0)
        const height = own(curve, "height", room, where) ?? Math.max(0, outline?.bottom ?? 0)
        return {
          width,
          height,
          emit: withEffects(node, { width, height }, (x, y) => ({
            _tag: "TextPath",
            x,
            y,
            path: node.path,
            text: node.text,
            // Drawn moved to (x, y), its gradient is in the curve's own coordinates.
            ...glyphsOf(node, 0, 0, width, height),
          })),
        }
      }
      case "Image":
      case "Video": {
        const natural = sizes.get(node.asset) ?? { width: 0, height: 0 }
        const givenW = own(node, "width", room, where)
        const givenH = own(node, "height", room, where)
        let width: number
        let height: number
        if (givenW === undefined && givenH === undefined && natural.width > 0 && natural.height > 0) {
          // Its natural width, at the aspect it's given or its own, scaled down into the room and its
          // most, keeping that aspect.
          const base =
            node.aspect === undefined ? natural : { width: natural.width, height: natural.width / node.aspect }
          ;({ width, height } = naturally(node, base, room))
        } else {
          const aspect = node.aspect ?? (natural.height > 0 ? natural.width / natural.height : 1)
          const kept = aspectKept(node, aspect, givenW, givenH, room, where)
          width = kept?.width ?? 0
          height = kept?.height ?? 0
        }
        return {
          width,
          height,
          emit: withEffects(node, { width, height }, (x, y) => leafOf(node, x, y, width, height, where)),
        }
      }
    }
  }
}
