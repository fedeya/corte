import * as Schema from "effect/Schema"
import type { ModelNode } from "./mesh-data.ts"

const Positive = Schema.Finite.check(Schema.isGreaterThan(0))
const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

// Read the authored lens before glTF Transform fills in a missing far plane with 100.
const Perspective = Schema.Struct({
  type: Schema.Literal("perspective"),
  perspective: Schema.Struct({
    yfov: Positive.check(Schema.isLessThan(Math.PI)),
    aspectRatio: Schema.optionalKey(Positive),
    znear: Positive,
    zfar: Schema.optionalKey(Positive),
  }).check(Schema.makeFilter(({ znear, zfar }) => zfar === undefined || zfar > znear || "zfar must exceed znear")),
})
const Orthographic = Schema.Struct({
  type: Schema.Literal("orthographic"),
  orthographic: Schema.Struct({ xmag: Positive, ymag: Positive, znear: NonNegative, zfar: Positive }).check(
    Schema.makeFilter(({ znear, zfar }) => zfar > znear || "zfar must exceed znear"),
  ),
})
const Camera = Schema.Union([Perspective, Orthographic])
const Channel = NonNegative.check(Schema.isLessThanOrEqualTo(1))
const Lamp = Schema.Struct({
  type: Schema.Literals(["directional", "point", "spot"]),
  color: Schema.optionalKey(Schema.Tuple([Channel, Channel, Channel])),
  intensity: Schema.optionalKey(NonNegative),
  range: Schema.optionalKey(Positive),
  spot: Schema.optionalKey(
    Schema.Struct({
      innerConeAngle: Schema.optionalKey(NonNegative),
      outerConeAngle: Schema.optionalKey(Positive.check(Schema.isLessThanOrEqualTo(Math.PI / 2))),
    }),
  ),
}).check(
  Schema.makeFilter(({ type, spot, range }) =>
    type === "directional" && range !== undefined
      ? "A directional light cannot have a range"
      : type === "spot"
        ? (spot?.innerConeAngle ?? 0) < (spot?.outerConeAngle ?? Math.PI / 4) ||
          "The inner cone must fit inside the outer cone"
        : spot === undefined || "Only a spot light has a cone",
  ),
)
const Index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
// Transform tracks on the parent nodes are supported. A pointer animating the
// lens or lamp itself would otherwise be silently discarded by the reader.
const Pointer = Schema.Struct({
  pointer: Schema.String.check(
    Schema.makeFilter(
      (path) =>
        !(path.startsWith("/cameras/") || path.startsWith("/extensions/KHR_lights_punctual/lights/")) ||
        `Space does not animate "${path}" via KHR_animation_pointer. Export movement on the camera or light node.`,
    ),
  ),
})
const ChannelTarget = Schema.Struct({
  extensions: Schema.optionalKey(Schema.Struct({ KHR_animation_pointer: Schema.optionalKey(Pointer) })),
})
const objects = Schema.Struct({
  animations: Schema.optionalKey(
    Schema.Array(Schema.Struct({ channels: Schema.Array(Schema.Struct({ target: ChannelTarget })) })),
  ),
  cameras: Schema.optionalKey(Schema.Array(Camera)),
  extensions: Schema.optionalKey(
    Schema.Struct({ KHR_lights_punctual: Schema.optionalKey(Schema.Struct({ lights: Schema.Array(Lamp) })) }),
  ),
  nodes: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        camera: Schema.optionalKey(Index),
        extensions: Schema.optionalKey(
          Schema.Struct({ KHR_lights_punctual: Schema.optionalKey(Schema.Struct({ light: Index })) }),
        ),
      }),
    ),
  ),
}).check(
  Schema.makeFilter(({ nodes, cameras, extensions }) => {
    for (const [i, node] of (nodes ?? []).entries()) {
      if (node.camera !== undefined && !cameras?.[node.camera]) {
        return `Node ${i} refers to missing camera ${node.camera}`
      }
      const lamp = node.extensions?.KHR_lights_punctual?.light
      if (lamp !== undefined && !extensions?.KHR_lights_punctual?.lights[lamp]) {
        return `Node ${i} refers to missing light ${lamp}`
      }
    }
    return true
  }),
)
export const decodeObjects = Schema.decodeUnknownEffect(objects)

const lens = (camera: typeof Camera.Type): NonNullable<ModelNode["camera"]> => {
  if (camera.type === "orthographic") {
    const { xmag, ymag, znear, zfar } = camera.orthographic
    return { kind: "orthographic", height: 2 * ymag, aspect: xmag / ymag, near: znear, far: zfar }
  }
  const { yfov, aspectRatio, znear, zfar } = camera.perspective
  return {
    kind: "perspective",
    fov: (yfov * 180) / Math.PI,
    near: znear,
    ...(aspectRatio === undefined ? {} : { aspect: aspectRatio }),
    ...(zfar === undefined ? {} : { far: zfar }),
  }
}
const light = (lamp: typeof Lamp.Type): NonNullable<ModelNode["light"]> => {
  const { type, range, color = [1, 1, 1], intensity = 1, spot } = lamp
  if (type === "directional") return { kind: type, color, intensity }
  const bulb = { color, intensity, ...(range === undefined ? {} : { range }) }
  return type === "point"
    ? { kind: type, ...bulb }
    : {
        kind: type,
        ...bulb,
        inner: ((spot?.innerConeAngle ?? 0) * 180) / Math.PI,
        outer: ((spot?.outerConeAngle ?? Math.PI / 4) * 180) / Math.PI,
      }
}

export const atNode = (data: typeof objects.Type, index: number): Pick<ModelNode, "camera" | "light"> => {
  const node = data.nodes?.[index]
  const lamp = node?.extensions?.KHR_lights_punctual?.light
  const camera = node?.camera === undefined ? undefined : data.cameras?.[node.camera]
  const source = lamp === undefined ? undefined : data.extensions?.KHR_lights_punctual?.lights[lamp]
  return { ...(camera ? { camera: lens(camera) } : {}), ...(source ? { light: light(source) } : {}) }
}
