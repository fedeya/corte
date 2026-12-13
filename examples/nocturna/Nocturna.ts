// bun run corte render examples/nocturna/Nocturna.ts --loudness -14 --output out/Nocturna.mp4
import { Animation, Film, Pixels, Sound, Space, Tempo, Video } from "corte-video"
import { Duration, Effect, Schema } from "effect"

const { sin, cos, PI, exp } = Math
const tau = PI * 2
const deg = 180 / PI
const { random } = Animation
const series = <T>(count: number, make: (i: number) => T) => Array.from({ length: count }, (_, i) => make(i))
const smooth = (t: number, a: number, b: number) => {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)))
  return u * u * (3 - 2 * u)
}
const cyan = "#16faff",
  pink = "#ff1875",
  chrome = "#54738e",
  rubber = "#100d21",
  yellow = "#ffac06",
  ice = "#baffff"
const gold = "#f6bb68"
const display = new URL("../turbina/assets/fonts/Bungee-Regular.ttf", import.meta.url)
const face = new URL("../cuadro/assets/fonts/Limelight-Regular.ttf", import.meta.url)
const lettering = (text: string) => Space.text(text, { font: display, depth: 0.052, spacing: 0.04 })

// Each texture is one block of apartments. Warm rooms, cool corridors and empty floors.
const windows = (seed: number): Space.Texture => {
  const width = 192,
    height = 768
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const col = Math.floor(x / 16),
        row = Math.floor(y / 16)
      const r = random(seed, col, row)
      const glass = x % 16 > 2 && x % 16 < 14 && y % 16 > 3 && y % 16 < 12
      const value = glass && r > 0.56 && row % 8 !== 0 ? (r - 0.55) * 1.9 * (y % 16 < 6 ? 0.63 : 1) : 0
      const base = x % 16 < 2 || y % 16 < 2 ? 4 : glass ? 16 : 10
      const warm = random(seed, 439, row) < 0.19
      const red = warm || seed === 4
      rgba.set(
        [
          base + value * (red ? 240 : 44),
          base + 5 + value * (warm ? 144 : red ? 56 : 166),
          base * 2 + 14 + value * (warm ? 68 : 196),
          255,
        ],
        (y * width + x) * 4,
      )
    }
  }
  return { width, height, rgba }
}
const circle = (radius: number, thickness: number) =>
  Space.tube({
    points: series(192, (i): Space.Vec3 => [radius * sin((tau * i) / 192), 0, radius * cos((tau * i) / 192)]),
    radius: thickness,
    segments: 6,
    closed: true,
  })
const City = Space.make("Nocturna", {
  meshes: {
    block: Space.box(),
    soft: Space.box({ radius: 0.11, segments: 3 }),
    pod: Space.box({ radius: 0.36, segments: 4 }),
    globe: Space.sphere({ radius: 1, segments: 96, rings: 48 }),
    orb: Space.sphere({ radius: 1, segments: 12, rings: 8 }),
    disk: Space.cylinder({ segments: 96 }),
    ring: circle(1, 0.012),
    hoop: circle(1, 0.046),
    cabin: Space.extrude({
      shape: [
        [-1.56, 0.15],
        [-0.97, 0.88],
        [-0.78, 0.96],
        [0.34, 0.96],
        [0.51, 0.89],
        [1.34, 0.15],
      ],
      depth: 1.81,
    }),
    road: Space.lathe({
      segments: 256,
      profile: [
        [48, -2.1],
        [62, -2.1],
        [62, -2.1],
        [62, -1.44],
        [62, -1.44],
        [48, -1.44],
        [48, -1.44],
        [48, -2.1],
      ],
    }),
    taxi: lettering("TAXI"),
    night: lettering("NOCTURNA"),
    version: lettering("0.2.0"),
    logo: Space.text("corte", { font: face, depth: 0.068 }),
    sign: lettering("24H"),
    east: lettering("SOL"),
    clock: Space.text("02:00", {
      font: new URL("../cuadro/assets/fonts/VT323-Regular.ttf", import.meta.url),
      depth: 0.065,
    }),
    cap: Space.lathe({ segments: 96, profile: series(48, (i) => [Math.cos((i * PI) / 94), Math.sin((i * PI) / 94)]) }),
    gleam: Space.tube({
      points: series(25, (i) => [Math.sin(i * 0.034 - 0.91), Math.cos(i * 0.034 - 0.91), 0]),
      segments: 10,
      radius: 0.016,
    }),
    shade: Space.lathe({
      segments: 64,
      profile: [
        [1, 0],
        [0.69, 1],
      ],
    }),
  },
  textures: { blue: windows(1), violet: windows(4), aqua: windows(3) },
})
type Point = Space.Vec3
const block = (position: Point, scale: Point, color: string, emission = 0) =>
  City.mesh("block").position(position).scale(scale).material({ color, emission })
const soft = (position: Point, scale: Point, color: string, emission = 0) =>
  City.mesh("soft")
    .position(position)
    .scale(scale)
    .material({ color, emission, roughness: 0.3, coat: { strength: 0.4 } })
const ball = (position: Point, scale: number | Point, color: string, emission = 0) =>
  City.mesh("orb").position(position).scale(scale).material({ color, emission })
const neon = (r: number, y: number, color: string, glow: number, height = 0.1) =>
  City.mesh("ring")
    .position([0, y, 0])
    .scale([r, height / 0.012, r])
    .material({ color, emission: glow })
const sides = [-1, 1]
const hull = (cab: boolean) =>
  City.group(
    soft([0, -0.21, 0], [4.87, 0.64, 2.15], rubber),
    soft([0, 0.035, 0], [5, 0.65, 2.24], cab ? yellow : "#202347", 0.14),
    soft([0, -0.33, 0], [4.77, 0.082, 2.22], cab ? cyan : pink, 2.8),
    City.mesh("cabin").material({ color: "#143456", metalness: 0.64, roughness: 0.11, coat: { strength: 1 } }),
    soft([-0.23, 0.956, 0], [1.47, 0.1, 1.94], cab ? yellow : "#edf0ff", 0.24),
    soft([2.41, 0, 0], [0.23, 0.22, 2.18], rubber),
    soft([-2.45, 0.04, 0], [0.19, 0.24, 2.19], rubber),
    soft([-2.553, 0.04, 0], [0.02, 0.088, 1.87], "#ff132e", 5),
    soft([2.535, 0.06, 0], [0.04, 0.08, 1.93], ice, 2.3),
    block([-0.21, 1.03, 0], [0.89, 0.14, 0.41], rubber),
    cab && soft([-0.21, 1.19, 0], [0.87, 0.3, 0.39], "#ffe05b", 0.7),
    sides.map((s) =>
      City.group(
        cab
          ? City.mesh("taxi")
              .rotation([0, s === 1 ? 0 : 180, 0])
              .position([-0.21, 1.1, 0.202 * s])
              .scale(0.25)
              .material({ color: rubber, unlit: true })
          : soft([-0.21, 1.19, 0.43 * s], [0.56, 0.24, 0.84], s > 0 ? pink : cyan, 5),
        block([-0.14, 0.69, 0.929 * s], [1.4, 0.038, 0.025], "#447bb8", 0.38).rotation([0, 0, 4]),
        block([-0.27, 0.653, 0.917 * s], [0.09, 0.55, 0.06], rubber),
        block([0.78, 0.634, 0.92 * s], [0.08, 0.89, 0.05], cab ? yellow : rubber, 0.3).rotation([0, 0, 46]),
        soft([0.89, 0.41, 1.065 * s], [0.32, 0.11, 0.21], rubber),
        soft([2.427, 0.225, 0.72 * s], [0.18, 0.16, 0.66], ice, 3),
        soft([-2.47, 0.23, 0.82 * s], [0.14, 0.14, 0.47], "#ff274d", 7),
        soft([-0.32, 0.11, 1.12 * s], [2.44, 0.26, 0.032], cab ? rubber : "#d5e4ff"),
        series(14, (i) =>
          block(
            [-1.04 + i * 0.136, 0.054 + 0.124 * (i % 2), 1.145 * s],
            [0.136, 0.124, 0.014],
            cab ? "#ffdf6a" : rubber,
            0.4,
          ),
        ),
        sides.map((axle) =>
          City.group.position([axle * 1.65, -0.11, 1.026 * s]).children(
            City.mesh("disk")
              .scale([1.03, 0.414, 1.03])
              .rotation([90, 0, 0])
              .material({ color: rubber, roughness: 0.49 }),
            City.mesh("disk")
              .scale([0.75, 0.442, 0.75])
              .rotation([90, 0, 0])
              .material({ color: chrome, metalness: 0.87, roughness: 0.22 }),
            City.mesh("hoop")
              .position([0, 0, 0.23 * s])
              .rotation([90, 0, 0])
              .scale(0.344)
              .material({ color: cab ? cyan : pink, emission: 5 }),
            ball([0, 0, 0.22 * s], [0.16, 0.16, 0.056], cab ? yellow : ice, 1.1),
          ),
        ),
        City.mesh("pod")
          .position([-2.07, -0.44, s * 0.81])
          .scale([1.22, 0.44, 0.6])
          .material({ color: chrome, metalness: 0.67, roughness: 0.32 }),
        ball([-2.65, -0.44, s * 0.81], [0.1, 0.155, 0.205], ice, 6),
      ),
    ),
  )
const Taxi = hull(true),
  Patrol = hull(false)
const lane = (theta: number, r: number, y: number): Point => [sin(theta) * r, y, cos(theta) * r]
const ride = (t: number, i: number) => {
  const cab = i === 0
  const delay = i === 0 ? 0 : i === 1 ? 0.24 : 0.39
  const u = t - delay
  const angle = cab ? 0 : -(i === 1 ? 8.5 : 14) / 55 + 0.047 * cos(u * 2.65)
  const laneChange = 2.75 * sin(2.04 * u) + 0.93 * sin(4.21 * u)
  const radius = 55 + (cab ? laneChange : i === 1 ? -2.66 + 0.4 * laneChange : 2.66 + 0.37 * laneChange)
  const leap = smooth(u, 11.6, 13.6) * (1 - smooth(u, 15.1, 17.5))
  const y = 0.13 * sin(u * 6) + 0.16 + leap * (cab ? 14 : 9) + (cab ? 0 : 0.5 + 0.42 * sin(6 * u))
  const flame = cab ? cyan : i === 1 ? pink : "#504eff"
  return City.group
    .position(lane(angle, radius, y))
    .rotation([
      cab ? 14 * sin(2 * u) : 5 * sin(4 * u),
      angle * deg - 7 * cos(u * 2),
      cab ? 19 * (smooth(u, 11.3, 12.3) - smooth(u, 12.4, 13.8) - smooth(u, 14.85, 15.6) + smooth(u, 16, 17.65)) : 0,
    ])
    .children(
      cab ? Taxi : Patrol,
      City.pointLight.position([0, -0.47, 0]).style({ color: flame, range: 3.7, intensity: 4 }),
      !cab &&
        City.pointLight
          .position([-0.21, 1.5, 0])
          .style({ color: sin(t * 14) > 0 ? pink : cyan, intensity: 5, range: 6 }),
      sides.map((s) =>
        City.group.position([-2.62, -0.44, s * 0.81]).children(
          City.mesh("orb")
            .scale([1.32 + 0.37 * cos(46 * t + s), 0.103, 0.152])
            .position([-0.69, 0, 0])
            .material({ color: flame, emission: 4.5 }),
          City.mesh("orb")
            .scale([2.72, 0.043, 0.068])
            .position([-2.6, 0, 0])
            .material({ color: flame, emission: 2.6, opacity: 0.49 }),
        ),
      ),
    )
}

// The circular racetrack is stationary in the toy. For the chase the camera travels
// with the cab and the scenery rotates around the same axis.
const tower = (texture: "blue" | "violet" | "aqua", color: string) =>
  City.group(
    City.mesh("block").material({ texture, unlit: true, emission: 0.36 }),
    block([0, 0.506, 0], [1.01, 0.018, 1.01], color, 1.8),
    block([0, 0.543, 0], [0.74, 0.07, 0.72], "#161431"),
    block([0.18, 0.625, 0], [0.023, 0.141, 0.02], chrome),
    ball([0.18, 0.7, 0], [0.033, 0.007, 0.033], pink, 4),
    sides.map((s) => block([s * 0.47, 0.11, 0.503], [0.017, 0.78, 0.012], color, 1.7)),
  )
const skyline = City.instances
  .variants({ blue: tower("blue", cyan), violet: tower("violet", pink), aqua: tower("aqua", "#899bff") })
  .placements(
    [8, 19, 31, 42, 68, 79, 90].flatMap((r, k) => {
      const n = Math.floor((tau * r) / 9.9)
      return series(n, (i): Space.Instance<"blue" | "violet" | "aqua"> => {
        const theta = (tau * (i + 0.48 * k)) / n
        const height = 16 + random(33, k, i) ** 1.7 * (k === 6 ? 7 : k === 5 ? 28 : k === 4 || k === 3 ? 23 : 49)
        return {
          variant: (i + k) % 5 === 0 ? "violet" : i % 2 === 0 ? "blue" : "aqua",
          position: lane(theta, r, height / 2 - 18),
          rotation: [0, theta * deg + (r > 55 ? 180 : 0), 0],
          scale: [6.7 + random(1, k, i) * 1.7, height, 5.65 + 2.46 * random(7, k, i)],
        }
      })
    }),
  )
const ringRows = (count: number, r: number, y: number) =>
  series(count, (i): Space.Instance => {
    const a = (tau * i) / count
    return { position: lane(a, r, y), rotation: [0, a * deg, 0] }
  })
const road = City.group(
  City.group.rotation([0, 48, 0]).children(
    block([0, 5.8, 55], [0.29, 2.35, 12.98], rubber),
    City.mesh("night")
      .position([-0.18, 5.15, 55])
      .rotation([0, -90, 0])
      .scale(1.62)
      .material({ color: "#ffe594", emission: 1.5 }),
    sides.map((s) => block([0, 2.3, 55 + s * 6.46], [0.3, 7.4, 0.36], rubber)),
    block([0, 4.62, 55], [0.36, 0.085, 12.94], cyan, 4),
  ),
  City.mesh("road").material({ color: "#141734", metalness: 0.32, roughness: 0.32 }),
  neon(55, -1.45, "#382866", 0, 0.01),
  sides.map((s) =>
    City.group(
      neon(55 + s * 6.78, -0.8, s > 0 ? cyan : pink, 3, 0.085),
      City.instances
        .placements(ringRows(96, 55 + s * 6.75, -1.13))
        .children(block([0, 0, 0], [0.18, 0.85, 0.22], rubber)),
      City.instances
        .placements(ringRows(68, 55 + s * 6, -1.423))
        .children(block([0, 0, 0], [2.49, 0.04, 0.24], s > 0 ? cyan : pink, 1.4)),
    ),
  ),
  City.instances.placements(ringRows(69, 55, -1.41)).children(block([0, 0, 0], [2.87, 0.046, 0.12], gold, 2)),
  City.instances.placements(ringRows(18, 55, -9.99)).children(block([0, 0, 0], [2.2, 17, 4.1], chrome)),
  City.instances.placements(ringRows(12, 55, 0).filter((_, i) => i !== 1 && i !== 10)).children(
    sides.map((s) =>
      City.group(
        block([0, 2.75, s * 6.82], [0.36, 8.52, 0.39], rubber),
        block([0, 3.04, s * 6.58], [0.19, 6.3, 0.072], s === 1 ? pink : cyan, 3.5),
        block([0, 6.22, s * 6.13], [0.442, 2.04, 0.42], rubber).rotation([s * 45, 0, 0]),
      ),
    ),
    block([0, 6.95, 0], [0.43, 0.35, 10.94], rubber),
    block([0, 6.74, 0], [0.31, 0.12, 8.84], ice, 3),
  ),
)
const signs = City.instances.placements(ringRows(10, 63.8, 3.5)).children(
  block([0, 0, 0], [6, 2.71, 0.37], "#0f0a28"),
  City.mesh("sign").rotation([0, 180, 0]).position([0, -0.715, -0.2]).scale(2).material({ color: pink, emission: 4 }),
  sides.map((s) => block([0, s * 1.26, -0.21], [5.85, 0.072, 0.042], pink, 3.3)),
)
const sun = City.instances
  .placements(ringRows(8, 46.8, 3.5))
  .children(
    block([0, 0, 0], [5.5, 2.4, 0.2], pink, 0.65),
    City.mesh("east").position([0, -0.59, 0.17]).scale(1.52).material({ color: "#fff2a0", emission: 1.24 }),
  )
const lens = (position: Point, target: Point, fov: number, up: Point = [0, 1, 0]): Space.Camera => ({
  position,
  target,
  up,
  projection: { kind: "perspective", fov },
})
const shot = (t: number) => {
  const z = 55 + 2.75 * sin(2.04 * t) + 0.93 * sin(4.21 * t)
  if (t < 3.2) {
    return lens([-3.97 - 4.8 * smooth(t, 0, 3), 0.54 + 1.9 * smooth(t, 0.6, 3.2), z + 1.6], [0, 0.33, z], 52, [
      0,
      1,
      0.14 * cos(3 * t),
    ])
  }
  if (t < 6.4) {
    return lens([5 + 2.6 * sin(t * 2.1), 1.3 + 0.63 * sin(3 * t), 55 + 0.46 * (z - 55) + 4.25], [0, 0.4, z - 0.5], 50, [
      0.08,
      1,
      0.22 * sin(t * 1.8),
    ])
  }
  if (t < 9.6) return lens([1, 8.3 + (t - 6.4) * 5.2, 55], [-2, 0, 55], 47, [sin(t * 1.74), 0, cos(t * 1.74)])
  if (t < 11.6) return lens([5, 0.14, z + 1.3], [-1, 0.54, z], 51)
  if (t < 17.6) {
    const leap = smooth(t, 11.6, 13.6) * (1 - smooth(t, 15.1, 17.5))
    const a = (t - 11.6) * 1.12
    const d = 8 + 5 * leap
    return lens([sin(a) * d, 1.9 + leap * 16, 55 + 0.54 * (z - 55) + cos(a) * 5.32], [0, 0.4 + 14 * leap, z], 48, [
      0.12,
      1,
      0.26 * sin(a),
    ])
  }
  const pull = smooth(t, 17.6, 22)
  const lift = smooth(t, 17.6, 19.65)
  const distance = 8 * exp(3.735 * pull)
  const retreat = smooth(t, 19.13, 22)
  return lens(
    [-6 - 9 * lift + 14 * retreat, 1.75 + 55 * lift + 24 * retreat, 55 + 3.91 * (1 - lift) + retreat * (distance - 55)],
    [0, pull * 7, z * (1 - retreat)],
    42,
    [-0.22 * sin(lift * PI), 1, 0],
  )
}

// Brass base and glass shell. The streetlights become the lights of a snow globe.
const plinth = (y: number, r: number, h: number, color: string) =>
  City.mesh("disk")
    .position([0, y, 0])
    .scale([r * 2, h, r * 2])
    .material({ color, roughness: 0.31, metalness: 0.28 })
const clock = City.group
  .position([160, -18, 24])
  .rotation([0, -24, 0])
  .children(
    soft([0, -22, 0], [116, 17, 82], "#39203a"),
    block([0, -22, 1], [114, 11, 82], "#ffeac9"),
    soft([0, -9, 0], [107, 9, 78], "#b65a42").rotation([0, 6, 0]),
    soft([0, 15, 0], [89, 43, 47], "#22223a"),
    soft([0, 15, 23], [82, 35, 7], rubber),
    City.mesh("clock").position([0, 5, 27]).scale(30).material({ color: "#ff5436", emission: 2.3 }),
    soft([0, 38, 0], [39, 6, 15], "#545271"),
  )
const flakes = series(550, (i) => {
  const a = tau * random(8, i)
  const d = Math.sqrt(random(9, i)) * 82
  return { radius: d, theta: a, ceiling: Math.sqrt(94 * 94 - d * d) }
})
const dust = (t: number) =>
  City.instances
    .placements(
      flakes.map(({ radius, theta, ceiling }, i): Space.Instance => ({
        position: lane(theta + t * 0.1, radius, -14 + ceiling * ((random(25, i) + 10 - t * 0.09) % 1)),
        opacity: smooth(t, 19.2, 20.4),
        scale: 0.16 + 0.45 * random(8, i),
        tint: i % 3 === 0 ? gold : ice,
      })),
    )
    .children(City.mesh("orb").material({ emission: 1.4 }))
const nightstand = City.group(
  soft([0, -71, 0], [627, 43, 348], "#653039"),
  block([0, -35, -197], [1180, 630, 14], "#422744"),
  series(33, (i) => block([i * 25 - 400, 40, -185], [2.8, 488, 2.6], "#50334e")),
  plinth(-34, 97, 31, "#401b30"),
  plinth(-49, 103, 5, gold),
  plinth(-44, 99, 3, "#a66b38"),
  plinth(-18, 100, 4, gold),
  plinth(-14.7, 97, 2.7, "#331426"),
  soft([0, -34, 96], [112, 26, 6], "#de9652"),
  soft([0, -34, 99], [107, 23, 3], "#260e28"),
  City.mesh("logo").position([-16, -40, 101]).scale(22).material({ color: "#fff3bf", emission: 0.56 }),
  City.mesh("version").position([34, -38, 101]).scale(8.9).material({ color: gold, emission: 0.35 }),
  City.mesh("cap")
    .position([0, -14, 0])
    .scale(98)
    .material({ color: "#9ec8ff", opacity: 0.15, roughness: 0.22, metalness: 0.4 }),
  City.mesh("gleam")
    .position([0, -14, 0])
    .rotation([18, 0, -9])
    .scale(98.5)
    .material({ color: "#ffe7c6", opacity: 0.77, emission: 1 }),
  City.mesh("gleam")
    .position([0, -14, 0])
    .rotation([32, -11, 69])
    .scale(98.7)
    .material({ color: "#8fdfff", opacity: 0.67, emission: 0.65 }),
  City.group
    .position([-162, 0, -32])
    .children(
      plinth(-45, 46, 10, "#ff994b"),
      plinth(9, 5, 106, "#f5ac60"),
      City.mesh("shade")
        .position([0, 46, 0])
        .scale([78, 80, 78])
        .material({ color: "#ff8f37", emission: 1.18, doubleSided: true }),
      ball([0, 54, 0], 23, "#ffb663", 3.5),
      City.pointLight.position([0, 36, 48]).style({ color: "#ffa455", range: 332, intensity: 4.2 }),
      City.pointLight.position([0, 54, -91]).style({ color: "#ff7428", range: 289, intensity: 3.3 }),
      block([39, 25, 0], [0.9, 71, 0.9], gold),
      ball([39, -10, 0], 3.1, gold),
    ),
  City.pointLight.position([137, 65, 138]).style({ color: "#778cff", range: 315, intensity: 2.1 }),
  clock,
)
const Chase = City.view({
  name: "Chase",
  props: Schema.Struct({ offset: Schema.Finite }),
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.props.offset + h.reads.time.age
    const pull = smooth(t, 17.6, 22)
    return h.world
      .camera(shot(t))
      .environment({
        background: "#24174b",
        tone: "neutral",
        exposure: 0.15,
        light: { direction: [0.38, 0.94, 0.4], ambient: 0.46, sky: "#fff5ff", ground: "#9171fe" },
        sky: { kind: "gradient", zenith: "#28145c", horizon: "#578bc1", ground: "#24194c", shown: false },
        bloom: { threshold: 0.97, strength: 0.48, radius: 31 },
        fog: { near: 9 + pull * 322, far: 68 + pull * 660, color: "#562674" },
      })
      .children(
        City.group.rotation([0, -t * 24 + smooth(t, 19, 20) * (t - 19) * 21, 0]).children(skyline, road, signs, sun),
        City.group.rotation([0, smooth(t, 19, 20) * (t - 19) * 21, 0]).children(ride(t, 0), ride(t, 1), ride(t, 2)),
        t >= 19 && nightstand,
        t > 19.2 && dust(t),
        City.mesh("disk").position([0, -20, 0]).scale([196, 4, 196]).material({ color: rubber }),
      )
  },
})
// A small lateral colour split grows towards the lens edge at speed.
const lensGlass = Pixels.filter("Nocturna/Lens", {
  params: Schema.Struct({ frame: Schema.Finite, split: Schema.Finite }),
  reach: () => 5,
  sksl: `
uniform shader layer;
uniform float2 layerSize;
uniform float frame;
uniform float split;
half4 main(float2 p) {
  float2 uv = p/layerSize - .5;
  float r = dot(uv,uv);
  float2 shift = 16.*uv*r*split;
  half3 rgb = half3(layer.eval(clamp(p+shift,float2(.5),layerSize-.5)).r,
    layer.eval(p).g,layer.eval(clamp(p-shift,float2(.5),layerSize-.5)).b);
  float3 q = fract(float3(p.xyx+frame*.21)*.1031);
  q += dot(q,q.yzx+33.33);
  float n = fract((q.x+q.y)*q.z)-.5;
  return half4(half3(float3(rgb)*(1.045-.84*r)+n*.031),1.);
}`,
})
const Ride = Video.view({
  name: "Ride",
  props: Schema.Struct({ offset: Schema.Finite }),
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.props.offset + h.reads.time.age
    const city = h.space(Chase(h, { props: h.props }))
    return h.layer
      .geometry({ width: 1920, height: 1080 })
      .style({ filters: [lensGlass.with({ frame: Math.floor(t * 30), split: 0.98 - 0.89 * smooth(t, 18, 21) })] })
      .children(t < 19 ? city.shutter({ samples: 3, open: 0.52 }) : city)
  },
})

// The arpeggio under the sirens turns into the teeth of a music box.
const pitch = (midi: number) => tau * 440 * 2 ** ((midi - 69) / 12)
const key = { args: { midi: Schema.Int } }
const bell = Sound.make("Porcelain", key, ({ midi }) => {
  const w = pitch(midi)
  return {
    length: "1.6 seconds",
    role: "music",
    render: (t) => {
      const a = t * w
      return (
        Math.min(1, t * 630) *
        exp(-3.4 * t) *
        (sin(a) * 0.54 + 0.25 * sin(2.002 * a) + exp(-10 * t) * (0.17 * sin(4.47 * a) + 0.15 * sin(8.23 * a)))
      )
    },
  }
})
const motor = Sound.make("Magnetic", key, ({ midi }) => {
  const w = pitch(midi)
  return {
    length: "0.38 seconds",
    role: "music",
    render: (t) => {
      const a = t * w
      return (
        Math.min(1, t * 250) *
        (1 - smooth(t, 0.17, 0.38)) *
        (0.52 * sin(a) + 0.32 * sin(2 * a + 0.74 * sin(2.008 * a)) + 0.17 * sin(4.01 * a))
      )
    },
  }
})
const laser = Sound.make("Pulse", key, ({ midi }) => {
  const w = pitch(midi)
  return {
    length: "0.6 seconds",
    role: "music",
    render: (t) => {
      const a = t * w
      return (
        Math.min(1, t * 310) *
        exp(-8 * t) *
        (0.44 * sin(a + 1.41 * exp(-6 * t) * sin(3 * a)) + 0.32 * sin(1.007 * a) + 0.12 * sin(1.996 * a))
      )
    },
  }
})
const kick = Sound.synth("Piston", {
  length: "0.4 seconds",
  role: "music",
  render: (t, noise) =>
    Math.min(1, t * 820) *
    exp(-9 * t) *
    (0.92 * sin(tau * (47 * t + 2.68 * (1 - exp(-40 * t)))) + 0.23 * exp(-42 * t) * noise()),
})
const snap = Sound.synth("Brake", {
  length: "0.3 seconds",
  role: "music",
  render: (t, noise) =>
    Math.min(1, t * 550) * (0.48 * exp(-22 * t) * sin(tau * 181 * t) + 0.42 * exp(-13 * t) * noise()),
})
const hat = Sound.synth("Spray", {
  length: "0.12 seconds",
  role: "music",
  render: (t, noise) => noise() * exp(-48 * t),
})
const pass = Sound.synth("Flyby", {
  length: "1.5 seconds",
  render: (t, noise) => {
    const a = tau * (243 * t - 63 * t * t)
    return sin((PI * t) / 1.5) ** 4 * (0.18 * noise() + 0.43 * sin(a + 0.35 * sin(9 * t)) + 0.17 * sin(3.1 * a))
  },
})
const siren = Sound.synth("Distant patrol", {
  length: "7 seconds",
  render: (t) =>
    (0.5 - 0.5 * cos((tau * t) / 7)) *
    (sin(tau * 587 * t + 79 * sin(8 * t)) + 0.32 * sin(tau * 1174 * t + 158 * sin(8 * t))),
})
const whine = Sound.synth("Throttle", {
  length: "19.2 seconds",
  render: (t) => {
    const a = tau * (92 * t + 22 * sin(t * 1.3) + 14 * sin(3.1 * t) + 8 * t * smooth(t, 11.6, 13))
    return smooth(t, 0, 0.3) * (1 - smooth(t, 17, 19.2)) * (0.4 * sin(a) + 0.21 * sin(2 * a) + 0.12 * sin(a * 2.99))
  },
})
const play = (voice: Sound.Sound, seconds: number, gain: number, pan = 0) =>
  Sound.play(voice, { offset: Duration.seconds(seconds), gain, pan })
const score = Effect.gen(function* () {
  yield* play(whine, 0, 0.12)
  yield* play(siren, 1.1, 0.045, -0.53)
  yield* play(siren, 8.8, 0.051, 0.47)
  for (const cut of [2.9, 5.85, 7.6, 9.6, 11.6, 13.6, 16.8, 19.2]) {
    yield* play(pass, cut - 0.79, 0.22, -0.74)
    yield* play(pass, cut - 0.72, 0.27, 0.69)
  }
  const melody = [76, 79, 83, 86, 83, 79, 86, 88]
  for (let bar = 0; bar < 12; bar++) {
    const at = bar * 1.6
    const root = bar % 4 === 3 ? 38 : bar % 4 === 2 ? 36 : 40
    for (let beat = 0; beat < 4; beat++) {
      const onset = at + beat * 0.4
      yield* play(kick, onset, beat % 2 === 0 ? 0.63 : 0.44)
      if (beat % 2 === 1) yield* play(snap, onset, 0.36)
      yield* play(motor({ midi: beat === 3 ? root + 7 : root }), onset + 0.1, 0.38)
      yield* play(hat, onset + 0.2, 0.13, 0.38)
      if (bar > 1) yield* play(hat, onset + 0.3, 0.07, -0.35)
    }
    for (const [i, midi] of melody.entries()) {
      if ((bar < 2 || bar === 7) && i % 2 === 1) continue
      const note = laser({ midi: midi + (bar % 4 === 3 ? -2 : 0) })
      const side = 0.42 * cos(i * PI)
      yield* play(note, at + i * 0.2, 0.19, side)
      yield* play(note, at + i * 0.2 + 0.3, 0.063, -side)
    }
  }
  for (const [i, midi] of [...melody, 83, 76].entries()) {
    const note = bell({ midi })
    yield* play(note, 19.2 + i * 0.36, 0.34, i % 2 === 0 ? -0.29 : 0.29)
    yield* play(note, 19.44 + i * 0.36, 0.088, i % 2 === 0 ? 0.42 : -0.42)
  }
})
export default Film.make({
  video: { width: 1920, height: 1080, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      yield* score
      for (const [key, offset, beats] of [
        ["Ignition", 0, 8],
        ["Patrol", 3.2, 8],
        ["Spiral", 6.4, 8],
        ["Overdrive", 9.6, 5],
        ["Flight", 11.6, 15],
        ["Bedside", 17.6, 16],
      ] satisfies Array<[string, number, number]>) {
        yield* Film.shot(Ride, Effect.succeed({ offset }), { key, length: yield* Tempo.beats(beats) })
      }
    }),
}).pipe(Film.provide([Tempo.layer({ bpm: 150 })]), Film.entry)
