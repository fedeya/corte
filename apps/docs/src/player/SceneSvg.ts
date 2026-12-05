import type * as Scene from "@corte/core/Scene"
import type { Html } from "effect/ui/html"

// Draws a corte scene frame with Effect UI's SVG elements: the same IR the MP4 renderer
// rasterizes, live in the page. Gradients and clips go to <defs> under ids unique to `id`.

// A transform and a clip have no tag: each is one of two shapes, told apart by the key only one of
// them has, which counts only when it's set.
const isMatrix = (transform: Scene.Transform): transform is Scene.Matrix =>
  "matrix" in transform && transform.matrix !== undefined
const isClipPath = (clip: Scene.Clip): clip is typeof Scene.ClipPath.Type => "d" in clip && clip.d !== undefined

// In corte's order: around the origin, scaled, slanted by skewX then skewY, then turned. SVG
// applies the list from the right, so the turn is written first.
const transformOf = (node: Scene.Group) => {
  const operations: Array<string> = []
  if (node.translate !== undefined) operations.push(`translate(${node.translate.x} ${node.translate.y})`)
  const transform = node.transform
  if (transform !== undefined && isMatrix(transform)) operations.push(`matrix(${transform.matrix.join(" ")})`)
  else if (transform !== undefined) {
    const { scale, scaleX, scaleY, skewX, skewY, rotation, origin } = transform
    if (origin !== undefined) operations.push(`translate(${origin.x} ${origin.y})`)
    if (rotation !== undefined) operations.push(`rotate(${rotation})`)
    if (skewY !== undefined) operations.push(`skewY(${skewY})`)
    if (skewX !== undefined) operations.push(`skewX(${skewX})`)
    if (scaleX !== undefined || scaleY !== undefined) {
      operations.push(`scale(${(scale ?? 1) * (scaleX ?? 1)} ${(scale ?? 1) * (scaleY ?? 1)})`)
    } else if (scale !== undefined) operations.push(`scale(${scale})`)
    if (origin !== undefined) operations.push(`translate(${-origin.x} ${-origin.y})`)
  }
  return operations.join(" ")
}

export const SceneSvg = <M>(h: Html.H<M>, scene: Scene.Frame, id: string) => {
  // Concrete element types: ReturnType of the generic builders would infer unknown requirements.
  const linear = () => h.linearGradient.attrs({})
  const radial = () => h.radialGradient.attrs({})
  const clipping = () => h.clipPath.attrs({})
  type Definition = ReturnType<typeof linear> | ReturnType<typeof radial> | ReturnType<typeof clipping>
  const defs: Array<Definition> = []
  const clips: Array<Definition> = []
  const curve = () => h.path.attrs({})
  const curves: Array<ReturnType<typeof curve>> = []

  const fill = (value: Scene.Fill | undefined): string => {
    if (value === undefined) return "none"
    if (typeof value === "string") return value
    const gradient = `${id}-g${defs.length}`
    const stops = value.stops.map((stop) =>
      h.stop.attrs({
        offset: String(stop.offset),
        "stop-color": stop.color,
        "stop-opacity": String(stop.opacity ?? 1),
      }),
    )
    defs.push(
      value._tag === "Linear"
        ? h.linearGradient
            .attrs({
              id: gradient,
              gradientUnits: "userSpaceOnUse",
              x1: String(value.from.x),
              y1: String(value.from.y),
              x2: String(value.to.x),
              y2: String(value.to.y),
            })
            .children(...stops)
        : h.radialGradient
            .attrs({
              id: gradient,
              gradientUnits: "userSpaceOnUse",
              cx: String(value.center.x),
              cy: String(value.center.y),
              r: String(value.radius),
              gradientTransform:
                value.radiusY === undefined || value.radius === 0
                  ? ""
                  : `translate(${value.center.x} ${value.center.y}) scale(1 ${value.radiusY / value.radius}) ` +
                    `translate(${-value.center.x} ${-value.center.y})`,
            })
            .children(...stops),
    )
    return `url(#${gradient})`
  }

  const paint = ({ fill: interior, fillOpacity, stroke, opacity }: Scene.ShapeStyle) => ({
    fill: fill(interior),
    "fill-opacity": String(fillOpacity ?? 1),
    stroke: stroke?.color ?? "none",
    "stroke-width": String(stroke?.width ?? 0),
    "stroke-linecap": stroke?.cap ?? "butt",
    "stroke-linejoin": stroke?.join ?? "miter",
    "stroke-miterlimit": String(stroke?.miterLimit ?? 4),
    "stroke-dasharray": stroke?.dash?.join(" ") ?? "none",
    "stroke-dashoffset": String(stroke?.dashOffset ?? 0),
    "stroke-opacity": String(stroke?.opacity ?? 1),
    opacity: String(opacity ?? 1),
  })

  // How a text's glyphs look, in lines or along a curve.
  const look = ({ fontSize, fill: interior, opacity, anchor, family }: Scene.GlyphStyle) => ({
    "font-size": String(fontSize),
    fill: fill(interior),
    opacity: String(opacity ?? 1),
    "text-anchor": anchor ?? "start",
    "font-family": family ?? "Inter",
  })

  // A concrete group type: ReturnType of the generic `h.g` would infer unknown requirements.
  const blank = () => h.g.attrs({})
  const draw = (node: Scene.Node): ReturnType<typeof blank> => {
    switch (node._tag) {
      case "Group": {
        const children = node.children.map(draw)
        const group = h.g.attrs({ transform: transformOf(node), opacity: String(node.opacity ?? 1) })
        if (node.clip === undefined) return group.children(...children)
        const clip = `${id}-c${clips.length}`
        const area = node.clip
        clips.push(
          h.clipPath
            .attr("id", clip)
            .children(
              isClipPath(area)
                ? h.path.attrs({ d: area.d })
                : h.rect.attrs({
                    x: String(area.x),
                    y: String(area.y),
                    width: String(area.width),
                    height: String(area.height),
                    rx: String(area.radius ?? 0),
                  }),
            ),
        )
        return group.children(h.g.attr("clip-path", `url(#${clip})`).children(...children))
      }
      case "Rect": {
        const { x, y, width, height, radius, radiusY } = node
        return h.g.children(
          h.rect.attrs({
            x: String(x),
            y: String(y),
            width: String(width),
            height: String(height),
            rx: String(radius ?? radiusY ?? 0),
            ...(radiusY === undefined ? {} : { ry: String(radiusY) }),
            ...paint(node),
          }),
        )
      }
      case "Ellipse": {
        const { cx, cy, rx, ry } = node
        return h.g.children(
          h.ellipse.attrs({ cx: String(cx), cy: String(cy), rx: String(rx), ry: String(ry), ...paint(node) }),
        )
      }
      case "Path":
        return h.g.children(h.path.attrs({ d: node.d, "fill-rule": node.fillRule ?? "nonzero", ...paint(node) }))
      case "TextPath": {
        // Text along a curve: the browser sets each glyph on it, as resvg and Skia do.
        const { x, y } = node
        const { d, offset } = node.path
        const curve = `${id}-t${curves.length}`
        curves.push(h.path.attrs({ id: curve, d }))
        return h.g.children(
          h.svgText
            .attrs({ ...look(node), transform: `translate(${x} ${y})` })
            .children(
              h.textPath.attrs({ href: `#${curve}`, startOffset: `${(offset ?? 0) * 100}%` }).children(node.text),
            ),
        )
      }
      case "Text": {
        // Boxes, badges, wrapping and stacks are laid out from font metrics the page doesn't load;
        // the demo uses none of them, and draws one line per text node.
        const { x, y } = node
        const runs = node.runs ?? [{ text: node.text }]
        return h.g.children(
          h.svgText
            .attrs({ ...look(node), x: String(x), y: String(y) })
            .children(
              ...runs.map((run) =>
                h.tspan
                  .attrs({
                    ...(run.fill === undefined ? {} : { fill: fill(run.fill) }),
                    ...(run.family === undefined ? {} : { "font-family": run.family }),
                    ...(run.fontSize === undefined ? {} : { "font-size": String(run.fontSize) }),
                    opacity: String(run.opacity ?? 1),
                  })
                  .children(run.text),
              ),
            ),
        )
      }
      case "Image":
      case "Video":
      case "Pixels":
        return blank()
    }
  }

  const content = draw(scene.root)
  return h.svg
    .class("scene")
    .attrs({ viewBox: `0 0 ${scene.width} ${scene.height}`, role: "img", "aria-label": "A corte frame, drawn live" })
    .children(h.defs.children(...defs, ...clips, ...curves), content)
}
