import { FORMAT_VERSION, type BoneData, type OpenBoneDocument } from "@openbone/core"
import { Skeleton, type Bone } from "@openbone/runtime"
import * as Cause from "effect/Cause"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Path from "./internal/rig-2d-path.ts"
import * as Kinematics from "./kinematics.ts"

const Point = Kinematics.ReachOptions.fields.root
type Point = typeof Point.Type
const Joint = Schema.Struct({ rest: Point, parent: Schema.optionalKey(Schema.NonEmptyString) })
const Chain = Schema.Struct({
  joints: Schema.Tuple([Schema.NonEmptyString, Schema.NonEmptyString, Schema.NonEmptyString]),
  bend: Kinematics.ReachOptions.fields.bend,
  jointAngle: Kinematics.ReachOptions.fields.jointAngle,
})
const Art = Schema.Struct({
  d: Schema.NonEmptyString,
  chain: Schema.NonEmptyString,
  blendWidth: Schema.Finite.check(Schema.isGreaterThan(0)),
})
const decodeDefinition = Schema.decodeUnknownResult(
  Schema.Struct({
    joints: Schema.Record(Schema.NonEmptyString, Joint),
    chains: Schema.optionalKey(Schema.Record(Schema.NonEmptyString, Chain)),
    paths: Schema.optionalKey(Schema.Record(Schema.NonEmptyString, Art)),
  }),
)

/**
 * The drawing at rest. Each joint's `rest` is its absolute point in the drawing, with +x right
 * and +y down. Give every joint except the single root its parent's name. A chain lists three
 * consecutive joints and owns rotation of the first two while reaching. One chain can start at
 * another's tip or farther down its branch. Each solved joint belongs to one chain. A path's
 * `d` is SVG path data in the same drawing space. `blendWidth` is the width in drawing pixels of
 * the transition between the two links, centered on the middle joint. Use a rest pose where the
 * links meet at the middle joint and extend into different parts of the drawing.
 *
 * @also bind pose, bone hierarchy
 * @category models
 */
export type Definition<JointName extends string, ChainName extends string, PathName extends string> = {
  /**
   * The joints by name: each its absolute `rest` point in the drawing, +y down, and, but for the
   * root, its `parent`'s name.
   */
  readonly joints: Readonly<
    Record<JointName, Omit<typeof Joint.Type, "parent"> & { readonly parent?: NoInfer<JointName> }>
  >
  /**
   * The limbs that reach for targets, by name: each names three consecutive joints, `joints`, the
   * side its middle joint bends to, `bend` (`"left"` or `"right"`), and optionally how far it may
   * bend, `jointAngle`, as `Kinematics.reach` takes them.
   */
  readonly chains?: Readonly<
    Record<
      ChainName,
      Omit<typeof Chain.Type, "joints"> & {
        readonly joints: readonly [NoInfer<JointName>, NoInfer<JointName>, NoInfer<JointName>]
      }
    >
  >
  /**
   * The artwork that bends with a chain, by name: SVG path data, `d`, in the drawing's space, the
   * `chain` it follows, and `blendWidth`, how many pixels round the middle joint it bends over.
   */
  readonly paths?: Readonly<Record<PathName, Omit<typeof Art.Type, "chain"> & { readonly chain: NoInfer<ChainName> }>>
} & ([ChainName] extends [never] ? unknown : { readonly chains: Readonly<Record<ChainName, typeof Chain.Type>> }) &
  ([PathName] extends [never] ? unknown : { readonly paths: Readonly<Record<PathName, typeof Art.Type>> })

const Frame = Schema.Struct({
  root: Schema.optionalKey(Schema.Struct({ at: Point })),
  rotations: Schema.optionalKey(Schema.Record(Schema.NonEmptyString, Schema.Finite)),
  targets: Schema.optionalKey(Schema.Record(Schema.NonEmptyString, Point)),
})
const decodeFrame = Schema.decodeUnknownResult(Frame)

/**
 * A frame's directions for the rig. `root.at` places the root in the drawing and defaults to
 * the root's rest point. `rotations` adds local clockwise rotation in degrees relative to rest.
 * `targets` puts named chains to work toward points in the drawing. A target takes precedence
 * over manual rotation on its two solved joints. An omitted target leaves that chain in the
 * pose it inherits from its ancestors and manual rotations.
 *
 * @also ik target, joint rotations
 * @category models
 */
export interface Frame<JointName extends string, ChainName extends string> {
  /** Where the root goes in the drawing, `{ at }`: its rest point when left out. */
  readonly root?: NonNullable<typeof Frame.Type.root>
  /** Turns by joint, clockwise in degrees from rest, added to what the joint inherits. */
  readonly rotations?: Readonly<Partial<Record<JointName, number>>>
  /** Points in the drawing that chains reach for, by chain: a hand to a cup, a foot to a step. */
  readonly targets?: [ChainName] extends [never] ? never : Readonly<Partial<Record<ChainName, Point>>>
}

/**
 * The drawing for a frame. Each joint includes its position and absolute clockwise rotation
 * from its rest axes. Paths are SVG path data in the posed drawing space. `reached` is populated
 * only for chains with a target. A chain held back by its limits reports `false` and its tip is
 * still available by name in `joints`.
 *
 * @category models
 */
export interface Pose<JointName extends string, ChainName extends string, PathName extends string> {
  /** Each joint's point, `at`, and its turn from rest, `rotation`: place a glove at the wrist's. */
  readonly joints: Readonly<Record<JointName, { readonly at: Point; readonly rotation: number }>>
  /** Each path posed, as SVG path data for `h.path.source`. */
  readonly paths: Readonly<Record<PathName, string>>
  /** For each chain given a target, whether its tip got there. */
  readonly reached: Readonly<Partial<Record<ChainName, boolean>>>
}

const evaluate = Symbol("corte/Rig2D")

/**
 * A prepared rig with its typed names and bound artwork. Share it between views and poses.
 *
 * @category models
 */
export interface Rig<JointName extends string, ChainName extends string, PathName extends string> {
  readonly [evaluate]: (frame: Frame<JointName, ChainName>) => Pose<JointName, ChainName, PathName>
}

const invalid = (operation: "make" | "pose", message: string): never => {
  throw new Cause.IllegalArgumentError(`Rig2D.${operation}: ${message}`)
}

const namedLike = <Name extends string, Definition>(authored: Readonly<Record<Name, Definition>> | undefined) => {
  const names = Object.keys(authored ?? {})
  return <Value>(output: Record<string, Value>): output is Record<string, Value> & Record<Name, Value> =>
    names.every((name) => Object.hasOwn(output, name))
}

const heading = (from: Point, to: Point) => (Math.atan2(from.y - to.y, to.x - from.x) * 180) / Math.PI
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)
const position = (bone: Bone): Point => ({ x: bone.worldX, y: -bone.worldY })
const finitePoint = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y)

const toBone = (name: string, parent: string | undefined, rest: Point, origin: Point): BoneData => ({
  id: name,
  name,
  parent: parent ?? null,
  x: rest.x - origin.x,
  y: origin.y - rest.y,
  length: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  shearX: 0,
  shearY: 0,
  inherit: "normal",
})

const noOffset = { x: 0, y: 0 }
const pathSlot = "artwork"
const document = (root: string, bones: Array<BoneData>): OpenBoneDocument => ({
  format: "openbone",
  version: FORMAT_VERSION,
  name: "corte rig",
  width: 0,
  height: 0,
  originX: 0,
  originY: 0,
  background: null,
  fps: 30,
  images: [],
  skeleton: {
    bones,
    slots: [{ id: pathSlot, name: pathSlot, bone: root, color: "#ffffff", attachment: null, blend: "normal" }],
    skins: [],
    ik: [],
    transform: [],
    path: [],
    physics: [],
  },
  events: [],
  animations: [],
  stateMachines: [],
  scripts: [],
})

/**
 * Prepares a joint hierarchy, chains, and artwork once. Throws `IllegalArgumentError` with the
 * joint, chain, or path name when its definition is invalid.
 *
 * ```ts
 * import { Rig2D } from "corte-video"
 *
 * const puppet = Rig2D.make({
 *   joints: {
 *     body: { rest: { x: 0, y: 0 } },
 *     shoulder: { parent: "body", rest: { x: 25, y: 0 } },
 *     elbow: { parent: "shoulder", rest: { x: 75, y: 0 } },
 *     wrist: { parent: "elbow", rest: { x: 125, y: 0 } },
 *   },
 *   chains: {
 *     arm: { joints: ["shoulder", "elbow", "wrist"], bend: "left", jointAngle: { min: 0, max: 120 } },
 *   },
 *   paths: {
 *     sleeve: { d: "M 20 -12 H 123 V 12 H 20 Z", chain: "arm", blendWidth: 30 },
 *   },
 * })
 *
 * export const waving = Rig2D.pose(puppet, {
 *   root: { at: { x: 130, y: 190 } },
 *   targets: { arm: { x: 220, y: 125 } },
 * })
 * ```
 *
 * @also armature, bones
 * @category constructors
 */
export const make = <
  const JointName extends string,
  const ChainName extends string = never,
  const PathName extends string = never,
>(
  definition: Definition<JointName, ChainName, PathName>,
): Rig<JointName, ChainName, PathName> => {
  const decoded = decodeDefinition(definition)
  if (Result.isFailure(decoded)) return invalid("make", decoded.failure.message)
  const joints = new Map(Object.entries(decoded.success.joints))
  const roots = [...joints].filter(([, joint]) => joint.parent === undefined)
  const rootEntry = roots[0]
  if (rootEntry === undefined || roots.length !== 1) return invalid("make", "the joints must have exactly one root")
  const [rootName, rootJoint] = rootEntry
  const getJoint = (name: string) => joints.get(name) ?? invalid("make", `unknown joint "${name}"`)

  const bones = new Map<string, BoneData>()
  const visiting = new Set<string>()
  const addBone = (name: string) => {
    if (bones.has(name)) return
    if (visiting.has(name)) return invalid("make", `a parent cycle includes joint "${name}"`)
    visiting.add(name)
    const { rest, parent } = getJoint(name)
    if (parent !== undefined) addBone(parent)
    const bone = toBone(name, parent, rest, parent === undefined ? noOffset : getJoint(parent).rest)
    if (!finitePoint(bone)) return invalid("make", `joint "${name}" has a non-finite offset from its parent`)
    bones.set(name, bone)
    visiting.delete(name)
  }
  for (const name of joints.keys()) addBone(name)

  const boneOrder = new Map([...bones.keys()].map((name, i) => [name, i]))
  const owners = new Map<string, string>()
  const chains = new Map(
    Object.entries(decoded.success.chains ?? {}).map(([name, chain]) => {
      const [root, middle, tip] = chain.joints
      const a = getJoint(root)
      const b = getJoint(middle)
      const c = getJoint(tip)
      if (b.parent !== root || c.parent !== middle) {
        return invalid("make", `chain "${name}" must list a joint, its child, and that child's child`)
      }
      const first = distance(a.rest, b.rest)
      const second = distance(b.rest, c.rest)
      if (first === 0 || second === 0 || !Number.isFinite(first + second)) {
        return invalid("make", `chain "${name}" needs two nonzero links of finite total length`)
      }
      for (const joint of [root, middle]) {
        const owner = owners.get(joint)
        if (owner !== undefined) return invalid("make", `chains "${owner}" and "${name}" both rotate joint "${joint}"`)
        owners.set(joint, name)
      }
      return [
        name,
        {
          root,
          middle,
          tip,
          solve: {
            bend: chain.bend,
            lengths: [first, second],
            ...(chain.jointAngle && { jointAngle: chain.jointAngle }),
          } satisfies Omit<Kinematics.ReachOptions, "root" | "target">,
          firstHeading: heading(a.rest, b.rest),
          secondHeading: heading(b.rest, c.rest),
        },
      ]
    }),
  )
  const solveOrder = [...chains].sort(([, a], [, b]) => (boneOrder.get(a.root) ?? 0) - (boneOrder.get(b.root) ?? 0))
  const paths = Object.entries(decoded.success.paths ?? {}).map(([name, art]) => {
    const chain = chains.get(art.chain) ?? invalid("make", `path "${name}" names unknown chain "${art.chain}"`)
    const upper = getJoint(chain.root).rest
    const lower = getJoint(chain.middle).rest
    const tip = getJoint(chain.tip).rest
    const [first, second] = chain.solve.lengths
    // Center the weight transition on the bisector when the artwork is drawn already bent.
    const x = (lower.x - upper.x) / first + (tip.x - lower.x) / second
    const y = (lower.y - upper.y) / first + (tip.y - lower.y) / second
    const length = Math.hypot(x, y)
    if (length <= 4 * Number.EPSILON) {
      return invalid("make", `path "${name}" needs the links of chain "${art.chain}" drawn apart at rest`)
    }
    const axis = { x: x / length, y: y / length }
    const attachments = Path.bind(
      name,
      art.d,
      art.blendWidth,
      [
        { name: chain.root, at: upper },
        { name: chain.middle, at: lower },
      ],
      axis,
    )
    if (attachments === undefined) {
      return invalid("make", `path "${name}" needs SVG path data with at least one segment and finite coordinates`)
    }
    return { name, attachments }
  })
  const data = document(rootName, [...bones.values()])
  const hasJoints = namedLike(definition.joints)
  const hasPaths = namedLike(definition.paths)
  const isChainName = (name: string): name is ChainName => chains.has(name)

  return {
    [evaluate](frame) {
      const input = decodeFrame(frame)
      if (Result.isFailure(input)) return invalid("pose", input.failure.message)
      const { root, rotations, targets } = input.success
      const skeleton = new Skeleton(data)
      const getBone = (name: string) => skeleton.findBone(name) ?? invalid("pose", `unknown joint "${name}"`)
      const placed = root?.at ?? rootJoint.rest
      const base = getBone(rootName)
      base.x = placed.x
      base.y = -placed.y
      for (const [name, angle] of Object.entries(rotations ?? {})) getBone(name).rotation = -(angle % 360)

      const goals = new Map(Object.entries(targets ?? {}))
      for (const name of goals.keys()) if (!chains.has(name)) invalid("pose", `unknown chain "${name}"`)
      skeleton.updateWorldTransform()
      const reached: Partial<Record<ChainName, boolean>> = {}
      Object.setPrototypeOf(reached, null)
      for (const [name, chain] of solveOrder) {
        const target = goals.get(name)
        if (target === undefined || !isChainName(name)) continue
        const upper = getBone(chain.root)
        const lower = getBone(chain.middle)
        const solved = Kinematics.reach({ ...chain.solve, root: position(upper), target })
        const parentAngle = upper.parent?.worldRotation ?? 0
        const [first, second] = solved.rotations
        upper.rotation = -first - parentAngle - chain.firstHeading
        lower.rotation = first + chain.firstHeading - second - chain.secondHeading
        skeleton.updateWorldTransform()
        reached[name] = solved.reached
      }

      const slot = skeleton.findSlot(pathSlot) ?? invalid("pose", "missing artwork slot")
      const posedJoints = Object.fromEntries(
        skeleton.bones.map((bone) => {
          const at = position(bone)
          if (!finitePoint(at)) return invalid("pose", `joint "${bone.name}" lies outside finite drawing coordinates`)
          return [bone.name, { at, rotation: -bone.worldRotation }]
        }),
      )
      const posedPaths = Object.fromEntries(
        paths.map(({ name, attachments }) => [
          name,
          attachments
            .map((attachment) => {
              const vertices = skeleton.attachmentWorldVertices(slot, attachment)
              if (!vertices.every(Number.isFinite)) {
                return invalid("pose", `path "${name}" lies outside finite drawing coordinates`)
              }
              return Path.toSvg(vertices, attachment.closed)
            })
            .join(" "),
        ]),
      )
      if (!hasJoints(posedJoints) || !hasPaths(posedPaths)) {
        return invalid("pose", "the posed joints and paths must match the prepared definition")
      }
      return { joints: posedJoints, paths: posedPaths, reached }
    },
  }
}

/**
 * Poses a rig for one frame. Each call starts from the same rest drawing, so a frame can
 * be drawn independently or in parallel. Use `pose.paths` with `h.path.source` and `pose.joints`
 * for pieces such as a glove, a hand-held prop, or a label. Throws `IllegalArgumentError`
 * for invalid frame directions.
 *
 * @category solvers
 */
export const pose = <JointName extends string, ChainName extends string, PathName extends string>(
  rig: Rig<JointName, ChainName, PathName>,
  frame: Frame<NoInfer<JointName>, NoInfer<ChainName>> = {},
): Pose<JointName, ChainName, PathName> => rig[evaluate](frame)
