import * as Result from "effect/Result"
import { Resolution } from "@corte/shapes/Grid"
import type { Mesh, Shape } from "@corte/core/Space"
import * as Geometry from "../space.ts"

// A point cloud draws a template Space makes, so it never reaches here.
type Primitive = Exclude<Shape, { readonly kind: "text" | "points" | "isosurface" }>

export const build = (shape: Primitive): Mesh => {
  const skin = surface(shape)
  if (!("wall" in shape)) return skin
  const solid = Geometry.thicken(skin, shape.wall)
  if (Result.isFailure(solid)) throw solid.failure
  return solid.success
}

const surface = (shape: Primitive): Mesh => {
  switch (shape.kind) {
    case "box":
      return Geometry.box(shape)
    case "sphere":
      return Geometry.sphere(shape)
    // A sprite and a ribbon have fixed topology. The per-view vertex
    // stage supplies the size and positions from the current sample.
    case "sprite":
      return Geometry.plane()
    case "ribbon":
      return Geometry.plane({ resolution: Resolution.make({ columns: 1, rows: shape.points.length - 1 }) })
    case "plane":
      return Geometry.plane(shape)
    case "cylinder":
      return Geometry.cylinder(shape)
    case "extrude":
      return Geometry.extrude(shape)
    case "lathe":
      return Geometry.lathe(shape)
    case "tube":
      return Geometry.tube(shape)
    case "sweep":
      return Geometry.sweep(shape)
    case "loft":
      return Geometry.loft(shape)
  }
}
