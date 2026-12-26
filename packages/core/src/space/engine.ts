// Core supplies the data contracts and the film services used by Space.
export type * from "./inspection.ts"
export {
  isResource,
  Resource,
  type Sampling,
  type Models,
  Receiving,
  isImageFile,
  isPlane,
  maxPoints,
} from "./resources.ts"
export {
  Attribute,
  BoundShader,
  type CameraRole,
  ComputedColumn,
  type ComputeRun,
  DataBinding,
  type GridBinding,
  type Definition,
  type InputShape,
  type SimulationRead,
} from "./shader.ts"
export { position as stepAt } from "../time/simulation.ts"
export { Forward, Hinge, placed, Share, Slide } from "./pose.ts"
export { CameraNode, perspectiveNear } from "./camera.ts"
export {
  floatsOf,
  halves,
  isWhole,
  numbersOf,
  type ParamShape,
  shapeOf,
  shapeOfWgsl,
  slotsOf,
  wgslType,
} from "../pixels/uniforms.ts"
export { Color, Opaque, channels, linearChannels, parseOpaque } from "../scene/color.ts"
export { type Row, check as checkVariants, counts as variantCounts, byVariant } from "../scene/instances.ts"
export { definition, type Registered } from "../scene/deformation.ts"
export { Faces } from "../assets/faces.ts"
export { checkInputs, picture as pixelsSource, type InputKeys } from "../pixels/sources.ts"
export * from "./columns.ts"
