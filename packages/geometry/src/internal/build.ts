import type { Mesh, Shape } from "@corte/core/Space"
import * as Geometry from "../space.ts"

export const build = (shape: Exclude<Shape, { readonly kind: "text" }>): Mesh => {
  switch (shape.kind) {
    case "box":
      return Geometry.box(shape)
    case "sphere":
      return Geometry.sphere(shape)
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
  }
}
