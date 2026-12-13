import { Space } from "corte-video"
import { Schema } from "effect"
import { many } from "./art.ts"

const g = Space.tags
const { sin, cos, PI, abs, sign, exp } = Math
type V = Space.Vec3
const delta = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const normal = (a: V, b: V): V => {
  const x = a[1] * b[2] - a[2] * b[1],
    y = a[2] * b[0] - a[0] * b[2],
    z = a[0] * b[1] - a[1] * b[0]
  const len = Math.hypot(x, y, z) || 1
  return [x / len, y / len, z / len]
}
const superOval = (n: number, power: number) => sign(n) * abs(n) ** power
// A panel is a loft through rounded sections. Each section is specified by
// its center and half axes, from the rear to the nose. Y is up, +Z is forward.
type Section = readonly [x: number, y: number, z: number, w: number, h: number]
function loft(section: (u: number) => Section, power = 0.6, rows = 72, cols = 56): Space.Mesh {
  const at = (u: number, v: number): V => {
    const [x, y, z, w, h] = section(u)
    const cap = Math.sqrt(Math.max(0.000001, 1 - Math.max(0, 1 - Math.min(u, 1 - u) * 24) ** 2))
    return [x + cap * w * superOval(cos(v), power), y + cap * h * superOval(sin(v), power), z]
  }
  const positions: Array<number> = [],
    normals: Array<number> = [],
    triangles: Array<number> = [],
    uvs: Array<number> = []
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = j / rows,
        v = (i / cols) * 2 * PI,
        k = j * (cols + 1) + i
      positions.push(...at(u, v))
      normals.push(...normal(delta(at(u, v + 0.002), at(u, v - 0.002)), delta(at(u + 0.001, v), at(u - 0.001, v))))
      uvs.push(i / cols, u)
      if (i < cols && j < rows) triangles.push(k, k + 1, k + cols + 1, k + 1, k + cols + 2, k + cols + 1)
    }
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    triangles: Uint32Array.from(triangles),
    uvs: Float32Array.from(uvs),
    doubleSided: true,
  }
}
const bell = (n: number) => exp(-n * n)
const swell = (z: number) => 0.32 * bell((z - 1.49) / 0.96) + 0.245 * bell((z + 1.49) / 0.82)
const hull = loft((u) => {
  const z = u * 4.34 - 2.17
  return [0, 0.53 + 0.036 * cos(z * 1.7), z, 0.72 + 0.08 * bell(z / 1.3), 0.348 + 0.04 * cos(z * 0.86)]
}, 0.43)
const pontoons = [-1, 1].map((side) =>
  loft((u) => {
    const z = u * 4.4 - 2.18,
      h = 0.55 + swell(z) + 0.012 * bell((z - 2.19) / 0.5)
    return [side * (0.725 + 0.058 * swell(z)), 0.195 + h / 2, z, 0.165 + 0.29 * swell(z), h / 2]
  }, 0.72),
)
const hood = loft((u) => [0, 0.784 + 0.064 * u, 2.185 * u - 0.01, 0.602 - 0.185 * u, 0.15 + 0.012 * u], 0.57)
const cabin = loft((u) => {
  const v = 2 * u - 1
  return [0, 1.007, -1.38 + u * 1.77, 0.676 - 0.08 * v * v, 0.06 + 0.265 * (1 - v ** 4)]
}, 0.61)
const roof = loft(
  (u) => [0, 1.269 + 0.044 * sin(PI * u), -1.155 + u * 1.32, 0.56 + 0.064 * sin(u * PI), 0.016 + 0.031 * sin(PI * u)],
  0.74,
)
const silver = { color: "#ede4d2", metalness: 0.86, roughness: 0.19 }
const gold = { color: "#e0ad66", metalness: 0.71, roughness: 0.24 }
const dark = { color: "#080b10", roughness: 0.44 }
const windowGlass = { color: "#0a1821", roughness: 0.125, metalness: 0.48, coat: { strength: 1, roughness: 0.08 } }
const circle = (rx: number, ry: number, z: number, power = 1) =>
  Space.tube({
    closed: true,
    segments: 8,
    radius: 0.012,
    points: many(
      80,
      (i) => [rx * superOval(cos((PI * i) / 40), power), ry * superOval(sin((PI * i) / 40), power), z] as const,
    ),
  })
const rim = circle(0.294, 0.294, 0.108),
  hub = circle(0.125, 0.125, 0.142),
  lampRim = circle(0.211, 0.211, 0.052)
const optics = [0.092, 0.118, 0.146, 0.159, 0.176, 0.193, 0.218].map((r, i) => circle(r, r, i < 2 ? 0.132 : 0.101))
const grill = circle(0.421, 0.384, 2.225, 0.59)
const cylinder = (r: number, depth: number, x: number, y: number, z: number) =>
  g.cylinder.geometry({ radius: r, height: depth, segments: 48 }).rotation([90, 0, 0]).position([x, y, z])
const tube = (points: ReadonlyArray<V>, radius = 0.013) => g.tube.geometry({ points, radius, segments: 8 })
const ring = (radius: number, depth: number, material: Space.Material & { color: string }) =>
  cylinder(radius, depth, 0, 0, 0).material(material)
const spokes = Space.combine(
  many(5, (i) => {
    const angle = (i * PI * 2) / 5
    return {
      mesh: Space.box({ width: 0.057, height: 0.242, depth: 0.034, radius: 0.009, segments: 3 }),
      position: [0.17 * sin(angle), 0.17 * cos(angle), 0.113],
      rotation: [0, 0, -72 * i],
    }
  }),
)
// The fast wheel sweeps a substantial fraction of the gap between spokes in
// one exposure. Integrate their coverage rather than flashing five hard edges.
const spin = Space.shader("WheelExposure", {
  params: Schema.Struct({ phase: Schema.Finite, side: Schema.Finite }),
  surface: `
    let p=vec2f(input.localPosition.x,-input.localPosition.z);
    let a=atan2(p.y,p.x);
    let r=max(.04,length(p));
    let coverage=.0285/r;
    let delta=abs(fract((a-params.phase)*.7957747+.25)-.5)*1.256637;
    let spoke=clamp((min(delta+coverage,.4)-max(delta-coverage,-.4))/.8,0.,1.);
    let rim=smoothstep(.243,.251,r);
    let reflection=.45+.32*sin(3.*a+.3)+.16*sin(a*7.-1.4)+.19*cos(113.*r);
    let chrome=vec3f(.89,.87,.82)*(.18+reflection);
    let disc=vec3f(.021,.025,.033)*(.76+.35*sin(411.*r)+.48*cos(2.*a));
    let caliper=(1.-smoothstep(.04,.065,abs(p.y+.034)))*smoothstep(.156,.185,p.x*params.side);
    let brake=mix(disc,vec3f(.56,.044,.014),caliper);
    surface.color=mix(brake,chrome,max(rim,spoke));
    surface.emission+=chrome*(rim*.18+.55*spoke);`,
})
const grilleBars = Space.combine(
  many(27, (i) => {
    const x = (i - 13) * 0.0304,
      h = 0.375 * (1 - (abs(x) / 0.423) ** 3.4) ** 0.294
    return {
      mesh: Space.box({ width: 0.011, depth: 0.017, height: h * 2, radius: 0.004, segments: 2 }),
      position: [x, 0.61, 2.217 + 0.038 * (1 - x * x * 5.4)],
    }
  }),
)
const stripe = [-1, 1].map((side) =>
  Space.tube({
    radius: 0.011,
    segments: 8,
    points: many(71, (i) => {
      const z = (i / 70) * 4.32 - 2.165
      return [side * (0.884 + 0.338 * swell(z)), 0.51 + swell(z) * 1.11 + 0.065 * bell((z - 2.15) / 0.56), z] as const
    }),
  }),
)
const lacquer = Space.shader("Clearcoat", {
  params: Schema.Struct({ clock: Schema.Finite, night: Schema.Finite }),
  surface: `
    let r=reflect(-input.viewDirection,surface.normal);
    let u=r.x*0.67+r.y*0.81;
    let sweep=0.5+0.5*cos(4.3*r.z+params.clock*6.0+input.localPosition.z*1.4);
    let strip=exp(-abs(u-0.53)*55.0)+0.28*exp(-abs(u+0.21)*95.0);
    let edge=pow(1.0-abs(dot(surface.normal,input.viewDirection)),3.0);
    let sky=mix(vec3f(1.0,0.8,0.63),vec3f(0.54,0.77,1.),params.night);
    surface.emission+=sky*((0.25+0.72*sweep)*strip+0.087*edge+0.012*max(0.,r.y));
    surface.emission+=surface.color*(0.14+0.45*sweep)*max(0.0,r.y);`,
})
export function coupe(f: number, night: number, paint = "#770817", cabinView = false, separate = 0, rolling = false) {
  const red = { color: paint, metalness: 0.34, roughness: 0.235, coat: { strength: 1, roughness: 0.115 } }
  const enamel = (mesh: Space.Mesh) =>
    g
      .mesh(mesh)
      .material(red)
      .material(lacquer.with({ clock: f / 60, night }))
  const wheel = (side: number, z: number) =>
    g
      .group(
        ring(0.389, 0.199, { color: "#0e1015", roughness: 0.6 }),
        cylinder(0.313, 0.221, 0, 0, 0).material(silver),
        cylinder(0.272, 0.226, 0, 0, 0).material(dark),
        rolling
          ? cylinder(0.271, 0.018, 0, 0, 0.121)
              .material({ color: "#878988", metalness: 0.38, roughness: 0.32 })
              .material(spin.with({ phase: (side * f * 0.66) / 0.389, side }))
          : g
              .mesh(spokes)
              .material(silver)
              .rotation([0, 0, f * side * 23]),
        g.mesh(rim).material(silver),
        g.mesh(hub).material(gold),
        g.sphere.scale([0.26, 0.26, 0.138]).position([0, 0, 0.129]).material(silver),
        cylinder(0.049, 0.018, 0, 0, 0.197).material(red),
      )
      .rotation([0, side * 90, 0])
      .position([side * (0.937 + 0.84 * separate), 0.394, z])
  const lamps = [-1, 1].map((side) =>
    g
      .group(
        ring(0.249, 0.117, red),
        cylinder(0.228, 0.11, 0, 0, 0.018).material(gold),
        g.mesh(lampRim).material(silver),
        cylinder(0.186, 0.032, 0, 0, 0.079).material({ color: "#d2b08b", emission: 0.68 }),
        g.sphere.scale([0.252, 0.252, 0.086]).position([0, 0, 0.099]).material({ color: "#fff5dd", emission: 3 }),
        ...optics.map((mesh, i) =>
          g
            .mesh(mesh)
            .material(i === 6 ? silver : i === 4 ? gold : { color: "#ffe6c7", emission: i % 2 ? 0.61 : 1.16 }),
        ),
        ...many(26, (i) =>
          g.sphere
            .position([0.192 * sin((i * PI) / 13), 0.192 * cos((i * PI) / 13), 0.12])
            .scale(0.017)
            .material({ color: "#fff3cf", emission: 1.45 }),
        ),
      )
      .position([side * 0.724, 0.688 + 0.26 * separate, 2.165 + 0.71 * separate]),
  )
  const cabinParts = cabinView
    ? []
    : [
        g.mesh(cabin).material(windowGlass),
        enamel(roof),
        g.box
          .geometry({ width: 1.07, height: 0.064, depth: 1.31, radius: 0.031 })
          .position([0, 1.286, -0.5])
          .material(red),
        ...[-1, 1].flatMap((side) => [
          tube(
            [
              [side * 0.63, 0.958, 0.32],
              [side * 0.535, 1.27, 0.12],
            ],
            0.021,
          ).material(gold),
          tube(
            [
              [side * 0.676, 0.905, -0.89],
              [side * 0.602, 1.28, -0.85],
            ],
            0.021,
          ).material(gold),
          tube([
            [side * 0.605, 1.29, -1.07],
            [side * 0.617, 1.32, -0.5],
            [side * 0.56, 1.28, 0.126],
            [side * 0.366, 1.27, 0.167],
            [0, 1.26, 0.171],
          ]).material(gold),
          tube(
            [
              [side * 0.711, 0.91, -1.41],
              [side * 0.685, 0.94, -0.46],
              [side * 0.631, 0.93, 0.32],
              [0, 0.955, 0.43],
            ],
            0.014,
          ).material(gold),
          g.sphere
            .scale([0.178, 0.104, 0.114])
            .position([side * 0.786, 1.009, 0.205])
            .material(red),
          tube(
            [
              [side * 0.717, 0.914, 0.184],
              [side * 0.786, 1.009, 0.205],
            ],
            0.013,
          ).material(silver),
        ]),
      ]
  return g.group(
    g.box.geometry({ width: 1.68, height: 0.19, depth: 4, radius: 0.052 }).position([0, 0.203, 0]).material(dark),
    enamel(hull),
    enamel(hood).position([0, 0.5 * separate, 0.25 * separate]),
    ...pontoons.map((panel, i) => enamel(panel).position([(2 * i - 1) * separate * 0.51, 0.24 * separate, 0])),
    g.group(...cabinParts).position([0, 0.86 * separate, -0.21 * separate]),
    g.box
      .geometry({ width: 1.56, height: 0.592, depth: 0.124, radius: 0.06 })
      .position([0, 0.521, -2.148])
      .material(red),
    g.box.geometry({ width: 1.68, height: 0.563, depth: 0.13, radius: 0.064 }).position([0, 0.52, 2.102]).material(red),
    g.box
      .geometry({ width: 0.833, height: 0.766, depth: 0.09, radius: 0.044 })
      .position([0, 0.605, 2.164])
      .material(dark),
    g.mesh(grill).position([0, 0.61, 0]).material(gold),
    g.mesh(grilleBars).material(silver),
    cylinder(0.095, 0.023, 0, 0.765, 2.265).material(gold),
    cylinder(0.078, 0.023, 0, 0.765, 2.281).material(dark),
    ...[-1, 1].map((side) =>
      tube(
        [
          [0, 0.75, 2.297],
          [side * 0.394, 0.841, 2.228],
        ],
        0.009,
      ).material(gold),
    ),
    ...lamps,
    ...stripe.map((m) => g.mesh(m).material(gold)),
    ...[-1, 1].flatMap((side) => [
      wheel(side, -1.475),
      wheel(side, 1.474),
      ...[-1, 1].map((end) =>
        tube(
          many(37, (i) => {
            const a = (i * PI) / 36,
              z = end * 1.475 + 0.425 * cos(a)
            return [side * (0.892 + 0.349 * swell(z)), 0.347 + 0.483 * sin(a), z] as const
          }),
          0.015,
        ).material(silver),
      ),
      tube(
        [
          [side * 0.883, 0.783, 0.3],
          [side * 0.947, 0.844, 0.91],
          [side * 0.931, 0.896, 1.79],
          [side * 0.872, 0.862, 2.11],
        ],
        0.009,
      ).material(gold),
      tube(
        [
          [side * 0.755, 0.76, -2.204],
          [side * 0.63, 0.843, -1.85],
          [side * 0.58, 0.95, -1.34],
        ],
        0.012,
      ).material(silver),
      ...many(3, (i) =>
        tube(
          [
            [side * 0.832, 0.72 + 0.036 * i, 0.39],
            [side * 0.888, 0.746 + 0.039 * i, 0.91],
          ],
          0.012,
        ).material(dark),
      ),
      g.sphere
        .scale([0.404, 0.406, 0.32])
        .position([side * 0.751, 0.607, -2.106])
        .material(red),
      cylinder(0.131, 0.098, side * 0.746, 0.623, -2.232).material(silver),
      cylinder(0.114, 0.1, side * 0.746, 0.623, -2.239).material({ color: "#ff1827", emission: 4.5 }),
      cylinder(0.074, 0.109, side * 0.746, 0.623, -2.242).material({ color: "#97000d", emission: 0.25 }),
      cylinder(0.035, 0.11, side * 0.746, 0.623, -2.249).material({ color: "#ff7860", emission: 2.2 }),
      ...[-1, 1].map((end) =>
        g.box
          .geometry({ width: 0.044, height: 0.153, depth: 0.071, radius: 0.018 })
          .position([side * 0.53, 0.205, end * 2.262])
          .material(gold),
      ),
    ]),
    ...[-1, 1].map((end) =>
      tube(
        many(33, (i) => {
          const u = (i - 16) / 16
          return [u * 0.99, 0.183 + 0.018 * u * u, end * (2.266 - 0.127 * u ** 4)] as const
        }),
        0.037,
      ).material(silver),
    ),
    g.box.geometry({ width: 0.385, height: 0.146, depth: 0.021 }).position([0, 0.407, -2.224]).material(dark),
    ...[-1, 1].map((k) =>
      g.group(
        cylinder(0.052, 0.164, 0.68 * k, 0.122, -2.198).material(silver),
        cylinder(0.041, 0.013, 0.68 * k, 0.122, -2.281).material(dark),
        tube(
          [
            [0.575 * k, 0.787, -2.173],
            [0.52 * k, 0.662, -2.232],
            [0.469 * k, 0.403, -2.234],
            [0.321 * k, 0.329, -2.232],
            [0, 0.322, -2.231],
          ],
          0.008,
        ).material(gold),
        tube(
          [
            [0, 0.588, -2.248],
            [0.176 * k, 0.609, -2.244],
            [0.24 * k, 0.664, -2.242],
          ],
          0.014,
        ).material(silver),
      ),
    ),
    cylinder(0.054, 0.025, 0, 0.585, -2.253).material(gold),
    cylinder(0.039, 0.028, 0, 0.585, -2.256).material(dark),
    tube(
      [
        [-0.44, 0.801, -2.171],
        [0, 0.806, -2.23],
        [0.44, 0.801, -2.171],
      ],
      0.012,
    ).material(gold),
  )
}
