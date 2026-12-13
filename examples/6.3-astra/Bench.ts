import { Space, type Video } from "corte-video"
import { Schema } from "effect"
import { art, many, seededRandom, smoothStep, medium } from "./art.ts"
import { workshopCamera } from "./Optics.ts"

const g = Space.tags
const steel = { color: "#bcc3c9", metalness: 0.82, roughness: 0.27 }
const graphite = { color: "#515458", metalness: 0.55, roughness: 0.39 }
const rubber = { color: "#1a1e24", roughness: 0.7 }
const porcelain = { color: "#c5c5bf", roughness: 0.41, coat: { strength: 0.26 } }
const tpu = { color: "#ba2d1b", roughness: 0.52 }
const box = (x: number, y: number, z: number, w: number, h: number, d: number, r = 0.01) =>
  g.box.geometry({ width: w, height: h, depth: d, radius: r, segments: 3 }).position([x, y, z])
const disc = (x: number, y: number, z: number, r: number, h: number) =>
  g.cylinder.geometry({ radius: r, height: h, segments: 64 }).position([x, y, z])
const bolt = (x: number, y: number, z: number, r = 0.042) =>
  g
    .group(
      disc(0, 0, 0, r, 0.031).material(steel),
      g.cylinder.geometry({ radius: r * 0.6, height: 0.04, segments: 6 }).material(rubber),
    )
    .rotation([90, 0, 0])
    .position([x, y, z])
const shaft = (a: Space.Vec3, b: Space.Vec3, r: number) => g.tube.geometry({ points: [a, b], radius: r, segments: 28 })
const stripes = Space.shader("TurnedSteel", {
  params: Schema.Struct({ pads: Schema.Finite }),
  surface: `
    let n=reflect(-input.viewDirection,surface.normal);
    let p=input.localPosition;
    let brushed=fract(sin(dot(floor(vec2f(p.y*560.,p.x*29.)),vec2f(19.15,41.7)))*4171.1);
    let band=exp(-abs(n.x+.74)*9.)+.57*exp(-abs(n.x-.94)*8.);
    let contact=params.pads*pow(abs(n.x),10.)*(1.-smoothstep(.21,.39,abs(p.y)));
    surface.color*=.80+.19*brushed;
    surface.color=mix(surface.color,vec3f(.69,.155,.105),.76*contact);
    surface.emission+=vec3f(.49,.52,.54)*band+vec3f(.33,.011,.004)*contact;`,
})
const benchTop = Space.shader("MachinedAluminium", {
  params: Schema.Struct({}),
  surface: `
    let p=input.localPosition.xz;
    let r=fract(p*2.+.5)-.5;
    let spot=length(r);
    let scratch=fract(sin(dot(floor(p*vec2f(12.,350.)),vec2f(42.7,18.1)))*4198.2);
    let stain=.5+.5*sin(p.x*5.+sin(p.y*11.))*cos(9.*p.y+p.x);
    surface.color*=(.67+.22*scratch+.09*stain)*smoothstep(.037,.061,spot);
    surface.emission+=vec3f(.087)*exp(-abs(spot-.059)*158.)*(1.+sin(22.*r.x));
    surface.roughness=.38+.14*stain+.1*scratch;`,
})
const garden = Space.shader("Courtyard", {
  params: Schema.Struct({}),
  surface: `
    let p=input.uv;
    var c=vec3f(.86,.93,1.02);
    for (var j=0; j<4; j++){
      let f=f32(j);
      let u=p*vec2f(32.,20.)*(.48+.38*f)+f*9.4;
      let n=fract(sin(dot(floor(u),vec2f(28.4,11.7)))*4317.2);
      let leaves=.5+.5*sin(15.*p.x+3.*sin(13.*p.y)+f*.68);
      let shade=smoothstep(.26,.79,leaves*n+.24*p.x);
      c=mix(c,mix(vec3f(.04,.082,.035),vec3f(.73,.81,.39),n*n),shade*.86);
    }
    surface.color=c*vec3f(1.03,1.,.91);
    surface.emission+=c*.11;`,
})
const checkers = Space.shader("Tiles", {
  params: Schema.Struct({}),
  surface: `
    let cell=floor(input.uv*68.);
    let value=0.032+0.009*((cell.x+cell.y)%2.);
    surface.color=vec3f(value,value*.99,value*.94);`,
})
function insert(side: number, soft: boolean) {
  const pad = soft ? tpu : graphite
  return g.group(
    box(-side * 0.165, 0.503, 0, 0.084, 0.533, 0.399, 0.018).material(pad),
    ...many(6, (i) => box(-side * 0.233, 0.285 + i * 0.089, 0, 0.085, 0.075, 0.413, 0.012).material(pad)),
    ...many(3, (i) =>
      box(-side * 0.179, 0.334 + i * 0.167, 0.2, 0.041, 0.113, 0.007, 0.003).material(
        soft ? { color: "#681914" } : rubber,
      ),
    ),
    ...[-1, 1].map((k) => box(-side * 0.105, 0.503 + 0.157 * k, 0, 0.12, 0.069, 0.415, 0.008).material(pad)),
  )
}
function jaw(side: number, soft: boolean, opening: number, explode = 0, exchange?: number) {
  return g
    .group(
      box(0, 1.23, 0, 0.42, 0.232, 0.49, 0.044).material(graphite),
      box(side * 0.065, 0.827, 0, 0.102, 0.84, 0.36, 0.036)
        .rotation([0, 0, -side * 10])
        .material(graphite),
      box(-side * 0.062, 0.909, 0, 0.089, 0.552, 0.36, 0.028)
        .rotation([0, 0, side * 15])
        .material(graphite),
      box(-side * 0.036, 0.503, 0, 0.215, 0.629, 0.418, 0.037).material(graphite),
      ...(exchange === undefined
        ? [
            insert(side, soft)
              .rotation([0, 58 * side * explode, side * explode * 14])
              .position([-side * 0.29 * explode, -0.19 * explode, 0.6 * explode]),
          ]
        : [
            insert(side, false).position([
              -0.48 * smoothStep(exchange, 1654, 1672),
              0,
              -1.73 * smoothStep(exchange, 1667, 1689),
            ]),
            insert(side, true).position([
              -0.416 * (1 - smoothStep(exchange, 1680, 1696)),
              0,
              1.62 * (1 - smoothStep(exchange, 1652, 1688)),
            ]),
          ]),
      bolt(-0.094, 1.23, 0.25),
      bolt(0.094, 1.23, 0.25),
      bolt(0, 0.689, 0.21, 0.035),
      bolt(0, 0.335, 0.21, 0.035),
    )
    .position([side * (0.718 + opening), 0, 0])
}
export function assembly(h: Video.H, t: number, studio = false) {
  const open = 1 - smoothStep(t, 23.13, 24.25),
    spin = 37 * Math.sin((t - 23.45) * 2.77)
  const view = g.world
    .camera({
      position: [0, 1.42, 5.57],
      target: [0, studio ? 0.68 : 1.12, 0],
      projection: { kind: "perspective", fov: studio ? 27 : 24 },
    })
    .environment({
      light: { direction: [-0.5, 1, 0.57], shadow: { softness: 0.042 } },
      sky: { kind: "panorama", panorama: art.studio, strength: 0.72, rotation: [0, 31, 0], shown: false },
      occlusion: { radius: 0.21, strength: 0.9 },
      tone: "neutral",
    })
    .children(
      g
        .group(
          ...[-1, 1].map((side) => jaw(side, true, 0.088, open).rotation([0, side * open * 21, -side * open * 13])),
        )
        .rotation([7 * open, spin + 76 * open, 9 * open]),
      g.pointLight.position([1.7, 3.52, 2]).style({ color: "#f2f8ff", intensity: 7, range: 6 }),
    )
  return h.space(view).geometry({ width: 1280, height: 720 })
}
const weight = (pads: number) =>
  g.group(
    disc(0, 0.51, 0, 0.45, 0.799)
      .material({ ...steel, roughness: 0.39 })
      .material(stripes.with({ pads })),
    ...[0.135, 0.9].map((y) => disc(0, y, 0, 0.457, 0.03).material(steel)),
    disc(0, 0.916, 0, 0.421, 0.012).material(steel),
    g.text
      .geometry({ font: medium, depth: 0.003 })
      .position([0, 0.49, 0.458])
      .scale(0.135)
      .material({ color: "#222428", roughness: 0.58 })
      .children("1 kg"),
  )

const filament = Space.shader("Filament", {
  params: Schema.Struct({}),
  surface: `let layer=cos(input.localPosition.y*837.);
    surface.color*=.79+.13*layer;
    surface.roughness=.67-.08*layer;`,
})

// Print the channels as walls, leaving air between the two skins.
function printedJaw() {
  const shell = { color: "#383d44", roughness: 0.66 }
  const wall = (x: number, z: number, w: number, d: number, angle = 0) =>
    box(x, 0.106, z, w, 0.212, d, 0.006).rotation([0, angle, 0]).material(tpu).material(filament.with({}))
  return g.group(
    ...[-1, 1].map((k) =>
      g.lathe
        .geometry({
          profile: [
            [0.079, 0.003],
            [0.137, 0.003],
            [0.145, 0.012],
            [0.145, 0.191],
            [0.137, 0.207],
            [0.089, 0.207],
            [0.073, 0.19],
            [0.073, 0.016],
            [0.079, 0.003],
          ],
        })
        .position([-0.936, 0, k * 0.145 - 0.096])
        .material({ ...shell, doubleSided: true }),
    ),
    box(-0.799, 0.102, -0.093, 0.068, 0.204, 0.433, 0.019).material(shell),
    box(-0.404, 0.103, -0.203, 0.845, 0.206, 0.105, 0.016).rotation([0, -6, 0]).material(shell),
    box(-0.555, 0.103, 0.009, 0.552, 0.206, 0.091, 0.018).rotation([0, 14, 0]).material(shell),
    box(0.018, 0.103, -0.093, 0.695, 0.206, 0.177, 0.016).material(shell),
    ...[-1, 1].map((k) => box(k * 0.236, 0.103, 0.036, 0.085, 0.206, 0.099, 0.009).material(shell)),
    wall(0, 0.092, 0.645, 0.027),
    wall(0, 0.246, 0.645, 0.029),
    ...many(7, (i) => wall(-0.31 + 0.103 * i, 0.169, 0.024, 0.152)),
    ...many(6, (i) => wall(-0.259 + 0.103 * i, 0.282, 0.077, 0.068)),
    ...[-1, 1].flatMap((k) => [wall(0.145 * k, 0.055, 0.042, 0.099), wall(0.145 * k, 0.015, 0.098, 0.03)]),
    ...many(6, (i) =>
      g.tube
        .geometry({
          points: many(33, (j) => {
            const a = (j * Math.PI) / 16
            return [-0.259 + 0.103 * i + 0.041 * Math.cos(a), 0.212, 0.17 + 0.073 * Math.sin(a)] as const
          }),
          radius: 0.004,
        })
        .material({ color: "#df5039", roughness: 0.61 }),
    ),
  )
}
function printer(t: number) {
  const z = 0.168 + 0.074 * Math.sin(t * 36)
  const x = 0.253 * Math.sin(t * 19) + 2.4 * smoothStep(t, 31.04, 31.38)
  const print = printedJaw()
  return g.group(
    box(0, -0.048, 0, 4, 0.091, 3).material({ color: "#765f43", metalness: 0.62, roughness: 0.51 }),
    box(-1.58, 0, 1.39, 0.63, 0.006, 0.009, 0.002).material(tpu),
    box(0, 0, 1.436, 3.87, 0.006, 0.009, 0.002).material(steel),
    ...many(44, (i) =>
      box(-1.923, 0.001, -1.39 + i * 0.063, i % 5 ? 0.039 : 0.082, 0.003, 0.005, 0.001).material(steel),
    ),
    print.scale([1, 1, -1]).rotation([0, 11, 0]).position([-0.021, 0, -0.987]),
    ...[-1, 1].map((k) => box(k * 2.19, 1.78, -1.62, 0.177, 3.9, 0.21).material(graphite)),
    box(0, 1.88, -2.08, 7, 4, 0.15).material(rubber),
    print,
    g
      .group(
        box(0, 1.147, 0, 1.16, 1.22, 0.839, 0.092).material(porcelain),
        ...[-1, 1].map((k) => box(0.413 * k, 0.346, 0, 0.19, 0.162, 0.678, 0.048).material(rubber)),
        box(0, 0.493, 0, 1.03, 0.271, 0.819, 0.034).material(graphite),
        disc(0, 1.12, 0.422, 0.356, 0.066).rotation([90, 0, 0]).material(rubber),
        ...many(19, (i) =>
          box(0, 1.12, 0.466, 0.017, 0.619, 0.027)
            .rotation([0, 0, i * 9.47])
            .material(graphite),
        ),
        disc(0, 1.12, 0.47, 0.178, 0.04).rotation([90, 0, 0]).material(steel),
        g.lathe
          .geometry({
            profile: [
              [0.033, 0.214],
              [0.133, 0.303],
              [0.133, 0.38],
            ],
          })
          .material({ color: "#b39b87", metalness: 0.56, roughness: 0.33 }),
        ...many(19, (i) => box(-2.19, 1.35 + i * 0.042, -1.57, 0.26, 0.021, 0.04, 0.003).material(steel)),
        box(0, 0.978, -0.616, 8, 0.183, 0.26).material(rubber),
        ...many(114, (i) => box(i * 0.049 - 2.8, 0.979, -0.48, 0.014, 0.171, 0.019, 0.004).material(graphite)),
        ...[0.82, 1.15].map((y) => shaft([-5, y, -0.627], [5, y, -0.627], 0.05).material(steel)),
      )
      .position([x, 0.65 * smoothStep(t, 31.04, 31.38), z]),
  )
}
function room(y: number) {
  const shoulder: Space.Vec3 = [4.13, 1.12, -0.25],
    elbow: Space.Vec3 = [3.12, 3.48 + y * 0.47, -0.25],
    wrist: Space.Vec3 = [0, 3.05 + y, 0]
  return g.group(
    box(0, -0.18, 0, 18, 0.35, 8, 0.079).material(steel).material(benchTop.with({})),
    box(0, 3, -4, 21, 8, 0.12).material({ color: "#898b87" }),
    box(0, 0.41, -3.1, 16, 0.12, 1.62).material(graphite),
    box(-1, 1.022, -3.37, 14, 0.307, 0.11).material(porcelain),
    ...many(13, (i) => bolt(i * 0.734 - 5, 1.021, -3.298, 0.09)),
    ...[5.84].map((x) =>
      g.group(
        box(x, 2.2, -3.63, 1.61, 1.32, 0.36, 0.056).material(porcelain),
        ...many(4, (i) => bolt(x - 0.54 + 0.36 * i, 2.37, -3.432, 0.067)),
        shaft([x, 0, -3.62], [x, 1.92, -3.62], 0.062).material(graphite),
      ),
    ),
    ...[-1, 1].map((k) =>
      g.group(
        box(k * 2.16, 0.113, 0.3, 1.09, 0.213, 0.614, 0.046).material(graphite),
        ...many(11, (i) => box(k * 2.16 - 0.4 + i * 0.078, 0.126, 0.614, 0.039, 0.088, 0.01).material(rubber)),
        ...many(4, (i) => disc(k * 2.16 - 0.242 + i * 0.156, 0.238, 0.28, 0.059, 0.054).material(steel)),
        disc(k * 1.62, 0.033, 1.61, 0.411, 0.064).material(graphite),
        disc(k * 1.62, 0.072, 1.61, 0.322, 0.028).material(steel),
      ),
    ),
    box(-3, 3.56, -3.82, 8.5, 4.25, 0.12).material({ unlit: true }).material(garden.with({})),
    ...many(5, (i) => box(-7.14 + i * 2.08, 3.56, -3.68, 0.13, 4.38, 0.24).material(steel)),
    box(-3, 1.42, -3.65, 8.6, 0.16, 0.52).material(steel),
    box(-3, 3.86, -3.65, 8.6, 0.095, 0.24).material(steel),
    box(-3.67, 1.36, -0.88, 2.76, 1.69, 0.13, 0.05).material(rubber),
    box(-3.67, 0.43, -0.89, 0.149, 0.89, 0.17).material(graphite),
    ...many(13, (i) =>
      box(-4.42 + 0.21 * Math.sin(i), 0.83 + i * 0.078, -0.81, 0.36 + 0.26 * Math.sin(i), 0.016, 0.008).material({
        color: i % 2 ? "#628d97" : "#729e82",
        emission: 0.35,
      }),
    ),
    ...many(3, (i) =>
      g.tube
        .geometry({
          points: many(
            61,
            (k) =>
              [
                -3.93 + 0.024 * k,
                1.04 + 0.352 * i + 0.057 * Math.sin(k / 7 + i) + 0.111 * smoothStep(k, 24 + i * 4, 26 + i * 4),
                -0.799,
              ] as const,
          ),
          radius: 0.01,
        })
        .material({ color: i === 1 ? "#7fbb9d" : "#7e96b5", emission: 0.32 }),
    ),
    // Bench camera, its column and the jointed bracket.
    disc(2.14, 0.053, -0.6, 0.384, 0.106).material(graphite),
    disc(2.14, 1.13, -0.6, 0.131, 2.23).material(steel),
    ...[0.22, 1.71, 2.13].map((yy) => disc(2.14, yy, -0.6, 0.169, 0.132).material(graphite)),
    box(2.13, 1.85, -0.6, 0.34, 0.49, 0.37, 0.036).material(steel),
    g
      .group(
        box(0, 0, 0, 0.69, 0.341, 0.324, 0.054).material(graphite),
        disc(-0.397, 0, 0, 0.149, 0.152).rotation([0, 0, 90]).material(rubber),
        disc(-0.49, 0, 0, 0.092, 0.06).rotation([0, 0, 90]).material(steel),
        box(0.263, 0, 0, 0.025, 0.348, 0.34).material(porcelain),
      )
      .rotation([0, 0, 23])
      .position([2.45, 1.857, -0.33]),
    // Cable looms, controller boards and braided leads.
    ...many(3, (i) =>
      g
        .group(
          box(0, 0.061, 0, 1.024, 0.104, 0.55).material({ color: "#1f403b" }),
          ...many(11, (j) =>
            box(
              seededRandom(j, i) * 0.94 - 0.47,
              0.142,
              seededRandom(j + 40, i) * 0.466 - 0.23,
              0.042 + 0.106 * seededRandom(j + 22, i),
              0.08,
              0.097,
            ).material(j % 4 ? rubber : steel),
          ),
          ...many(4, (j) =>
            disc(j * 0.111 - 0.19, 0.141, 0.206, 0.018, 0.067).material({
              color: j % 2 ? "#ec533a" : "#96f8a3",
              emission: 1.1,
            }),
          ),
        )
        .rotation([0, i * 29, 0])
        .position([i * 1.26 - 1.48, 0, -1.47 + 0.22 * i]),
    ),
    ...many(8, (i) =>
      g.tube
        .geometry({
          points: many(36, (k) => {
            const u = k / 35
            const x = -1.91 + 3.96 * u + 0.18 * Math.sin(i + u * 6)
            return [
              x,
              0.028 + 0.029 * (1 + Math.sin(i + u * 6.28)) + 0.07 * (1 - u),
              -0.97 +
                0.49 * smoothStep(Math.abs(x), 0.7, 1.52) -
                0.25 * Math.cos(i * 0.83 + u * 3.72) +
                0.12 * Math.sin(11 * u + i),
            ] as const
          }),
          radius: 0.018,
        })
        .material({ color: i % 3 === 0 ? "#881e15" : i % 3 === 1 ? "#20202a" : "#253447" }),
    ),
    box(-2.47, 0.32, 2.1, 1.66, 0.64, 1, 0.052).material(graphite),
    ...many(8, (i) => box(-1.62, 0.113 + i * 0.052, 2.1, 0.019, 0.022, 0.7, 0.003).material(rubber)),
    disc(-2, 0.69, 1.96, 0.069, 0.121).material(steel),
    ...many(6, (i) =>
      g.tube
        .geometry({
          points: many(
            42,
            (j) =>
              [-2.8 + j * 0.124, 0.057 + i * 0.021, -0.81 + 0.25 * Math.cos(j * 0.42 + i * 0.68) - i * 0.084] as const,
          ),
          radius: 0.015,
        })
        .material({ color: i % 2 ? "#942f24" : "#262833" }),
    ),
    disc(4.13, 0.162, -0.25, 0.716, 0.324).material(graphite),
    disc(4.13, 0.62, -0.25, 0.482, 0.97).material(porcelain),
    shaft(shoulder, elbow, 0.365).material(porcelain),
    shaft(elbow, wrist, 0.347).material(porcelain),
    shaft(wrist, [0, 1.76 + y, 0], 0.228).material(porcelain),
    ...[0.22, 0.27, 0.75].map((u) =>
      disc(4.13 - 1.01 * u, 1.12 + (2.36 + 0.47 * y) * u, -0.25, 0.38, 0.057)
        .rotation([0, 0, 20])
        .material(rubber),
    ),
    ...[0.71, 0.84, 1.01, 2.63].map((x) =>
      disc(x, wrist[1] + ((elbow[1] - wrist[1]) * x) / 3.12, (-0.25 * x) / 3.12, 0.36, 0.063)
        .rotation([0, 0, 90])
        .material(graphite),
    ),
    ...[0.288, 0.336, 0.917, 1.05].map((yy) => disc(4.13, yy, -0.25, 0.49, 0.051).material(steel)),
    ...many(4, (i) => disc(0, 2.088 + y + i * 0.092, 0, 0.298, 0.055).material(i % 2 ? graphite : steel)),
    g.tube
      .geometry({
        points: [
          [4.31, 1.18, 0.034],
          [4.17, 2.07, 0.095],
          [3.62, elbow[1] - 0.32, 0.083],
          [3.47, elbow[1] + 0.47, 0.09],
          [2.99, elbow[1] + 0.596, 0.09],
          [2.42, elbow[1] + 0.44, 0.11],
          [1.35, wrist[1] + 0.401, 0.066],
          [0.61, wrist[1] + 0.39, 0.047],
          [0.206, wrist[1] + 0.212, 0.057],
          [0.04, wrist[1] - 0.61, 0.16],
          [0.644, 2.39 + y, 0.077],
          [0.731, 1.82 + y, 0.087],
        ],
        radius: 0.047,
        segments: 12,
      })
      .material(rubber),
    ...[shoulder, elbow, wrist].map(([x, yy, z]) =>
      g.group(
        disc(x, yy, z, 0.534, 0.864).rotation([90, 0, 0]).material(porcelain),
        disc(x, yy, z + 0.446, 0.368, 0.081)
          .rotation([90, 0, 0])
          .material(steel),
        disc(x, yy, z + 0.486, 0.244, 0.045)
          .rotation([90, 0, 0])
          .material(porcelain),
        disc(x, yy, z + 0.519, 0.16, 0.044)
          .rotation([90, 0, 0])
          .material(graphite),
        disc(x, yy, z + 0.544, 0.117, 0.02)
          .rotation([90, 0, 0])
          .material(steel),
        ...many(8, (i) => bolt(x + 0.295 * Math.cos(i * 0.7854), yy + 0.295 * Math.sin(i * 0.7854), z + 0.488, 0.033)),
      ),
    ),
    disc(0, 2 + y, 0, 0.35, 0.14).material(graphite),
  )
}
export function bench(h: Video.H, t: number, post = true, w = 1280, d = 720) {
  const f = Math.round(t * 60)
  const real = f >= 1799,
    printing = real && f < 1897,
    soft = f >= 1688
  const slip = smoothStep(f, 1590, 1644),
    grasp = smoothStep(f, 1737, 1798),
    rise = smoothStep(f, 1924, 1984)
  const pull = f < 1961 ? 0 : 0.43 + 0.57 * smoothStep(f, 1961, 2037)
  const y = real ? rise * 0.98 : soft ? grasp * 0.87 : slip * 1.59
  const opening = real
    ? 0.26 * (1 - smoothStep(f, 1898, 1919))
    : soft
      ? 0.07 * (1 - smoothStep(f, 1710, 1724))
      : 0.26 * (1 - smoothStep(f, 1542, 1562)) + 0.04 * slip
  const pinch = f >= 1650 && f < 1710
  const target: Space.Vec3 = printing
    ? f < 1834
      ? [0, 0.221, 0.17]
      : f < 1868
        ? [-0.24, 0.811, 0.19]
        : [-0.338, 0.106, -0.45]
    : pinch
      ? [0.498, 0.57, 0]
      : real
        ? [1.57 * pull, 0.778 + 1.09 * pull, 0]
        : [0, (soft ? 0.83 : 0.99) + 0.4 * y, 0]
  const cam: Space.Vec3 = printing
    ? f < 1834
      ? [0.049, 0.363, 0.917]
      : f < 1868
        ? [-1.09, 1.454, 3.72]
        : [0.69, 1.916, 1.584]
    : pinch
      ? [-1.04, 1.066, 1.23]
      : real
        ? [-0.39 + 1.41 * pull, 1.46 + 1.39 * pull, 3.06 + 8.18 * pull]
        : soft
          ? [-0.88 * grasp, 1.04 - 0.88 * grasp, 3.29 + 0.4 * grasp]
          : [
              1.15 * Math.sin((t - 25.62) * 2.91),
              2.32 + 0.32 * Math.cos(t * 4),
              4.8 - 1.58 * Math.sin(Math.PI * smoothStep(t, 25.6, 26.79)) + 0.94 * slip,
            ]
  const system = g
    .group(
      box(0, 1.608, 0, 2.74, 0.466, 0.691, 0.054).material(steel),
      box(0, 1.611, 0.342, 2.51, 0.307, 0.024).material(graphite),
      box(0, 1.611, 0.356, 2.466, 0.27, 0.024).material(steel),
      ...many(41, (i) => box(-0.39 + 0.0195 * i, 1.61, 0.373, 0.006, 0.064, 0.005, 0.001).material(graphite)),
      ...[-1, 1].map((side) => bolt(side * 1.146, 1.696, 0.373, 0.028)),
      g.text
        .geometry({ font: medium, depth: 0.001 })
        .position([-0.83, 1.62, 0.372])
        .scale(0.058)
        .material(graphite)
        .children("GR-04"),
      g.text
        .geometry({ font: medium, depth: 0.001 })
        .position([0.834, 1.62, 0.372])
        .scale(0.05)
        .material(graphite)
        .children("24 V"),
      disc(0, 2.01, 0, 0.329, 0.364).material(steel),
      disc(0, 2.091, 0, 0.343, 0.094).material(graphite),
      ...[-1, 1].flatMap((k) => [jaw(k, soft, opening), bolt(k * 1.154, 1.61, 0.387)]),
    )
    .position([0, y, 0])
  const stage = g.world
    .camera({
      position: cam,
      target,
      projection: { kind: "perspective", fov: 35 },
      focus: { blur: printing ? 0.021 : real ? 0.021 + 0.012 * pull : pinch ? 0.019 : 0.009 },
    })
    .environment({
      background: real ? "#545965" : "#1e2226",
      light: { direction: real ? [-0.91, 0.86, -0.64] : [-0.41, 1, 0.62], shadow: { softness: 0.039 } },
      sky: {
        kind: "panorama",
        panorama: real ? art.workshop : art.studio,
        strength: real ? 0.68 : 0.61,
        rotation: [0, real ? 74 : 17, 0],
        shown: false,
      },
      fog: { color: real ? "#9faaa8" : "#212327", near: real ? 16 : 5.5, far: real ? 24 : 11 },
      tone: "neutral",
      occlusion: { radius: 0.29, strength: 1 },
      exposure: printing ? (f < 1834 ? -0.39 : -0.81) : real ? -0.43 : -0.24,
    })
    .post(
      post &&
        workshopCamera.with({
          distance: Math.hypot(cam[0] - target[0], cam[1] - target[1], cam[2] - target[2]),
          day: real ? 1 : 0,
        }),
    )
    .children(
      ...(printing
        ? [printer(t)]
        : pinch
          ? [
              jaw(1, false, 0, 0, f),
              g.plane
                .geometry({ width: 48, height: 48 })
                .rotation([-90, 0, 0])
                .position([0, -0.11, 0])
                .material(checkers.with({})),
            ]
          : [
              system,
              weight(soft ? 1 - smoothStep(opening, 0, 0.33) * 0.56 : 0).position([
                0,
                soft ? y : 0.13 * Math.sin(Math.PI * smoothStep(t, 26.18, 26.49)),
                0,
              ]),
              disc(0, 0.051, 0, 0.685, 0.095).material(graphite),
              disc(0, 0.103, 0, 0.602, 0.017).material(graphite),
              disc(0, 0.013, 0, 0.699, 0.026).material(steel),
              ...many(8, (i) =>
                disc(0.633 * Math.sin(i * 0.7854), 0.099, 0.633 * Math.cos(i * 0.7854), 0.031, 0.015).material(steel),
              ),
              ...(real
                ? [room(y)]
                : [g.plane.geometry({ width: 48, height: 48 }).rotation([-90, 0, 0]).material(checkers.with({}))]),
            ]),
      g.pointLight.position([-2.1, 3.8, -1.48]).style({ color: "#e3efff", intensity: 12, range: 8 }),
      g.pointLight
        .position([2.44, 1.43, 1.67])
        .style({ color: real ? "#fff7ef" : "#cee1f0", intensity: 2.4, range: 6 }),
    )
  return h.space(stage).geometry({ width: w, height: d })
}
