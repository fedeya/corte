import { Space, type Video } from "corte-video"
import { Schema } from "effect"
import { art, many, medium, pen, smoothStep } from "./art.ts"
import { suitFabric } from "./Optics.ts"
import { action, performance, pitch, type Pose } from "./Fingering.ts"

const g = Space.tags
const rim = Space.shader("Wrist", {
  params: Schema.Struct({ warm: Schema.Finite }),
  surface: `
    let edge=pow(1.0-abs(dot(surface.normal,input.viewDirection)),2.8);
    let silk=pow(abs(dot(surface.normal,normalize(vec3f(-.42,.75,.62)))),4.);
    surface.emission+=mix(vec3f(.39,.67,1.1),vec3f(1.0,.62,.26),params.warm)*(edge*1.84+.38*silk);
    surface.color*=0.74+0.29*abs(dot(input.viewDirection,surface.normal));`,
})
const white = { color: "#efeadc", roughness: 0.53 },
  ebony = { color: "#11131c", roughness: 0.19, coat: { strength: 0.6 } }
const key = (x: number, y: number, z: number, w: number, d: number, l: number, r = 0.012) =>
  g.box.geometry({ width: w, height: d, depth: l, radius: r, segments: 3 }).position([x, y, z])

// Elliptical cross sections from the forearm to the knuckles. The wrist
// can lead the palm without pulling a planted fingertip off its note.
type Section = readonly [number, number, number, number, number]
function handMesh(rows: ReadonlyArray<Section>, roll: number): Space.Mesh {
  const pos: Array<number> = [],
    normals: Array<number> = [],
    tri: Array<number> = []
  const steps = 32
  rows.forEach(([x, y, z, w, d], j) => {
    const before = rows[j - 1] ?? rows[j],
      after = rows[j + 1] ?? rows[j]
    if (!before || !after) return
    for (let i = 0; i < steps; i++) {
      const a = (i * 2 * Math.PI) / steps,
        u = Math.cos(a),
        v = Math.sin(a)
      const k = j * steps + i,
        next = j * steps + ((i + 1) % steps)
      pos.push(x + w * u, y + d * v + roll * w * u, z)
      const nx = u / w - (roll * v) / d,
        ny = v / d
      const nz =
        (nx * (after[0] - before[0] + u * (after[3] - before[3])) +
          ny * (after[1] - before[1] + v * (after[4] - before[4]))) /
        (before[2] - after[2])
      const length = Math.hypot(nx, ny, nz)
      normals.push(nx / length, ny / length, nz / length)
      if (j + 1 < rows.length) tri.push(k, k + steps, next, next, k + steps, next + steps)
    }
  })
  return {
    positions: Float32Array.from(pos),
    normals: Float32Array.from(normals),
    triangles: Uint32Array.from(tri),
    doubleSided: true,
  }
}

const wrist = (pose: Pose): Space.Vec3 => [
  pose.wristX,
  0.445 + 0.52 * pose.wristLift - 0.032 * pose.weight,
  pose.palmZ + 0.47,
]
function play(pose: Pose, glass: boolean) {
  const { side, palmX: x, palmY: y, palmZ: z, wristX: wx, wristLift } = pose
  const roll = pose.roll * 0.036
  const [, wy, wz] = wrist(pose)
  const forearm = (glass && side < 0 ? 0.15 : side * 1.88) + 0.29 * (wx - side * 1.88)
  const body = handMesh(
    [
      ...(glass
        ? ([
            [forearm, 0.49, 4.27, 0.364, 0.319],
            [wx * 0.69 + forearm * 0.31, wy * 0.65 + 0.177, 2.43, 0.288, 0.219],
          ] satisfies Array<Section>)
        : []),
      [wx, wy, wz + 0.09, 0.235, 0.166],
      [wx, wy, wz, 0.243, 0.161],
      [wx * 0.65 + x * 0.35, wy * 0.65 + y * 0.35, wz - 0.152, 0.286, 0.158],
      [x + side * 0.018, y - 0.014, z + 0.15, 0.359, 0.166],
      [x, y, z, 0.389, 0.156],
      [x + side * 0.038, y + 0.018, z - 0.125, 0.383, 0.134],
      [x + side * 0.05, y + 0.022, z - 0.177, 0.344, 0.103],
      [x + side * 0.05, y + 0.018, z - 0.218, 0.307, 0.062],
      [x + side * 0.05, y + 0.018, z - 0.243, 0.22, 0.035],
      [x + side * 0.05, y + 0.018, z - 0.252, 0.001, 0.001],
    ],
    roll,
  )
  const warm = side < 0
  const coat = rim.with({ warm: warm ? 0.66 : 0.035 })
  const mat = glass
    ? { color: warm ? "#9699a8" : "#8297aa", roughness: 0.24, opacity: 0.69, metalness: 0.29 }
    : { color: "#bc8668", roughness: 0.62 }
  const ball = (pt: Space.Vec3, r: number) => {
    const shape = g.sphere
      .geometry({ segments: 20 })
      .scale(2 * r)
      .position(pt)
      .material(mat)
    return glass ? shape.material(coat) : shape
  }
  const link = (points: ReadonlyArray<Space.Vec3>, radius: number) => {
    const part = g.tube.geometry({ points, radius, segments: 18 }).material(mat)
    return glass ? part.material(coat) : part
  }
  const palm = g.mesh(body).material(mat)
  const lineColor = warm ? "#ffc77c" : "#acddff"
  const digits = pose.fingers.map((finger, i) => {
    const thumb = i === 4,
      r = finger.radius
    const tip: Space.Vec3 = [finger.x, finger.y, finger.z]
    const offset = side * (thumb ? -0.253 : (1.67 - i) * 0.193)
    const root: Space.Vec3 = [
      x + offset,
      y + 0.035 + offset * roll,
      z + (thumb ? 0.082 : -0.132 + 0.019 * (i - 1.8) ** 2),
    ]
    const dx = tip[0] - root[0],
      dz = tip[2] - root[2]
    // Let the proximal joint form an arch. The distal joint folds over the
    // key, then rolls forward as the pad settles on the playing surface.
    const curl = 1 - finger.approach
    const mid: Space.Vec3 = [
      root[0] + dx * (thumb ? 0.61 : 0.41),
      thumb ? root[1] - 0.038 : root[1] + 0.046 + 0.068 * curl - 0.04 * finger.pressure,
      root[2] + dz * (thumb ? 0.32 : 0.49),
    ]
    const end: Space.Vec3 = [
      tip[0] - dx * 0.095,
      tip[1] + (thumb ? 0.066 : 0.161) + 0.026 * curl,
      tip[2] + (thumb ? 0.106 : 0.045) + 0.046 * finger.approach,
    ]
    return g.group(
      link([root, mid, end, tip], r),
      ball(tip, r),
      ball(mid, r * 1.025),
      ball(end, r),
      ball(root, r * 1.18),
      ...(glass
        ? [
            g.tube
              .geometry({
                points: [
                  [wx + offset * 0.36, wy + 0.158, wz],
                  [x + offset * 0.76, y + 0.143 + offset * roll, z + (thumb ? 0.15 : 0.014)],
                  [root[0], root[1] + r * 0.95, root[2]],
                  [mid[0], mid[1] + r * 0.92, mid[2]],
                  [end[0], end[1] + r * 0.78, end[2]],
                ],
                radius: 0.003 + 0.004 * finger.pressure,
              })
              .material({ color: lineColor, emission: 0.47 + finger.pressure * 1.51 }),
            ...(finger.pressure > 0
              ? [
                  g.pointLight
                    .position([finger.x, finger.y + 0.11, finger.z - 0.074])
                    .style({ color: lineColor, range: 0.336, intensity: 0.042 * finger.pressure }),
                ]
              : []),
          ]
        : []),
    )
  })
  return g.group(
    glass ? palm.material(coat) : palm,
    ...digits,
    ...(glass
      ? [
          ...[-1, 1].map((sign) =>
            g.tube
              .geometry({
                points: [
                  [wx + sign * 0.074, wy + 0.153, wz],
                  [wx * 0.69 + forearm * 0.31 + sign * 0.12, wy * 0.65 + 0.37, 2.43],
                  [forearm + sign * 0.16, 0.77, 4.27],
                ],
                radius: 0.008,
              })
              .material({ color: lineColor, emission: 0.43 }),
          ),
          g.tube
            .geometry({
              points: many(26, (i) => {
                const angle = (i / 25) * Math.PI * 2
                return [wx + 0.244 * Math.cos(angle), wy + 0.166 * Math.sin(angle), wz] as const
              }),
              radius: 0.008,
            })
            .material({ color: lineColor, emission: 0.62 + 1.06 * wristLift }),
          g.pointLight
            .position([wx, wy + 0.18, wz])
            .style({ color: lineColor, range: 0.76, intensity: (warm ? 0.29 : 0.12) + 0.49 * wristLift }),
        ]
      : [
          g.tube
            .geometry({
              points: [
                [wx, wy, wz + 0.041],
                [wx * 0.65 + forearm * 0.35, wy * 0.66 + 0.158, 2.52],
                [forearm, 0.48, 3.95],
              ],
              radius: 0.287,
              segments: 28,
            })
            .material({ color: "#202431", roughness: 0.86 }),
        ]),
  )
}

function suitHand(t: number) {
  const side = -1
  const material = { color: "#9196a1", roughness: 0.55, metalness: 0.04 }
  const ell = (x: number, y: number, z: number, w: number, h: number, d: number) =>
    g.sphere.geometry({ segments: 24 }).scale([w, h, d]).position([x, y, z]).material(material)
  const wire = (points: ReadonlyArray<Space.Vec3>, radius: number) =>
    g.tube.geometry({ points, radius, segments: 14 }).material(material)
  const open = smoothStep(t * 60, 3864, 3909) * (1 - smoothStep(t * 60, 3950, 4049))
  const spread = 0.009 + 0.032 * open
  const radius = 0.118
  const bones = many(5, (i) => {
    const thumb = i === 4,
      little = i === 0
    const x = side * (1.5 - i) * 0.217
    const z = thumb ? 0.022 : -0.266 + 0.037 * (i - 1.8) ** 2
    const drop = 0.115 + 0.093 * Math.sin(t * 2 + i)
    const target = x - side * spread * (i - 1.4) * (thumb ? 1.64 : 1) + 0.09 * open
    const bend = (1 - open) * (little ? 0.27 : thumb ? 0.08 : 0.25)
    const end = (thumb ? -0.433 : z - (little ? 0.512 : i === 2 ? 0.865 : i === 1 ? 0.718 : 0.807)) + bend
    const ax = thumb ? side * -0.338 : x
    const mid = (end + z) * 0.5
    const tipY = -0.16 - bend
    const joint: Space.Vec3 = [ax * 0.48 + target * 0.52, 0.055 + drop * 0.23, mid]
    const tip: Space.Vec3 = [target, tipY, end]
    const pts: Array<Space.Vec3> = [
      [ax, 0, z],
      joint,
      [0.17 * ax + 0.83 * target, 0.034 + tipY * 0.29, 0.31 * z + 0.69 * end],
      tip,
    ]
    return g.group(
      wire(pts, radius),
      g.sphere
        .geometry({ segments: 24 })
        .scale([2.04 * radius, 2.1 * radius, 2.22 * radius])
        .position([target, tipY, end])
        .material({ color: "#454e59", roughness: 0.86 }),
      ell(...joint, radius * 2.04, radius * 2.04, radius * 2.04),
      ...many(7, (j) =>
        g.cylinder
          .geometry({ radius: radius * 1.049, height: 0.028, segments: 24 })
          .position([
            joint[0] + (target - joint[0]) * j * 0.13,
            joint[1] + (tipY - joint[1]) * j * 0.112,
            mid + (end - mid) * j * 0.13,
          ])
          .rotation([62 - bend * 52, 0, 0])
          .material({ color: j % 2 ? "#717784" : "#a7a7a0" }),
      ),
    )
  })
  const cuff = "#738293"
  return g.group(
    ell(0, 0, 0.05, 0.988, 0.403, 1.075),
    ell(0, -0.013, 0.375, 0.674, 0.345, 0.593),
    ...bones,
    wire(
      [
        [0, 0, 0.36],
        [0, 0.012, 0.67],
        [side * 0.13, 0.064, 1.21],
        [side * 0.27, 0.085, 2.88],
      ],
      0.248,
    ),
    g.cylinder
      .geometry({ radius: 0.279, height: 0.16, segments: 40 })
      .rotation([87, 0, 0])
      .position([0, 0, 0.617])
      .material({ color: cuff, roughness: 0.22, metalness: 0.3 }),
    ...many(7, (i) =>
      g.tube
        .geometry({
          points: many(19, (j) => {
            const k = j / 9 - 1
            return [k * (0.325 + 0.009 * i), 0.202 - 0.093 * k * k, 0.205 - 0.068 * i + 0.077 * k * k] as const
          }),
          radius: 0.039,
          segments: 12,
        })
        .material({ color: "#aaa9a3", roughness: 0.75 }),
    ),
    key(0, 0.196, 0.36, 0.44, 0.029, 0.196, 0.012).material({ color: "#767971" }),
    g.text
      .geometry({ font: medium, depth: 0.006 })
      .scale(0.077)
      .rotation([-90, 0, 0])
      .position([0, 0.215, 0.36])
      .material({ color: "#292e34" })
      .children("EVA   03"),
    ...many(8, (i) =>
      g.cylinder
        .geometry({ radius: 0.348 + i * 0.008, height: 0.089, segments: 36 })
        .rotation([82, -4, 0])
        .position([-0.067, 0.014, 0.537 + i * 0.083])
        .material({ color: i === 2 ? "#414653" : i === 3 ? "#ba9275" : "#989790" }),
    ),
    ...[-1, 1].map((k) =>
      g.tube
        .geometry({
          points: [
            [k * 0.29, 0.184, 0.395],
            [k * 0.359, 0.189, 0.119],
            [k * 0.386, 0.157, -0.18],
          ],
          radius: 0.023,
        })
        .material({ color: "#5c6368" }),
    ),
  )
}

export function glove(h: Video.H, t: number, post: boolean) {
  const handView = g.world
    .camera({ position: [0, 5, 0.09], target: [0, 0, 0], projection: { kind: "orthographic", height: 2.97 } })
    .environment({
      light: { direction: [1, 0.35, -0.7], ambient: 0.19, shadow: { softness: 0.036 } },
      occlusion: { radius: 0.28, strength: 1 },
      exposure: -0.89,
    })
    .post(post && suitFabric.with({}))
    .children(
      suitHand(t)
        .rotation([-8, -3 + 4 * Math.sin(t), -21])
        .position([0, 0, -0.03]),
      g.pointLight.position([-1, 0.5, -2]).style({ color: "#a9d9ff", range: 5, intensity: 2 }),
    )
  return h.space(handView).geometry({ width: 600, height: 600 })
}

export function keys(h: Video.H, t: number, lesson: boolean, width = 1280, height = 720, close = false, teach = false) {
  const { left, right, pressed } = performance(Math.round(t * 60), lesson)
  function lever(note: number) {
    const hit = pressed.get(note)
    const pressure = hit?.pressure ?? 0
    const { top, pivot, angle } = action(note, pressure)
    const black = !Number.isInteger(note)
    const depth = black ? 0.842 : 1.574,
      height = black ? 0.18 : 0.196,
      width = black ? 0.122 : 0.213
    const tint = hit?.side === -1 ? "#ffb354" : "#63c5ff"
    const amount = pressure * (lesson ? 0.52 : 0.15)
    return g
      .group(
        key(0, -height / 2, depth / 2, width, height, depth).material(black ? ebony : white),
        ...(amount > 0
          ? [
              key(0, 0.001, depth / 2, width - 0.009, 0.003, depth - 0.012, 0.001).material({
                color: tint,
                unlit: true,
                opacity: amount,
              }),
              key(0, -0.027, depth + 0.001, width - 0.008, 0.043, 0.004, 0.001).material({
                color: tint,
                emission: 0.42,
                opacity: amount,
              }),
            ]
          : []),
      )
      .rotation([angle, 0, 0])
      .position([note * pitch, top, pivot])
  }
  const camera: Space.Camera = {
    position: close ? [0.64, 1.36, 1.96] : lesson ? [1.06, 6.21, 2.32] : [0, 7, 0.95],
    target: close ? [2.11, 0.239, 0.34] : [0.18, 0.06, lesson ? 0.59 : 0.29],
    up: close ? [0, 1, 0] : lesson ? [0.51, 1, -1] : [0, 0, -1],
    projection: { kind: "perspective", fov: lesson ? 32 : 33 },
  }
  const world = g.world
    .camera(camera)
    .environment({
      background: "#111721",
      light: { direction: [-0.12, 1, -0.63], shadow: { softness: 0.027 } },
      sky: { kind: "panorama", panorama: art.studio, rotation: [0, -43, 0], strength: 0.32, shown: false },
      exposure: lesson ? -0.58 : -0.83,
      occlusion: { radius: 0.1, strength: 0.96 },
      tone: "neutral",
      bloom: { threshold: 0.92, strength: 0.27, radius: 11 },
    })
    .children(
      key(0, -0.34, 0, 15, 0.46, 7, 0.08).material({ ...ebony, roughness: 0.36, coat: { strength: 0.1 } }),
      key(0, 0.08, -1.66, 15, 0.59, 1.63, 0.023).material(
        lesson ? { color: "#121826", roughness: 0.58 } : { color: "#80684b" },
      ),
      key(0, 0.112, -0.769, 15, 0.12, 0.09).material({ color: "#8a1624" }),
      key(0, 0.356, -0.92, 15, 0.03, 0.02).material({ color: "#caae78", metalness: 0.76 }),
      ...(lesson
        ? [
            key(0, 0.392, -1.52, 15, 0.031, 0.073).material({ color: "#37465d", metalness: 0.76, roughness: 0.17 }),
            key(0, -0.082, 1.293, 15, 0.02, 0.56).material(ebony),
            key(0, -0.069, 1.583, 15, 0.018, 0.023).material({ color: "#6d829b", metalness: 0.72 }),
            g.pointLight.position([-2, 1.41, 0.42]).style({ color: "#ffc594", range: 2.4, intensity: 0.35 }),
            g.pointLight.position([2, 1.8, 0.74]).style({ color: "#91b5ff", range: 3.5, intensity: 0.76 }),
          ]
        : []),
      ...many(51, (i) => {
        const k = i - 25,
          xx = k * pitch
        return g.group(
          lever(k),
          ...(![2, 6].includes((k + 28) % 7) ? [lever(k + 0.5)] : []),
          ...(lesson
            ? []
            : [
                key(xx, 0.39, -1.66, 0.185, 0.055, 1.32).material({ color: "#bca277" }),
                key(xx, 0.424, -1.73, 0.048, 0.027, 0.72).material(ebony),
              ]),
        )
      }),
      play(left, lesson),
      play(right, lesson),
    )
  const scene = h.space(world).geometry({ width, height })
  if (!teach) return scene
  const { group, glow, dot, path, text } = pen(h)
  const [x, y, z] = wrist(left)
  const joint = Space.project(camera, { x: 0, y: 0, width, height }, [x, y + 0.168, z])
  if (!joint) return scene
  const alpha = smoothStep(t, 20.28, 20.81) * (1 - smoothStep(t, 21.75, 22.03))
  return group().children(
    scene,
    glow(joint.x, joint.y, 89 + 61 * left.wristLift, "#ff913e89"),
    alpha > 0 &&
      group()
        .style({ opacity: alpha })
        .children(
          path(`M${joint.x} ${joint.y} L673 598 H727`, "#ffe1bbba", 1.5),
          dot(joint.x, joint.y, 29, "#ffac4025").style({ stroke: { paint: "#ffcf88", width: 1.5 } }),
          text("Lead with your wrist", 751, 598, 27, "white", medium).style({
            shadow: { x: 0, y: 2, blur: 6, color: "#000a" },
          }),
        ),
  )
}
