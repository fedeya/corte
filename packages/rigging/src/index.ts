/**
 * Pose chains of fixed-length links toward a target, with a limit on how far each joint bends: two
 * links in a 2D drawing, or any number in 3D, holding their tip to a contact on a moving surface
 * and saying by how much they miss it.
 *
 * @category authoring
 */
export * as Kinematics from "./kinematics.ts"
/**
 * Pose a reusable 2D drawing with named joints, target-driven limbs, and deformable SVG paths.
 *
 * @category authoring
 */
export * as Rig2D from "./rig-2d.ts"
