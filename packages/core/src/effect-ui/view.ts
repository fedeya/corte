// Effect UI operations shared by the video and spatial vocabularies.
export { stateless } from "./stateless.ts"
export type { Provided } from "./shared.ts"
export {
  type DrawnInput,
  type NonText,
  type SizedTexture,
  heldProp,
  spatialTextures,
  texturesProp,
  texturesTag,
} from "./elements.ts"
export { type SceneTreeError, treeError } from "./errors.ts"
export { ownerOf } from "./host.ts"
export { type Drawing, resolveBindings } from "./compiler/inputs.ts"
export { drawnIn, type ElementNode, fieldsOf, templatesOf, visible, type VisibleNode } from "./compiler/tree.ts"
export { Bindings, isBindings } from "../pixels/sources.ts"
export { builder, finish } from "./instances.ts"
export { type Choices, type Rows, type Stage, check } from "../scene/instances.ts"
export { definition } from "../scene/deformation.ts"
export { decoder, decodeUnknownEffect } from "../internal/quick.ts"
