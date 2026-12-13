// Contracts and operations shared with the world compiler and renderer in Space.
export type * from "./inspection.ts"
export {
  drawingName,
  isResource,
  Resource,
  picture,
  model,
  sky,
  type Sampling,
  type Models,
  Receiving,
  isImageFile,
  drawnPixelated,
  isPlane,
} from "./resources.ts"
export { type Definition, mapRole, sameProgram } from "./shader.ts"
export * as Math3D from "./math.ts"
export { type Run, materialOver, runsOf } from "./surfaces.ts"
export { components } from "../pixels/uniforms.ts"
export { parseOpaque } from "../scene/color.ts"
export { counts as variantCounts, byVariant } from "../scene/instances.ts"
export { definition, type Registered } from "../scene/deformation.ts"
export { Faces } from "../assets/faces.ts"
export { checkInputs, picture as pixelsSource, type InputKeys } from "../pixels/sources.ts"
