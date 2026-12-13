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
  type PointBuffer,
} from "./resources.ts"
export { Attribute, BoundShader, type Definition } from "./shader.ts"
export { placed, Share } from "./pose.ts"
export { CameraNode, perspectiveNear } from "./camera.ts"
export { components } from "../pixels/uniforms.ts"
export { Color, Opaque, channels, parseOpaque } from "../scene/color.ts"
export { type Row, check as checkVariants, counts as variantCounts, byVariant } from "../scene/instances.ts"
export { definition, type Registered } from "../scene/deformation.ts"
export { Faces } from "../assets/faces.ts"
export { checkInputs, picture as pixelsSource, type InputKeys } from "../pixels/sources.ts"
