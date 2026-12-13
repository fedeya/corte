/**
 * Measure, cut and edit vector paths. Combine and offset filled regions. Both can be read from SVG
 * path data and drawn with `h.path.source`.
 *
 * @category authoring
 */
export * as Path from "./path.ts"
/**
 * Place points on a grid, along a path or inside a filled area. Each has an identity to key
 * variation by, whether it places a drawing, starts a motion or sets a control point.
 *
 * @category authoring
 */
export * as Points from "./points.ts"
/**
 * Build meshes for spatial views from geometric primitives, profiles and paths.
 *
 * @category authoring
 */
export * as Space from "./space.ts"
