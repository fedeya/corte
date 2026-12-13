import * as Spatial from "./space.ts"
import { spatialTextures } from "./elements.ts"
import { source } from "../space/source.ts"
import type { Mesh, Shape } from "../space.ts"

/** Bind geometry construction to the spatial vocabulary. */
export const vocabulary = (build: (shape: Exclude<Shape, { readonly kind: "text" }>) => Mesh) =>
  Spatial.vocabulary(source<string, string>("corte/Space", { meshes: {}, build }), spatialTextures)
