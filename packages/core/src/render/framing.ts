import { pictureFit } from "../internal/picture-fit.ts"
import type * as Scene from "../scene.ts"
import type * as Drawn from "./drawn.ts"
import { compose, identity, transformAffine } from "./affine.ts"
import { sides } from "./padding.ts"

/** Only the picture's own crop changes which source pixels it contains. An ancestor clip
 * (including a camera) can hide a point now without invalidating the reference to it. */
export const fitted = (
  region: NonNullable<Scene.AnchorRef["region"]>,
  node: Scene.Node | undefined,
  box: Drawn.Box,
  sizes: Pick<ReadonlyMap<string, Scene.Viewport>, "get">,
): Drawn.Box | string => {
  const picture =
    node?._tag === "Group" ? node.nestedPicture : node?._tag === "Image" || node?._tag === "Video" ? node : undefined
  if (picture === undefined) return "region() needs an image or video: use box() for a drawing's layout"
  const source = "asset" in picture ? sizes.get(picture.asset) : picture
  if (!source || !(source.width > 0 && source.height > 0 && box.width > 0 && box.height > 0)) {
    return "region() needs a loaded picture with a positive source and layout size"
  }
  const { scaleX, scaleY, x, y } = pictureFit(source, box, picture.fit)
  if (region === "picture") {
    return {
      x: Math.max(0, x),
      y: Math.max(0, y),
      width: Math.min(box.width, source.width * scaleX),
      height: Math.min(box.height, source.height * scaleY),
    }
  }
  const { left, top, right, bottom } = region
  if (!(left >= 0 && top >= 0 && right > left && bottom > top && right <= source.width && bottom <= source.height)) {
    return `give region() a non-empty rectangle within the ${source.width}×${source.height} source picture`
  }
  const tolerance = 1e-6
  if (
    x + left * scaleX < -tolerance ||
    y + top * scaleY < -tolerance ||
    x + right * scaleX > box.width + tolerance ||
    y + bottom * scaleY > box.height + tolerance
  ) {
    return 'the picture crops this region: use fit: "contain" or choose a region within the visible source'
  }
  return { x: x + left * scaleX, y: y + top * scaleY, width: (right - left) * scaleX, height: (bottom - top) * scaleY }
}

const fit = (
  target: Scene.FrameTarget,
  viewport: Scene.Viewport,
  point: (anchor: Scene.AnchorRef) => Drawn.Point | undefined,
) => {
  const padding = sides(target.padding)
  const width = viewport.width - padding.left - padding.right
  const height = viewport.height - padding.top - padding.bottom
  if (width <= 0 || height <= 0) return "give the camera a positive size with room left after padding"
  let bounds: Scene.Region
  const subject = target.fit === undefined ? target : target.fit
  if (subject.fixed !== undefined) bounds = subject.fixed
  else {
    const xs: Array<number> = []
    const ys: Array<number> = []
    for (const anchor of subject.corners) {
      const p = point(anchor)
      if (p === undefined) return undefined
      xs.push(p.x)
      ys.push(p.y)
    }
    bounds = { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }
  }
  const { left, top, right, bottom } = bounds
  if (!(right > left && bottom > top)) return "give the camera a target with positive width and height after transforms"
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    offsetX: (padding.right - padding.left) / 2,
    offsetY: (padding.bottom - padding.top) / 2,
    zoom: Math.min(width / (right - left), height / (bottom - top)),
  }
}

export const resolve = (
  framing: Scene.Framing,
  box: Drawn.Box,
  point: (anchor: Scene.AnchorRef) => Drawn.Point | undefined,
): Drawn.Camera | string | undefined => {
  const viewport = { width: box.width, height: box.height }
  const from = fit(framing._tag === "Hold" ? framing.target : framing.from, viewport, point)
  if (from === undefined || typeof from === "string") return from
  let { x, y, zoom, offsetX, offsetY } = from
  if (framing._tag === "Move") {
    const to = fit(framing.to, viewport, point)
    if (to === undefined || typeof to === "string") return to
    const p = framing.panProgress
    zoom *= (to.zoom / zoom) ** framing.zoomProgress
    // The anchored center has zero displacement at its own end, before margins.
    // Interpolate its displacement at the other end in viewport pixels, then undo
    // the current zoom. Margins already live in viewport pixels in all three cases.
    const travel =
      framing.anchor === "to" ? 1 - (1 - p) * (from.zoom / zoom) : framing.anchor === "from" ? p * (to.zoom / zoom) : p
    x += (to.x - x) * travel
    y += (to.y - y) * travel
    offsetX += (to.offsetX - offsetX) * p
    offsetY += (to.offsetY - offsetY) * p
  }
  x += offsetX / zoom
  y += offsetY / zoom
  if (!(zoom > 0 && [zoom, x * zoom, y * zoom].every(Number.isFinite))) {
    return "check the camera target size and easing: zoom must stay positive and finite"
  }
  return { viewport, zoom, center: { x, y } }
}

/** Applied once to the stage. Both attachments and the painter read this same transform. */
export const aim = (group: Drawn.Group, camera: Drawn.Camera): Drawn.Group => {
  const { zoom, viewport, center } = camera
  const { a, b, c, d, e, f } = compose(group.transform === undefined ? identity : transformAffine(group.transform), {
    a: zoom,
    b: 0,
    c: 0,
    d: zoom,
    e: viewport.width / 2 - center.x * zoom,
    f: viewport.height / 2 - center.y * zoom,
  })
  return { ...group, camera, transform: { matrix: [a, b, c, d, e, f] } }
}
