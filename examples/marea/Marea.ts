// Marea · corte 0.2.0
// bun run corte render examples/marea/Marea.ts --loudness -14 --output out/Marea.mp4
import {
  Animation,
  Assets,
  Camera,
  Deform,
  Film,
  Path,
  Pixels,
  Points,
  Scene,
  Sound,
  Space,
  Tempo,
  Text,
  Transition,
  Video,
} from "corte-video"
import { Duration, Effect, Option, Result, Schema } from "effect"

const { PI, sin, cos, exp } = Math
const tau = 2 * PI
const { random } = Animation
const video = { width: 1920, height: 1080, fps: 30 }
const frame = { width: video.width, height: video.height }
const center = { x: 960, y: 540 }
const paper = "#faebcc"
const ink = "#081c2a"
const blue = "#10516a"
const jade = "#31aba4"
const vermilion = "#f3391c"
const gold = "#ffbd60"
const display = Assets.font("Limelight", new URL("../cuadro/assets/fonts/Limelight-Regular.ttf", import.meta.url))
const mono = Assets.font("JetBrains Mono", new URL("../cuadro/assets/fonts/JetBrainsMono-Medium.ttf", import.meta.url))
const series = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i))
const clamp = (x: number) => Math.max(0, Math.min(1, x))
const ease = (x: number) => {
  const u = clamp(x)
  return u * u * (3 - 2 * u)
}
const ramp = (t: number, a: number, b: number) => ease((t - a) / (b - a))
const wash = (...colors: ReadonlyArray<string>) =>
  Scene.Paint.Linear({
    from: { x: 0, y: 0 },
    to: { x: 0, y: "100%" },
    stops: colors.map((color, i) => ({ color, offset: i / (colors.length - 1) })),
  })
const canvas = { ...frame, at: { x: 0, y: 0 } }
const pen = (h: Video.H, d: string | Path.Path, paint: string, width: number, opacity = 1) =>
  h.path.source(d).style({ stroke: { paint, width, cap: "round", join: "round" }, opacity })
const disk = (h: Video.H, x: number, y: number, r: number, fill: string) =>
  h.ellipse.geometry({ at: { x, y }, anchor: "center", width: r * 2, height: r * 2 }).style({ fill })
const ring = (h: Video.H, x: number, y: number, r: number, stroke: string, width: number, opacity = 1) =>
  h.ellipse
    .geometry({ at: { x, y }, anchor: "center", width: r * 2, height: r * 2 })
    .style({ stroke: { paint: stroke, width }, opacity })
const type = (h: Video.H, text: string, x: number, y: number, size: number, fill: string, tracking = 3) =>
  h.label
    .geometry({ at: { x, y }, anchor: "center" })
    .style({ font: mono, fontSize: size, fill, letterSpacing: tracking })
    .children(text)

// Two frequencies of paper grain. A travelling wave refracts the ink under water.
const woodcut = Pixels.filter("Marea/Print", {
  params: Schema.Struct({ time: Schema.Finite, water: Schema.Finite }),
  reach: ({ water }) => 8 * water + 2,
  sksl: `
uniform shader layer;
uniform float2 layerSize;
uniform float time;
uniform float water;
float fleck(float2 p) {
  float3 q = fract(p.xyx * float3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
half4 main(float2 p) {
  float2 uv = p / layerSize - .5;
  float ripples = sin(p.y*.043 + 2.*time + 1.4*sin(p.x*.009-time)) + .48*sin(.085*p.y - time*3.);
  float2 offset = float2(ripples * 3., 2.*sin(.01*p.x + .014*p.y + time*2.)) * water;
  float grain = fleck(floor(p)) - .5;
  float fiber = fleck(floor(p / float2(5.,2.))) - .5;
  float3 c = float3(layer.eval(clamp(p + offset + grain, float2(.5), layerSize-.5)).rgb);
  c *= 1.04 - .29*dot(uv,uv);
  c += (.092*grain + .042*fiber + .032*(fleck(floor(p) + floor(time*12.))-.5));
  return half4(half3(c), 1.);
}`,
})
const print = (h: Video.H, time: number, water = 0) =>
  h.layer.geometry(frame).style({ filters: [woodcut.with({ time, water })] })

const folio = (h: Video.H, t: number, number: string, caption: string, light = false) =>
  h.group
    .geometry(frame)
    .style({ opacity: ramp(t, 0.2, 0.8) * (1 - ramp(t, 3.5, 4.1)) })
    .children(
      h.rect.geometry({ width: 1920, height: 240 }).style({
        fill: Scene.Paint.Linear({
          from: { x: 0, y: 0 },
          to: { x: 0, y: "100%" },
          stops: [
            { offset: 0, color: light ? paper : ink, opacity: 0.97 },
            { offset: 0.35, color: light ? paper : ink, opacity: 0.86 },
            { offset: 1, color: light ? paper : ink, opacity: 0 },
          ],
        }),
      }),
      disk(h, 86, 86, 11, vermilion),
      h.label
        .geometry({ at: { x: 115, y: 86 }, anchor: { x: "start", y: "center" } })
        .style({ font: mono, fontSize: 34, letterSpacing: 2, fill: light ? ink : paper })
        .children(number + "   /   " + caption),
    )

// A landscape drawn in stacks of contour lines. The gilt edge is pulled along the crest.
const tide = (h: Video.H, t: number, layer: number) => {
  const y = 580 + layer * 103
  const a = sin(t * 1.35 + layer * 1.7) * 72
  const b = cos(t * 1.1 + layer) * 85
  const crest = (dy: number) =>
    `M-50 ${y + a + dy} C405 ${y - 320 + b + dy} 600 ${y + 250 + dy} 1040 ${y + a + dy} S1690 ${y - 250 + b + dy} 1980 ${y - 30 + dy}`
  const fill = layer === 0 ? "#64b6a6" : layer === 1 ? "#157e83" : layer === 2 ? blue : layer === 3 ? "#0b354d" : ink
  return h.group(
    h.path
      .geometry(canvas)
      .source(crest(0) + "V1250 H-50Z")
      .style({ fill }),
    pen(h, series(25, (i) => crest(6 + i * (5 + 0.21 * i))).join(" "), paper, 1.45, 0.36).geometry(canvas),
    h.path
      .geometry(canvas)
      .source(crest(0))
      .style({
        stroke: {
          paint: gold,
          width: [
            [0, 1],
            [0.33, 7],
            [0.8, 2],
            [1, 6],
          ],
          range: { from: 0, to: ramp(t + 0.15, layer * 0.18, 1.25 + layer * 0.18) },
        },
      }),
  )
}
const Dawn = Video.view({
  name: "Dawn",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const y = 500 - 176 * ramp(t, 0, 2.1) + 216 * ramp(t, 2.6, 4)
    const r = 162 + 45 * ramp(t, 0, 2) + 72 * ramp(t, 3, 4)
    const sun = disk(h, 960, y, r, vermilion)
    const beams = series(145, (i) => {
      const a = (tau * i) / 145 + t * 0.022
      return `M${960 + (r + 26) * cos(a)} ${y + (r + 26) * sin(a)} l${1200 * cos(a)} ${1200 * sin(a)}`
    })
    return print(h, t).children(
      h.rect.geometry(frame).style({ fill: wash("#ead3af", paper, "#ffbf75") }),
      pen(h, beams.join(" "), "#be742d", 1.4, 0.32).geometry(canvas),
      ring(h, 960, y, r + 14, vermilion, 2),
      sun,
      series(9, (i) => ring(h, 960, y, r + 38 + 44 * i + 12 * t, "#cb7338", 1.5, 0.42)),
      series(5, (i) => tide(h, t, i)),
      h.group
        .geometry(frame)
        .style({ opacity: 1 - ramp(t, 2.65, 3.85) })
        .children(
          h.rect.geometry({ at: { x: 0, y: 600 }, width: 1920, height: 480 }).style({
            fill: Scene.Paint.Linear({
              from: { x: 0, y: 0 },
              to: { x: 0, y: "100%" },
              stops: [
                { offset: 0, color: ink, opacity: 0 },
                { offset: 0.75, color: ink, opacity: 0.74 },
              ],
            }),
          }),
          h.label
            .geometry({ at: { x: 960, y: 813 }, anchor: "center" })
            .style({
              font: display,
              fontSize: 194,
              fill: paper,
              shadow: { color: ink, opacity: 0.85, blur: 12, x: 0, y: 5 },
            })
            .children("corte"),
          type(h, "0.2.0", 960, 961, 44, paper, 12),
        ),
      t > 2.75 && disk(h, 960, y, r, vermilion).style({ opacity: ramp(t, 2.75, 3.9) }),
    )
  },
})

// Tail, scales and whiskers share a travelling bend. Its amplitude falls to zero at the skull.
const swim = Deform.field("Marea/Swim", {
  params: Schema.Struct({ phase: Schema.Finite }),
  map: ([x, y, z], { phase }) => {
    const u = Math.max(0, 1 - ((x + 0.5) * 1320) / 1080)
    const turn = phase + (x + 0.5) * 8.4
    return [x + 0.03 * u * u * cos(turn), y + 0.237 * u * u * sin(turn) + 0.018 * u * cos(turn), z]
  },
})
const eye = Video.ref("pupil")
const scaleLines = series(14, (col) =>
  series(9, (row) => {
    const x = 409 + col * 39
    const y = 390 + (row - 4) * 43 + (col % 2) * 21
    return `M${x} ${y - 22} q-42 22 0 44 m-5 -37 q-26 15 0 30`
  }).join(" "),
).join(" ")
const tail =
  "M440 385 C295 393 374 132 67 99 C183 166 101 224 236 309 Q141 300 75 253 Q112 372 272 392 Q168 467 39 420 Q115 576 268 501 Q167 629 78 631 C298 692 322 450 440 423Z"
const body =
  "M350 400 C534 370 656 199 930 246 Q1099 265 1205 369 Q1221 389 1193 396 Q1210 416 1149 444 C871 634 643 473 350 418Z"
const koi = (h: Video.H, phase: number, dark: boolean, hero = false) => {
  const base = dark ? ink : vermilion
  const trim = dark ? jade : gold
  const fin = dark ? blue : "#bd1820"
  const paddle = "M950 441 C888 491 851 594 604 639 C736 646 851 631 931 536 Q956 496 950 441Z"
  return h.group
    .geometry({ width: 1320, height: 780 })
    .deform(swim.with({ phase }), { columns: 80, rows: 14 })
    .children(
      h.path.source("M490 361 Q572 312 610 222 C687 234 728 121 985 219 L908 275 Z").style({ fill: fin }),
      pen(
        h,
        series(29, (i) => `M${561 + 12 * i} 337 l${54 + i * 0.8} ${-100 - 51 * sin((i / 28) * PI)}`).join(" "),
        trim,
        2.4,
      ),
      h.path.source(tail).style({ fill: base, stroke: { paint: trim, width: 3 } }),
      h.group
        .geometry({ width: 1320, height: 780 })
        .children(
          h.mask(h.path.source(tail).style({ fill: "white" })),
          pen(h, series(52, (i) => `M411 407 Q296 ${365 + 1.75 * i} 41 ${51 + i * 14}`).join(" "), trim, 2.2, 0.88),
        ),
      h.path.source(body).style({ fill: paper, stroke: { paint: trim, width: 4 } }),
      h.group
        .geometry({ width: 1320, height: 780 })
        .children(
          h.mask(h.path.source(body).style({ fill: "white" })),
          h.path
            .source(
              "M328 426 Q528 416 603 445 T762 443 Q826 383 863 440 Q893 470 937 437 Q872 377 958 282 L1014 193 L304 201Z",
            )
            .style({ fill: base }),
          h.path
            .source(
              "M390 375 C518 399 596 293 700 292 Q610 409 736 403 Q652 450 558 397 L454 446Z M848 217 Q753 271 784 321 T927 312 L919 199Z",
            )
            .style({ fill: dark ? vermilion : ink }),
          pen(h, scaleLines, trim, 2.6, 0.88),
          h.path.source("M964 233 C989 292 997 386 1086 379 Q1156 372 1223 400 L1229 215Z").style({ fill: base }),
          pen(
            h,
            "M1018 288 C951 316 936 421 1010 445 Q1053 453 1091 418 M997 307 Q902 388 1003 462 M1198 395 Q1150 401 1143 391",
            ink,
            5,
          ),
          pen(h, "M1109 422 Q1137 428 1152 409 M1073 298 Q1034 285 1012 303", gold, 6),
        ),
      h.group
        .geometry({ width: 1320, height: 780 })
        .style({ transform: { origin: { x: 950, y: 441 }, rotation: 10 * sin(phase + 0.8) } })
        .children(
          h.path.source(paddle).style({ fill: fin, stroke: { paint: trim, width: 4 } }),
          pen(
            h,
            series(16, (i) => `M943 466 Q${853 + i * 5} ${555 + i * 3} ${661 + i * 10} ${632 - i * 2}`).join(" "),
            trim,
            2.4,
          ),
        ),
      disk(h, 1090, 345, 38, ink),
      disk(h, 1090, 345, 33, gold),
      disk(h, 1090, 345, 28, ink),
      hero ? disk(h, 1090, 345, 19, vermilion).id(eye.id) : disk(h, 1090, 345, 19, vermilion),
      disk(h, 1098, 337, 6, paper),
      pen(
        h,
        `M1186 405 C1267 406 1238 491 1281 ${488 + sin(phase) * 32} M1169 420 Q1226 494 1162 ${520 + 33 * cos(phase)}`,
        trim,
        4,
      ),
    )
}
const ocean = wash(ink, "#0c4558", "#082034")
const plankton = (h: Video.H, t: number) =>
  h.instances
    .placements(
      series(620, (i) => ({
        x: ((random(11, i) * 2200 + 2200 - 70 * t) % 2200) - 120,
        y: ((random(12, i) * 1320 + 1320 - 36 * t) % 1320) - 120,
        scale: 0.1 + random(13, i) ** 4,
        opacity: 0.15 + 0.7 * random(14, i),
        tint: i % 4 === 0 ? gold : paper,
      })),
    )
    .children(h.ellipse.geometry({ width: 7, height: 7 }).style({ fill: "white" }))
const Swim = Video.view({
  name: "Swim",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const plan = Camera.start(eye.box({ padding: 17 })).to(
      Camera.fixed({ left: 0, top: 0, right: 1920, bottom: 1080 }),
      { start: "0 seconds", length: "2.2 seconds" },
      { anchor: "from" },
    )
    return print(h, t, 0.26).children(
      h.rect.geometry(frame).style({ fill: ocean }),
      h.camera
        .geometry(frame)
        .frame(plan, h.reads.time)
        .children(
          series(38, (i) =>
            pen(
              h,
              `M-30 ${100 + i * 28} C510 ${-440 + i * 33 + 120 * sin(t)} 1110 ${1405 - i * 14} 1960 ${74 + i * 29}`,
              jade,
              2,
              0.3,
            ),
          ),
          plankton(h, t),
          h.group
            .geometry({
              at: { x: 60 + 76 * t + 1280 * ramp(t, 4.5, 6.1), y: 195 + 60 * sin(1.6 * t) },
              width: 1320,
              height: 780,
            })
            .style({ transform: { rotation: -9 + 8 * cos(1.6 * t) } })
            .children(koi(h, t * 4.6, false, true)),
        ),
      folio(h, t - 1.6, "01", "CÁMARA  +  DEFORMACIÓN"),
    )
  },
})

const minnow = (h: Video.H) =>
  h.path.geometry({ width: 32, height: 14 }).source("M0 0L9 6Q19 -4 32 7Q20 18 9 8L0 14L3 7Z").style({ fill: "white" })
const black = Assets.font("Inter Display", new URL("../cuadro/assets/fonts/InterDisplay-Black.otf", import.meta.url))
const title = "MAREA"
const titleSize = 432
const Shoal = Video.view({
  name: "Shoal",
  reads: { time: Video.Time, fonts: Video.Fonts },
  view: (h) => {
    const t = h.reads.time.age
    const layout = Result.getOrThrow(Text.layout(title, { fonts: h.reads.fonts, fontSize: titleSize }))
    const positions = layout.clusters.flatMap((c) => Points.inside(c.outline, { spacing: 15 }))
    const copies = positions.map(({ x, y }, i) => {
      const destX = x + (1920 - layout.width) / 2
      const destY = y + (1080 - layout.height) / 2
      const arrive = ramp(t, 0.03 + destX * 0.0004 + random(7, i) * 0.4, 1.26 + destX * 0.00048 + random(5, i) * 0.32)
      const exit = ramp(t, 4.1 + random(1, i) * 0.45, 5.98)
      const angle = ((i * 2.39996) % tau) + exit * 6 + t * 0.36 - tau
      const r = 62 + random(4, i) ** 2 * 1100
      const startX = 1240 * random(8, i) - 1130 + 730 * t
      const wave = sin(startX * 0.005 - t * 3.7)
      const startY = 530 + wave * 235 + (random(6, i) + random(9, i) - 1) * 415
      return {
        x: (1 - exit) * (startX * (1 - arrive) + destX * arrive) + exit * (960 + r * cos(angle)),
        y:
          (1 - exit) * (startY * (1 - arrive) + (destY + sin(t * 5 + x * 0.01) * 5) * arrive) +
          exit * (540 + r * sin(angle)),
        rotation:
          (1 - arrive) * 45 * cos(startX * 0.005 - t * 3.7) + sin(i + 6 * t) * 9 + exit * ((angle * 180) / PI + 90),
        tint: i % 6 === 0 ? vermilion : i % 4 === 0 ? gold : paper,
        scale: 0.55 + (0.34 * random(3, i) + 0.24) * (1 - arrive) + exit * 0.64,
      }
    })
    const solid = ramp(t, 2.8, 3.12) * (1 - ramp(t, 4.1, 4.54))
    return print(h, t, 0.32).children(
      h.rect.geometry(frame).style({ fill: ocean }),
      plankton(h, t),
      h.instances.placements(copies).children(minnow(h)),
      h.group
        .geometry(frame)
        .style({ opacity: solid })
        .children(
          h.rect.geometry(frame).style({ fill: vermilion }),
          h.label
            .geometry({ at: center, anchor: "center" })
            .style({ font: black, fontSize: titleSize, fill: paper })
            .children(
              ...Array.from(title, (letter, i) => {
                const lift = sin(PI * ramp(t, 2.9 + i * 0.12, 3.65 + i * 0.12))
                return h.span
                  .style({
                    translate: { x: 0, y: -143 * lift },
                    transform: { rotation: -12 * lift },
                    fill: i === 2 ? ink : paper,
                  })
                  .children(letter)
              }),
            ),
        ),
      folio(h, t, "02", "TEXTO  +  INSTANCIAS"),
    )
  },
})

// One gold-rimmed scale, with two enamel faces. Each ring opens a little later than the last.
const Shell = Space.make("Nautilus", {
  meshes: {
    petal: Space.extrude({
      shape: series(32, (i) => {
        const a = (tau * i) / 32
        return [0.54 * cos(a) * (1 + 0.42 * sin(a)), sin(a)]
      }),
      depth: 0.07,
    }),
    bead: Space.sphere({ radius: 1, segments: 24, rings: 16 }),
  },
})
const gilded = { color: "#ffb244", metalness: 0.77, roughness: 0.26, emission: 0.16 }
const Flower = Shell.view({
  name: "Flower",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const reveal = ramp(t, 0, 2.7)
    const dive = ramp(t, 2.45, 4.65)
    const overhead = ramp(t, 4.65, 6.5)
    const burst = ramp(t, 6.65, 8)
    const beat = exp(-8 * sin(PI * t * 2) ** 2)
    const radius = 4.1 + reveal * 9.2 - dive * 6.7 + overhead * 9.4 - 12 * burst
    const tilt = dive * 1.26 - overhead * 1.26
    const enamel = (color: string) =>
      h.group(
        h.mesh("petal").material(gilded),
        ...[-1, 1].map((side) =>
          h.group.position([0, 0, side * 0.05]).children(
            h
              .mesh("petal")
              .scale([0.935, 0.965, 0.65])
              .material({ color, roughness: 0.31, metalness: 0.23, coat: { strength: 0.62 }, emission: 0.09 }),
            h
              .mesh("bead")
              .scale([0.061, 0.061, 0.061])
              .position([0, 0.72, side * 0.018])
              .material(gilded),
          ),
        ),
      )
    const petals = {
      red: enamel("#f32a0e"),
      sea: enamel("#00777f"),
      white: enamel("#fff2cc"),
      night: enamel("#10253d"),
    }
    const rows = series(12, (ringIndex) => {
      const count = 9 + ringIndex * 4
      const open = ramp(t, ringIndex * 0.102, 1.5 + ringIndex * 0.11)
      const rise = sin(4 * t - ringIndex * 0.72)
      const distance = 0.91 + ringIndex * 0.56 + burst * ringIndex * 0.43
      return series(count, (i): Space.Instance<keyof typeof petals> => {
        const id = ringIndex * 65 + i
        const a =
          (tau * i) / count + 0.27 * ringIndex + t * (0.14 + 1.15 / (ringIndex + 2)) + 1.1 * (1 - open) + burst * 1.66
        const lunge = 1 - open
        const radial = distance + lunge * 4 * random(5, id)
        const size = 0.69 + 0.055 * ringIndex
        return {
          variant:
            ringIndex % 5 === 0
              ? "red"
              : ringIndex % 5 === 1
                ? "white"
                : ringIndex % 5 === 2
                  ? "sea"
                  : ringIndex % 5 === 3
                    ? "night"
                    : "red",
          position: [
            radial * cos(a),
            radial * sin(a),
            0.27 * rise - 0.19 * ringIndex + lunge * (random(7, id) - 0.5) * 10 + burst * random(8, id) * 7,
          ],
          rotation: [
            -27 + 18 * rise + 9 * beat + burst * 95,
            21 + 17 * cos(t * 2 + ringIndex * 0.94) + lunge * 270,
            (180 * a) / PI - 67 + 12 * rise,
          ],
          scale: [size, size * 1.3, size],
        }
      })
    }).flat()
    return h.world
      .camera({
        position: [radius * sin(tilt), 0.4 * sin(t), radius * cos(tilt)],
        target: [0, 0, -0.6],
        projection: { kind: "perspective", fov: 43 },
      })
      .environment({
        tone: "neutral",
        exposure: 0.55,
        occlusion: { radius: 0.25, strength: 0.85 },
        light: { direction: [0.32, 0.75, 1], ambient: 0.33, ground: "#ffb495", sky: "#c9e5ff" },
        sky: { kind: "gradient", zenith: "#49638c", horizon: "#ffe9cc", ground: "#403047", shown: false },

        bloom: { threshold: 1.3, radius: 25, strength: 0.29 },
      })
      .children(
        h.pointLight
          .position([3 * cos(2 * t), 3 * sin(2 * t), 2.6])
          .style({ color: "#ffc17f", range: 9, intensity: 4 }),
        h.instances.variants(petals).placements(rows),
        h
          .mesh("bead")
          .scale(0.61 + 0.024 * beat + burst * 2.1)
          .material({ color: vermilion, coat: { strength: 1 }, emission: 0.44 }),
      )
  },
})
const Nautilus = Video.view({
  name: "Nautilus",
  reads: { time: Video.Time },
  view: (h) =>
    print(h, h.reads.time.age).children(
      h.rect.geometry(frame).style({ fill: ink }),
      h.space(Flower(h, {})),
      folio(h, h.reads.time.age, "03", "INSTANCIAS 3D  +  LUZ"),
    ),
})

// A cut with a rippling perimeter. Each ring carries the colour of the next shot.
const Breaker = Transition.make("Breaker", {
  view: (h, { outgoing, incoming, progress }) => {
    const waves = (offset: number) =>
      "M" +
      series(192, (i) => {
        const a = (i * tau) / 192
        const r =
          Math.max(1, 1300 * ease(progress) + offset) * (1 + 0.073 * cos(8 * a + progress * 7) + 0.027 * sin(16 * a))
        return `${960 + r * cos(a)} ${540 + r * sin(a)}`
      }).join("L") +
      "Z"
    const d = waves(0)
    return h.group
      .geometry(frame)
      .children(
        outgoing,
        h.group.geometry(frame).style({ clip: { d } }).children(incoming),
        pen(h, d, gold, 8).geometry(canvas),
        pen(h, waves(24), paper, 3).geometry(canvas),
        pen(h, waves(45), vermilion, 3).geometry(canvas),
      )
  },
})

const orbit = Schema.decodeSync(Path.Path)("M960 222 A540 318 0 1 1 960 858 A540 318 0 1 1 960 222 Z")
const wake = (h: Video.H, progress: number, color: string) => {
  const end = progress % 1
  const from = end - 0.27
  return [
    { from, to: end },
    { from: from + 1, to: 1 },
  ].map((range) => {
    const trail = Path.trim(orbit, range)
    return (
      Option.isSome(trail) && h.path.source(trail.value).style({ stroke: { paint: color, width: 5, cap: "round" } })
    )
  })
}
const whirl = (h: Video.H, t: number, dark: boolean) => {
  const progress = (t * 0.152 + 0.59 * ramp(t, 4.3, 7.85) + (dark ? 0.5 : 0)) % 1
  const { position, tangent } = Path.sample(orbit, progress)
  const rotation = (Math.atan2(tangent.y, tangent.x) * 180) / PI
  return h.group.geometry(frame).children(
    wake(h, progress, dark ? ink : vermilion),
    h.group
      .geometry({ at: position, anchor: "center", width: 1320, height: 780 })
      .style({ transform: { rotation, scale: 0.55 + 0.06 * sin(t * 2.3) } })
      .children(koi(h, t * 5 + (dark ? PI : 0), dark)),
  )
}
const Duet = Video.view({
  name: "Duet",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const appear = ramp(t, 0.02, 1.63)
    const rush = ramp(t, 5.7, 8)
    const r = 166 + (1 - appear) * 983 + 16 * sin(t * PI) + rush * 51
    const schools = series(650, (i) => {
      const arc = i % 2 === 0 ? 1 : -1
      const a = t * 0.54 + random(12, i) * 3.64 + arc * PI * 0.5
      const dist = 405 + 270 * (random(3, i) + random(4, i) - 1)
      const x = 960 + arc * 886 + dist * 1.04 * cos(a)
      const y = 540 + arc * 432 + dist * sin(a)
      return {
        x,
        y,
        rotation: 90 + (a * 180) / PI,
        scale: 0.3 + 0.56 * random(10, i),
        tint: i % 5 === 0 ? vermilion : ink,
        opacity: 0.76,
      }
    })
    return print(h, t, 0.93 - 0.66 * appear + 0.65 * rush).children(
      h.rect.geometry(frame).style({ fill: wash("#f9d292", paper, "#efd6a7") }),
      series(52, (i) => {
        const radius = 180 + 19 * i + 8 * sin(t * 3 - i * 0.33)
        return h.ellipse
          .geometry({ at: center, anchor: "center", width: radius * (2.08 + i * 0.029), height: radius * 2 })
          .style({
            stroke: { paint: blue, width: i % 6 === 0 ? 3 : 1.35 },
            opacity: 0.35,
            transform: { rotation: 5 * sin(0.4 * t + 0.06 * i) },
          })
      }),
      h.instances.placements(schools).children(minnow(h)),
      h.group
        .geometry(frame)
        .style({ transform: { scale: 1 + 0.22 * (1 - appear) + 2.85 * rush, rotation: -13 + 6 * sin(t) } })
        .children(whirl(h, t, false), whirl(h, t, true)),
      disk(h, 960, 540, r, vermilion),
      ring(h, 960, 540, r + 13, vermilion, 3),
      ring(h, 960, 540, r + 24, vermilion, 1.5),
      folio(h, t - 0.8, "04", "TRAZADOS  +  FILTROS", true),
    )
  },
})

const Slate = Video.view({
  name: "Slate",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const settle = ramp(t, 0, 1.46)
    const y = 540 - 306 * settle
    return print(h, t).children(
      h.rect.geometry(frame).style({ fill: ink }),
      series(35, (i) => ring(h, 960, y, 230 + 35 * i + 14 * t, blue, 1.4, (1 - 0.68 * settle) * 0.6)),
      disk(h, 960, y, 215 - 167 * settle, vermilion),
      h.label
        .geometry({ at: { x: 960, y: 493 }, anchor: "center" })
        .style({ font: display, fontSize: 342, fill: paper })
        .children(
          ...Array.from("corte", (letter, i) => {
            const away = 1 - ramp(t, 0.23 + i * 0.099, 1.03 + i * 0.099)
            return h.span
              .style({
                translate: { x: 0, y: 215 * away },
                blur: 8 * away,
                opacity: 1 - away,
                transform: { rotation: 21 * away },
              })
              .children(letter)
          }),
        ),
      h.group
        .geometry(frame)
        .style({ opacity: ramp(t, 1, 1.54) })
        .children(
          type(h, "0.2.0", 960, 698, 54, gold, 12),
          h.label
            .geometry({ at: { x: 960, y: 835 }, anchor: "center" })
            .style({ font: mono, fontSize: 38, fill: paper })
            .children(
              ...Array.from("Imagen y sonido en un archivo TypeScript.", (letter, i) =>
                h.span.style({ opacity: ramp(t, 1.38 + i * 0.02, 1.55 + i * 0.02) }).children(letter),
              ),
            ),
          type(h, "corte.film", 960, 962, 33, gold, 4),
        ),
    )
  },
})

// Eighteen bars in D minor. The pluck's short inharmonic attack gives way to a pair of
// sympathetic strings. Its quieter answers change sides on the dotted eighth.
const pitched = { args: { midi: Schema.Int } }
const phase = (midi: number) => tau * 440 * 2 ** ((midi - 69) / 12)
const string = Sound.make("Silk", pitched, ({ midi }) => {
  const w = phase(midi)
  return {
    length: "2 seconds",
    role: "music",
    render: (t, noise) => {
      const a = t * w + 0.11 * sin(31 * t) * exp(-10 * t)
      const pick = 0.22 * exp(-32 * t) * (noise() * 0.25 + sin(a * 5.07))
      const note = sin(a + 1.45 * exp(-11 * t) * sin(2.01 * a)) + 0.28 * sin(2.003 * a) + 0.18 * sin(3.006 * a)
      return (
        Math.min(1, t * 380) *
        (pick + note * 0.55 * exp(-3.3 * t) + 0.12 * sin(0.999 * a) * exp(-2 * t)) *
        (1 - ramp(t, 1.8, 2))
      )
    },
  }
})
const bow = Sound.make("Swell", pitched, ({ midi }) => {
  const w = phase(midi)
  return {
    length: "3 seconds",
    role: "music",
    render: (t) => {
      const a = w * t + 0.09 * sin(28 * t)
      return (
        ramp(t, 0, 0.52) *
        (1 - ramp(t, 1.72, 3)) *
        (sin(a) + 0.58 * sin(a * 1.004) + 0.23 * sin(a * 1.998) + 0.12 * sin(3 * a)) *
        0.31
      )
    },
  }
})
const drum = Sound.synth("Skin", {
  length: "1 second",
  role: "music",
  render: (t, noise) => {
    const a = tau * (49 * t + 2.55 * (1 - exp(-31 * t)))
    return (
      Math.min(1, t * 580) *
      (0.8 * sin(a) * exp(-6.4 * t) + 0.31 * sin(1.56 * a) * exp(-10 * t) + 0.16 * noise() * exp(-69 * t))
    )
  },
})
const bamboo = Sound.synth("Bamboo", {
  length: "0.25 seconds",
  role: "music",
  render: (t, noise) =>
    Math.min(1, t * 1200) * (0.43 * sin(2200 * t) + 0.26 * sin(3701 * t) + 0.31 * noise()) * exp(-30 * t),
})
const sand = Sound.synth("Sand", {
  length: "0.16 seconds",
  role: "music",
  render: (t, noise) => noise() * exp(-34 * t) * Math.min(1, t * 340),
})
const surf = Sound.synth("Surge", {
  length: "2 seconds",
  render: (t, noise) => {
    const swell = exp(-4.6 * Math.abs(t - 1))
    return sin((t * PI) / 2) ** 2 * (0.28 * swell * noise() + 0.36 * swell * sin(tau * (112 * t - 19 * t * t)))
  },
})
const strike = (sound: Sound.Sound, t: number, gain: number, pan = 0) =>
  Sound.play(sound, { offset: Duration.seconds(t), gain, pan })
const harmony = [
  [38, 50, 57, 65, 69],
  [34, 50, 53, 60, 69],
  [41, 48, 57, 60, 67],
  [36, 48, 55, 62, 64],
]
const score = Effect.gen(function* () {
  for (const bar of series(17, (i) => i)) {
    const at = bar * 2
    const chord = harmony[bar % 4]
    if (!chord) continue
    for (const [i, midi] of chord.entries()) {
      yield* strike(bow({ midi }), at, i === 0 ? 0.29 : 0.127, i === 0 ? 0 : i % 2 === 0 ? 0.54 : -0.54)
    }
    const full = (bar >= 5 && bar < 12) || (bar >= 14 && bar < 16)
    const pattern = full ? [0, 0.75, 1, 1.5, 1.75] : bar < 2 || bar === 12 || bar === 16 ? [0] : [0, 0.75, 1.5]
    for (const hit of pattern) yield* strike(drum, at + hit, hit === 0 ? 0.57 : hit === 1 ? 0.39 : 0.21)
    if (full || bar === 13) {
      for (const hit of [0.5, 1.5, 1.875]) yield* strike(bamboo, at + hit, hit === 1.875 ? 0.105 : 0.24, 0.27)
      for (let step = 0; step < 8; step++) yield* strike(sand, at + step * 0.25, step % 2 === 0 ? 0.044 : 0.092, -0.4)
    }
    const motif =
      bar === 16
        ? [74, 69, 62]
        : bar % 4 === 0
          ? [74, 69, 65, 69, 72, 74]
          : bar % 4 === 1
            ? [77, 74, 72, 69, 65, 62]
            : bar % 4 === 2
              ? [69, 72, 77, 81, 79, 77]
              : [76, 74, 67, 72, 69, 64]
    const rhythm = bar === 16 ? [0, 0.5, 1] : full ? [0, 0.25, 0.625, 0.75, 1.25, 1.5] : [0, 0.75, 1.5]
    for (const [i, onset] of rhythm.entries()) {
      const midi = motif[i]
      if (midi === undefined) continue
      const note = string({ midi })
      const side = i % 2 === 0 ? -0.32 : 0.32
      yield* strike(note, at + onset, i === 0 ? 0.29 : 0.21, side)
      yield* strike(note, at + onset + 0.375, 0.081, -side * 2)
      yield* strike(note, at + onset + 0.75, 0.036, side * 2)
    }
  }
  yield* strike(string({ midi: 86 }), 34, 0.14, -0.15)
  yield* strike(string({ midi: 81 }), 34.375, 0.072, 0.42)
  for (const cut of [4, 9.5, 13, 16, 20, 24, 30, 32]) {
    yield* strike(surf, cut - 1, 0.32, -0.58)
    yield* strike(surf, cut - 0.93, 0.28, 0.58)
  }
})
export default Film.make({
  video,
  defaultFont: black,
  timeline: () =>
    Effect.gen(function* () {
      yield* score
      yield* Film.shot(Dawn, { length: yield* Tempo.beats(8) })
      yield* Film.shot(Swim, { length: yield* Tempo.beats(12) })
      yield* Film.shot(Shoal, { length: yield* Tempo.beats(12) })
      yield* Film.shot(Nautilus, { length: yield* Tempo.beats(16), transition: Breaker("0.8 seconds") })
      yield* Film.shot(Duet, { length: yield* Tempo.beats(16) })
      yield* Film.shot(Slate, { length: yield* Tempo.beats(8), transition: Breaker("0.8 seconds") })
    }),
}).pipe(Film.provide([Tempo.layer({ bpm: 120 })]), Film.entry)
