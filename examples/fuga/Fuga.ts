// Un mordisco de luna
// bun run corte render examples/fuga/Fuga.ts --concurrency 4 --loudness -15 --output out/Fuga.mp4
// For the higher bitrate mix, render the same film to WAV at -15 LUFS and mux it as 320 kb/s AAC.
import { Animation, Assets, Camera, Deform, Film, Pixels, Scene, Sound, Tempo, Video } from "corte-video"
import { Duration, Effect, Schema } from "effect"

const { sin, cos, PI, exp, abs } = Math
const tau = PI * 2
const { random } = Animation
const frame = { width: 1920, height: 1080 }
const origin = { x: 0, y: 0 }
const canvas = { ...frame, at: origin }
const ink = "#201731",
  black = "#130f26",
  pink = "#fc7476",
  gold = "#ffcd51",
  ivory = "#fff8ce",
  coral = "#fa354c"
const font = Assets.font("Limelight", new URL("../cuadro/assets/fonts/Limelight-Regular.ttf", import.meta.url))
const repeat = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i))
const smooth = (t: number, a: number, b: number) => {
  const v = Math.max(0, Math.min(1, (t - a) / (b - a)))
  return v * v * (3 - 2 * v)
}
const arc = (t: number, a: number, b: number) => sin(PI * smooth(t, a, b))
const blinkAt = (t: number, b: number) => Math.max(0, 1 - abs(t - b) * 9)
const move = (h: Video.H, x: number, y: number, rotation = 0, scaleX = 1, scaleY = scaleX) =>
  h.group.geometry(frame).style({ translate: { x, y }, transform: { origin, rotation, scaleX, scaleY } })
const shape = (h: Video.H, d: string, fill: string, opacity = 1) =>
  h.path.geometry(canvas).source(d).style({ fill, opacity })
const line = (h: Video.H, d: string, paint: string, width: number, opacity = 1) =>
  h.path
    .geometry(canvas)
    .source(d)
    .style({ stroke: { paint, width, cap: "round", join: "round" }, opacity })
const oval = (h: Video.H, x: number, y: number, rx: number, ry: number, fill: string, opacity = 1) =>
  h.ellipse.geometry({ at: { x, y }, anchor: "center", width: 2 * rx, height: 2 * ry }).style({ fill, opacity })
const dot = (h: Video.H, x: number, y: number, r: number, fill: string, opacity = 1) =>
  oval(h, x, y, r, r, fill, opacity)
const grain = Pixels.filter("Fuga/Velvet", {
  params: Schema.Struct({ tick: Schema.Finite }),
  reach: () => 2,
  sksl: `
uniform shader layer;
uniform float2 layerSize;
uniform float tick;
float hash(float2 a) {
  float3 p = fract(a.xyx*float3(.1031,.1030,.0973));
  p += dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
half4 main(float2 p) {
  float g=hash(floor(p))-.5;
  float2 q=(p/layerSize)-.5;
  float jitter=hash(floor(p*.35)+mod(tick,3.0))-.5;
  float3 c=float3(layer.eval(clamp(p+float2(jitter,g)*1.3,float2(.5),layerSize-.5)).rgb);
  c*=1.04-.46*dot(q,q);
  c+=.073*g+.038*jitter+.038*(hash(floor(p*.17))-.5);
  return half4(half3(c),1.);
}`,
})
const sparkle = "M15 0 Q17 13 30 15 Q17 17 15 30 Q13 17 0 15 Q13 13 15 0Z"
const stars = (h: Video.H, t: number) => {
  const flight = t - 17.2
  return h.instances
    .placements(
      repeat(287, (i) => {
        const launch = smooth(flight, random(2, i) * 0.41, 1.08 + 1.21 * random(1, i))
        const x = 12 + 1896 * random(3, i)
        const y = 12 + (x < 820 ? 245 : 616) * random(4, i)
        const flicker = 0.75 + 0.25 * cos(5 * t + i)
        return {
          x: 736 + (x - 736) * launch + 335 * sin(PI * launch),
          y: 724 + (y - 724) * launch - 265 * sin(PI * launch),
          rotation: 450 * launch + 9 * sin(t + i),
          scale: (0.13 + random(7, i) ** 4 * 1.27) * flicker + 1.3 * sin(PI * launch),
          tint: i % 3 === 0 ? gold : ivory,
          opacity:
            smooth(flight, random(2, i) * 0.41, 0.32 + random(2, i) * 0.41) *
            (1 - smooth(t, 18.6, 19.4) * (1 - smooth(Math.hypot(x - 1383, y - 301), 194, 217))) *
            (1 -
              0.96 *
                smooth(t, 20, 20.55) *
                (1 - smooth(abs(x - 965), 196, 249)) *
                (1 - smooth(abs(y - 269), 106, 155))),
        }
      }),
    )
    .children(h.path.geometry({ width: 30, height: 30 }).source(sparkle).style({ fill: "#ffffff" }))
}

const sky = Scene.Paint.Linear({
  from: { x: 0, y: 0 },
  to: { x: 0, y: "100%" },
  stops: [
    { offset: 0, color: "#191754" },
    { offset: 0.37, color: "#6349ab" },
    { offset: 0.64, color: "#ed798c" },
    { offset: 0.8, color: "#ffb16a" },
    { offset: 1, color: "#f59075" },
  ],
})
const cloud = (h: Video.H, x: number, y: number, s: number) =>
  move(h, x, y, 0, s).children(
    shape(
      h,
      "M0 0 Q4 -19 73 -17 C121 -67 143 -39 176 -46 C222 -132 330 -84 332 -43 Q404 -74 424 -31 Q534 -33 548 -18 Q356 -14 324 -10 Q164 1 0 0Z",
      "#ffc6a6",
      0.21,
    ),
    line(h, "M143 12 L278 4 M358 -1 L461 -5 M63 -31 L96 -32", pink, 4, 0.48),
  )
const houses = (h: Video.H, t: number, far: boolean) => {
  const start = far ? 616 : 773
  const buildings = repeat(16, (i) => {
    const x = i * 133 - 52,
      y = start + random(21, i, far ? 0 : 1) * 206
    const peak = 56 + random(22, i) * 80
    const fill = far ? (i % 2 === 0 ? "#92528b" : "#995782") : i % 2 === 0 ? "#482e63" : "#553364"
    const dark = far ? "#6b4179" : "#34234c"
    const lit = smooth(t, 17.5 + random(32, i), 18.85 + random(32, i))
    const panes = (column: number) =>
      repeat(7, (j) => {
        const a = x + 21 + column * 38 + j * 2
        const b = y + 24 + 43 * j
        if (random(i, column, j) < 0.27) return ""
        return `M${a} ${b} h15 l1 24 h-15 Z`
      }).join(" ")
    const windows = repeat(3, panes).join(" ")
    return h.group
      .geometry(frame)
      .children(
        shape(h, `M${x} ${y} l61 ${-peak} l81 ${peak} l12 510 h-140Z`, fill),
        shape(h, `M${x - 9} ${y} l70 ${-peak} l89 ${peak} Z M${x + 98} ${y - 19} l-3 -68 h23 l5 86Z`, dark),
        line(h, `M${x - 7} ${y} l68 ${-peak}`, far ? "#efa080" : "#cd6793", 5),
        shape(h, windows, i % 3 === 1 ? gold : dark, 0.8),
        shape(h, windows, ivory, lit * 0.78),
        i % 4 === 0 && line(h, `M${x + 61} ${y - peak} l-4 -89 m-32 16 l64 -6 m-56 26 l52 -7`, dark, 5),
      )
  })
  return h.group.geometry(frame).children(buildings)
}
const clock = (h: Video.H, t: number) =>
  move(h, 1700, 665, -4).children(
    shape(h, "M-85 440 L-73 -76 H73 L85 440Z", "#493268"),
    shape(h, "M-86 -73 Q-34 -119 0 -268 Q23 -150 86 -73Z M-103 -65 H104 V-49 H-103Z", "#2e224b"),
    line(h, "M0 -248 V-299 M-69 -73 Q-34 -103 -10 -183", "#dd82ae", 6),
    dot(h, 0, -292, 12, gold),
    dot(h, 0, 12, 56, "#291a4c"),
    dot(h, 0, 12, 47, "#ffcb80"),
    line(h, "M0 12L-21 -4M0 12V-25", ink, 6),
    move(h, 0, 12, t * 6).children(line(h, "M0 -35V10", coral, 3)),
    dot(h, 0, 12, 5, ink),
    shape(h, "M-36 96h16v60h-16ZM16 96h16v60h-16Z", "#ffc180"),
  )
const chimney = (h: Video.H) =>
  h.group
    .geometry(frame)
    .children(
      shape(h, "M-40 897 L870 913 L1157 1081 H-40Z", "#361e44"),
      line(h, repeat(12, (i) => `M${-90 + i * 80} 914 l148 179`).join(" "), "#6f3656", 15),
      shape(h, "M293 933 L909 927 L899 1092 L305 1092Z", "#823f59"),
      shape(h, "M300 938 L425 943 L430 1090 H303Z", "#4b2a4c"),
      line(
        h,
        "M313 1020 L886 1011 M553 963 L555 1016 M784 956 L789 1012 M661 1016 L660 1080 M430 981 L431 1079",
        "#472448",
        10,
      ),
      shape(h, "M242 875 L947 872 L934 951 L253 968Z", "#53274c"),
      shape(h, "M265 880 L938 876 L931 932 L265 949Z", "#c55960"),
      shape(h, "M265 880 L382 878 L386 946 L265 949Z", "#873b58"),
      shape(h, "M242 875 L279 850 L890 848 L947 872 L947 884 L243 893Z", "#ff9b77"),
      line(h, "M248 877 L941 874", gold, 6),
      line(h, "M422 926 l84 -3 M845 893 l42 0 M584 911 l28 -1", "#ed766d", 6),
      oval(h, 600, 871, 270, 16, "#542848", 0.77),
    )

const skyView = (h: Video.H, t: number) =>
  h.group
    .geometry(frame)
    .children(
      h.rect.geometry(frame).style({ fill: sky }),
      h.instances
        .placements(
          repeat(156, (i) => ({
            x: random(50, i) * 1920,
            y: random(51, i) * 625,
            scale: 0.4 + random(52, i),
            opacity: 0.15 + 0.36 * (0.5 + 0.5 * cos(t * 2 + i)),
          })),
        )
        .children(h.ellipse.geometry({ width: 3, height: 3 }).style({ fill: ivory })),
      cloud(h, -156 + t * 11, 355, 0.91),
      cloud(h, 776 - t * 9, 193, 0.58),
      cloud(h, 1046 + t * 9, 512, 1.25),
      cloud(h, 1540 + t * 5, 143, 0.4),
      cloud(h, -100 + t * 12, 565, 0.87),
      houses(h, t, true),
      clock(h, t),
      houses(h, t, false),
      line(h, "M-66 672 Q333 893 712 682 M942 730 Q1430 986 1950 645", "#312242", 7),
      chimney(h),
    )
// The scarf trails behind each recoil. The fixed end is at the right edge of the sheet.
const wind = Deform.field("Fuga/Wind", {
  params: Schema.Struct({ time: Schema.Finite, gust: Schema.Finite }),
  map: ([x, y, z], { time, gust }) => [x, y + (0.5 - x) * (0.17 + 0.22 * gust) * sin(6 * x + time * 7), z],
})
const pose = (t: number) => {
  const cast = arc(t, 3.67, 4.58)
  const back = arc(t, 2.8, 3.93)
  const pull = arc(t, 5, 6.46) + arc(t, 6.53, 8.22)
  const hop = arc(t, 7.59, 8.28)
  const land = arc(t, 8.18, 8.59)
  const lunge = arc(t, 10.44, 11.18)
  const gulp = arc(t, 11.06, 11.64) + 0.55 * arc(t, 11.72, 12.19)
  const toss = arc(t, 12.6, 13.46)
  const hiccup = arc(t, 14.1, 14.72) + arc(t, 15.1, 15.82)
  const inhale = arc(t, 15.92, 17.3)
  const sneeze = arc(t, 17.03, 17.82)
  const groggy = arc(t, 17.61, 18.55)
  const ache = hiccup + inhale
  const hx =
    603 + 9 * sin(t * 3) - 64 * back + 80 * cast - 78 * pull + 199 * lunge + 72 * toss - 57 * ache + 109 * sneeze
  const hy =
    532 +
    9 * cos(t * 4) +
    31 * back +
    29 * cast -
    32 * pull -
    102 * hop +
    90 * land +
    28 * lunge +
    28 * gulp -
    44 * toss -
    72 * ache +
    112 * sneeze +
    42 * groggy
  const tilt = -6 + 3 * sin(t * 3) - 18 * back + 15 * cast - 9 * pull + 18 * lunge + 11 * gulp - 13 * ache + 25 * sneeze
  const stretch = 1 + 0.1 * hop - 0.17 * land + 0.13 * ache - 0.21 * sneeze - 0.13 * gulp
  const hunger = arc(t, 1.52, 2.85)
  const blink = Math.max(
    ...[1.35, 2.9, 4.06, 5.7, 7.1, 8.33, 9.57, 11.36, 13.01, 14.32, 15.41, 17.26, 19.17, 21.9].map((b) =>
      blinkAt(t, b),
    ),
  )
  const shut = Math.max(
    blink,
    smooth(t, 10.57, 10.83) * (1 - smooth(t, 11.49, 11.94)),
    smooth(t, 16.33, 16.88) * (1 - smooth(t, 17.7, 18.4)),
    smooth(t, 22.19, 22.7),
  )
  const gaze = -22 + smooth(t, 7.1, 8.5) * 39 - smooth(t, 12.6, 13.4) * 39
  const open = 0.29 * hunger + arc(t, 9.77, 10.86) + ache * 0.49 + sneeze
  const glow = smooth(t, 10.83, 11.21) * (1 - smooth(t, 17.15, 17.55))
  const pawX =
    800 - 61 * back + 102 * cast - 88 * pull + 64 * smooth(t, 7.5, 8.3) + 62 * toss - 110 * smooth(t, 13.04, 13.84)
  const pawY =
    680 + 28 * back - 100 * cast + 42 * pull + 18 * land - 83 * toss + 105 * smooth(t, 13.1, 13.84) + 16 * ache
  return { t, hx, hy, tilt, stretch, shut, gaze, open, glow, pawX, pawY, back, cast, pull, sneeze, hop, toss, hunger }
}
type Pose = ReturnType<typeof pose>
const face = (h: Video.H, p: Pose) => {
  const { t, hx, hy, tilt, stretch, shut, gaze, open, glow, hunger } = p
  const eyes = (x: number, y: number, side: number) => {
    const o = 1 - shut
    const r = 20 + 9 * hunger + 5 * arc(t, 8.46, 9.65) + 8 * smooth(t, 18, 19)
    const dx = 22 - 14 * smooth(t, 19, 19.25) + 12 * smooth(t, 19.8, 20.2)
    return move(h, x, y, -4 * side).children(
      o > 0.16 &&
        move(h, 0, 0, 0, 1, o).children(
          oval(h, 0, 0, 51, 64, gold),
          oval(h, 0, -4, 49, 58, ivory),
          oval(h, dx, gaze, r, 34, black),
          dot(h, dx - 7, gaze - 11, 8, "#fff"),
          dot(h, dx + 6, gaze + 4, 3, ivory),
        ),
      o <= 0.16 && line(h, "M-43 8 Q-4 -35 43 8", ivory, 11),
      line(h, `M-31 ${-84 - 9 * open} Q-11 ${-99 - 12 * open} 18 ${-82 - 17 * open}`, "#776093", 7),
    )
  }
  return move(h, hx, hy, tilt, 1 / stretch, stretch).children(
    shape(
      h,
      "M-181 -61 Q-211 -135 -201 -229 Q-191 -249 -78 -153 C-32 -166 26 -167 81 -152 Q174 -245 193 -222 L188 -167 L176 -157 L187 -151 L167 -67 Q205 6 179 66 L205 78 L168 85 L187 101 C120 163 -91 166 -175 108 L-203 106 L-184 90 L-219 80 L-192 70 Q-226 -1 -181 -61Z",
      black,
    ),
    shape(h, "M-177 -196 Q-159 -188 -113 -142 L-166 -98Z M111 -139 Q153 -187 170 -192 L154 -108Z", "#bc466d"),
    shape(h, "M-180 -205 L-155 -117 L-169 -107Z M112 -137 L164 -184 L127 -132Z", pink),
    shape(h, "M-69 -141 Q4 -165 57 -138 Q22 -147 -1 -107 Q-12 -128 -69 -141Z", "#3a294f"),
    line(h, "M89 -157 Q163 -229 187 -224 L184 -179 M168 -81 Q201 -19 187 26", "#f49983", 5),
    line(
      h,
      "M-151 28 Q-230 -8 -291 1 M-148 47 Q-246 43 -279 69 M-141 66 Q-190 80 -235 119 M142 19 Q222 -22 273 -19 M145 36 Q239 26 285 49 M145 55 Q215 72 250 102",
      ink,
      6,
    ),
    eyes(-48, -17, -1),
    eyes(91, -24, 1),
    oval(h, -96, 57, 34, 14, "#cf4066", 0.65),
    oval(h, 142, 48, 25, 13, "#cf4066", 0.65),
    glow > 0 &&
      [
        [-66, 51],
        [118, 48],
      ].map(([x = 0, y = 0]) => dot(h, x, y, 32, gold, glow * 0.88).style({ blur: 13 })),
    move(h, 35, 47).children(
      shape(h, "M-18 -8Q0 -18 19 -9Q21 -2 1 9Q-16 3 -18 -8Z", pink),
      open > 0.12 &&
        move(h, 0, 26, 0, 1 + open * 0.46, open).children(
          shape(h, "M-49 -2Q-7 10 46 -6 Q62 79 -8 77 Q-50 74 -49 -2Z", "#85244f"),
          shape(h, "M-36 56 Q-8 23 31 62 Q1 92 -36 56Z", pink),
          shape(h, "M-40 0 L-30 22 L-18 1Z M22 0 L30 20 L39 -3Z", ivory),
        ),
      line(h, "M-48 12 Q-30 42 0 11 Q21 37 45 9", ivory, 6),
    ),
    repeat(3, (i) => dot(h, -57 + i * 15, 49 + 8 * (i % 2), 3.2, "#bc98b8")),
  )
}
const body = (h: Video.H, p: Pose) => {
  const { t, hx, hy, hop, glow, sneeze, cast } = p
  const tip = 109 + 29 * cos(t * 3.3)
  const tail = `M548 809 C287 896 170 757 214 596 C278 410 ${tip - 67} 357 ${tip} ${528 + sin(t * 4) * 59}`
  return h.group.geometry(frame).children(
    line(h, tail, black, 64),
    line(h, `M210 626 Q219 570 227 545`, "#372547", 62),
    line(h, `M${tip} ${528 + sin(t * 4) * 59} q-5 -22 0 -40`, ivory, 62),
    oval(h, 597, 760 - 44 * hop, 144, 127, black),
    line(h, `M610 ${769 - 45 * hop}Q615 ${hy + 213} ${hx} ${hy + 102}`, black, 195),
    oval(h, 623, 772 - 46 * hop, 78, 80, "#372547"),
    glow > 0 && dot(h, 624, 771, 84, gold, 0.73 * glow).style({ blur: 18 }),
    [504, 681].map((x) =>
      move(h, x, 852 - 44 * hop).children(
        oval(h, 0, 0, 72, 31, black),
        oval(h, 24, 6, 52, 23, ivory),
        line(h, "M35 13 l4 13 M10 14 l4 14", "#bb8582", 4),
      ),
    ),
    move(h, hx - 392, hy + 45, -3).children(
      h.group
        .geometry({ width: 330, height: 150 })
        .deform(wind.with({ time: t, gust: cast + sneeze }), { columns: 27, rows: 4 })
        .children(
          shape(h, "M317 50 Q188 85 19 33 L69 78 L10 121 Q156 171 320 106Z", coral),
          shape(h, "M148 60L171 64L164 140L140 139Z M111 54L127 57L119 137L100 134Z", gold),
        ),
    ),
    oval(h, hx, hy + 126, 132, 53, coral),
    line(h, `M${hx - 87} ${hy + 157} q67 28 156 2`, "#b22058", 16),
    dot(h, hx + 40, hy + 170, 21, gold),
    dot(h, hx + 45, hy + 168, 6, ink),
    face(h, p),
  )
}

const lunar = (p: Pose) => {
  const { t, pull } = p
  const reel = 0.26 * smooth(t, 5.33, 6.38) + 0.74 * smooth(t, 6.88, 8.34)
  const toss = smooth(t, 12.87, 14.21)
  const bite = smooth(t, 10.58, 10.8)
  const home = 1 - reel + toss
  const radius = 132 + 63 * home
  const x = 958 + 425 * home - 50 * pull + 40 * arc(t, 4.62, 5.01) - 40 * arc(t, 10.31, 11.32)
  const y = 589 - 288 * home - 152 * arc(t, 6.7, 8.3) - 189 * sin(PI * toss) + 13 * cos(3 * t) + 29 * arc(t, 8.17, 8.64)
  return { x, y, radius, bite }
}
const moon = (h: Video.H, p: Pose) => {
  const { x, y, radius, bite } = lunar(p)
  const cut = p.t >= 10.8
  const spin = smooth(p.t, 12.87, 14.21) * 329
  const facePath = cut
    ? "M-41 -94 A103 103 0 1 1 -41 94 C46 80 46 -80 -41 -94Z"
    : "M-100 0A100 100 0 1 0 100 0 A100 100 0 1 0 -100 0Z"
  return move(h, x, y, spin, radius / 100).children(
    dot(h, 0, 0, 142, gold, 0.09),
    dot(h, 0, 0, 120, gold, 0.11),
    shape(h, facePath, gold).style({ blur: 28, opacity: 0.55 }),
    move(h, 0, 4).children(shape(h, facePath, gold)),
    shape(h, facePath, ivory),
    !cut &&
      h.group
        .geometry(frame)
        .children(
          dot(h, -48, -29, 15, "#fce99a"),
          dot(h, -21, -49, 6, "#f9df8d"),
          dot(h, -50, 40, 8, "#ffdf84"),
          dot(h, -32, 63, 11, "#fce99a"),
        ),
    dot(h, 57, 13, 14, "#fae597"),
    dot(h, 41, 37, 7, "#ffdf84"),
    dot(h, 65, -10, 5, "#fce99a"),
    bite > 0 &&
      p.t < 11.68 &&
      repeat(19, (i) => {
        const d = smooth(p.t, 10.8, 11.6),
          a = (i / 19) * tau
        return dot(h, -67 + 140 * cos(a) * d, 104 * sin(a) * d + 120 * d * d, 1 + random(95, i) * 6, ivory, 1 - d)
      }),
  )
}
const tackle = (h: Video.H, p: Pose) => {
  const { t, pawX, pawY, cast, back, pull } = p
  const sun = lunar(p)
  const flight = smooth(t, 4.01, 4.73)
  const drop = smooth(t, 8.13, 8.77)
  const tipX = pawX + 242 - 256 * back + 102 * cast - 103 * pull + 209 * drop
  const tipY = pawY - 479 - 40 * back + 176 * cast + 164 * pull + 718 * drop
  const endX = tipX + (sun.x - tipX) * flight + 66 * cos(4 * t) * (1 - flight)
  const endY = tipY + (sun.y - sun.radius - tipY) * flight + 334 * (1 - flight) - 145 * sin(PI * flight)
  const tension = 44 + 121 * (1 - flight) - 40 * pull
  return h.group
    .geometry(frame)
    .style({ opacity: 1 - drop })
    .children(
      line(
        h,
        `M${pawX - 38} ${pawY + 115} Q${pawX + 84 - 198 * back} ${pawY - 468 + 643 * drop} ${tipX} ${tipY}`,
        ink,
        14,
      ),
      line(
        h,
        `M${pawX - 38} ${pawY + 112} Q${pawX + 84 - 198 * back} ${pawY - 468 + 643 * drop} ${tipX} ${tipY}`,
        "#f2905a",
        6,
      ),
      dot(h, tipX, tipY, 9, gold),
      line(
        h,
        `M${tipX} ${tipY} Q${(tipX + endX) * 0.5 + 22} ${(tipY + endY) * 0.5 + tension} ${endX} ${endY}`,
        ivory,
        3.9,
      ),
      dot(h, endX, endY, 19, coral),
      oval(h, endX, endY + 6, 18, 9, ivory),
      line(h, `M${endX} ${endY + 16}v20q0 25 -18 9`, ivory, 5),
      dot(h, pawX + 12, pawY + 66, 34, ink),
      dot(h, pawX + 12, pawY + 66, 26, pink),
      dot(h, pawX + 12, pawY + 66, 14, ink),
    )
}
const arm = (h: Video.H, p: Pose) => {
  const { t, pawX, pawY } = p
  const reach = smooth(t, 8, 8.59) * (1 - smooth(t, 12.97, 13.4))
  const x = pawX + (21 + 78 * smooth(t, 10.58, 10.97)) * reach,
    y = pawY - 5 * reach
  return h.group
    .geometry(frame)
    .children(
      line(h, `M${p.hx - 49} ${p.hy + 188} Q${x - 141} ${y + 152} ${x} ${y}`, black, 76),
      line(h, `M${p.hx - 49} ${p.hy + 188} Q${x - 141} ${y + 152} ${x} ${y}`, "#322240", 60),
      move(h, x, y, -34).children(
        oval(h, 0, 0, 57, 49, black),
        oval(h, 7, 0, 50, 43, ivory),
        line(h, "M51 -10 l-14 2 M51 11 l-15 0", "#bf897d", 4),
      ),
    )
}
const burst = (h: Video.H, t: number, at: number, x: number, y: number) => {
  const dt = smooth(t, at, at + 0.49)
  return (
    t >= at &&
    t < at + 0.49 &&
    move(h, x, y).children(
      repeat(13, (i) => {
        const a = (tau * i) / 13
        const r = 45 + 126 * dt,
          dr = 98 * (1 - dt)
        return line(h, `M${r * cos(a)} ${r * sin(a)} l${dr * cos(a)} ${dr * sin(a)}`, ivory, 9, 1 - dt)
      }),
    )
  )
}
const lens = (t: number) => {
  const wide = smooth(t, 0.63, 2.45)
  const catchMoon = smooth(t, 7.56, 8.66) - smooth(t, 12.64, 13.65)
  const sneeze = smooth(t, 14.36, 16.87) - smooth(t, 17.05, 17.55)
  const scale = 1 + 1.32 * (1 - wide) + 0.84 * catchMoon + 1.49 * sneeze
  const x = 960 + 430 * (1 - wide) - 181 * catchMoon - 302 * sneeze
  const y = 540 - 231 * (1 - wide) + 3 * catchMoon - 29 * sneeze
  return Camera.fixed({ left: x - 960 / scale, top: y - 540 / scale, right: x + 960 / scale, bottom: y + 540 / scale })
}
const Night = Video.view({
  name: "Rooftop",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const p = pose(t)
    return h.layer
      .geometry(frame)
      .style({ filters: [grain.with({ tick: Math.floor(12 * t) })] })
      .children(
        h.camera
          .geometry(frame)
          .frame(lens(t))
          .children(
            skyView(h, t),
            body(h, p),
            moon(h, p),
            t < 8.8 && tackle(h, p),
            arm(h, p),
            t > 17.2 && stars(h, t),
            burst(h, t, 4.73, 1383, 105),
            burst(h, t, 10.8, 814, 589),
            burst(h, t, 17.32, 736, 724),
            h.group
              .geometry(frame)
              .style({ opacity: smooth(t, 20.15, 21.22) })
              .children(
                h.label
                  .geometry({ at: { x: 965, y: 226 }, anchor: "center" })
                  .style({ font, fontSize: 143, fill: ivory })
                  .children("corte"),
                h.label
                  .geometry({ at: { x: 965, y: 343 }, anchor: "center" })
                  .style({ font, fontSize: 47, fill: gold, letterSpacing: 6 })
                  .children("0.2.0"),
              ),
          ),
      )
  },
})
// A small pit band. The bass walks, the brushes swing, and the reed waits
// while the cat holds its breath. The same mallet answers the bite and the stars.
const frequency = (note: number) => 440 * 2 ** ((note - 69) / 12)
const pitched = { args: { note: Schema.Int } }
const bass = Sound.make("Fuga/Bass", pitched, ({ note }) => {
  const w = tau * frequency(note)
  return {
    length: "0.76 seconds",
    role: "music",
    render: (t, noise) => {
      const p = w * t + 0.31 * (1 - exp(-t * 56))
      return (
        Math.min(1, 220 * t) *
        (1 - smooth(t, 0.55, 0.75)) *
        (0.65 * sin(p) + 0.27 * sin(2 * p) + 0.09 * sin(3 * p) + noise() * 0.1 * exp(-70 * t)) *
        exp(-4.9 * t)
      )
    },
  }
})
const keys = Sound.make("Fuga/Keys", pitched, ({ note }) => {
  const w = tau * frequency(note)
  return {
    length: "1.5 seconds",
    role: "music",
    render: (t) =>
      Math.min(1, t * 140) *
      (0.59 * sin(w * t) + 0.18 * sin(w * t * 2.003) + 0.21 * sin(w * t * 4.01) * exp(-8 * t)) *
      exp(-4.7 * t) *
      (1 - smooth(t, 1.3, 1.5)),
  }
})
const pipe = Sound.make("Fuga/Reed", pitched, ({ note }) => {
  const w = tau * frequency(note)
  return {
    length: "0.53 seconds",
    role: "music",
    render: (t, noise) => {
      const a = w * t + 0.115 * sin(t * 32) + 0.35 * exp(-48 * t)
      return smooth(t, 0, 0.032) * (1 - smooth(t, 0.17, 0.53)) * (0.52 * sin(a) + 0.12 * sin(3 * a) + 0.032 * noise())
    },
  }
})
const brush = Sound.synth("Fuga/Brush", {
  length: "0.17 seconds",
  role: "music",
  render: (t, n) => n() * Math.min(1, t * 220) * exp(-32 * t),
})
const click = Sound.synth("Fuga/Spool", {
  length: "0.09 seconds",
  render: (t, n) => (0.49 * sin(6400 * t) + 0.37 * sin(2700 * t) + n() * 0.26) * exp(-79 * t),
})
const snap = Sound.synth("Fuga/Crunch", {
  length: "0.39 seconds",
  render: (t, n) => {
    const cracks = exp(-t * 34) + 0.74 * exp(-abs(t - 0.07) * 80) + 0.51 * exp(-abs(t - 0.16) * 65)
    return (n() * 0.54 + 0.36 * sin(890 * t) + 0.1 * sin(1445 * t)) * cracks
  },
})
const zip = Sound.synth("Fuga/Line", {
  length: "0.68 seconds",
  render: (t, n) => sin((t * PI) / 0.68) ** 2 * (0.46 * sin(tau * (610 * t - 485 * t * t)) + 0.2 * n()),
})
const boing = Sound.synth("Fuga/Boing", {
  length: "0.62 seconds",
  render: (t) => {
    const a = tau * 218 * t - 8 * sin(45 * t) * exp(-4 * t)
    return Math.min(1, t * 270) * (0.69 * sin(a) + 0.22 * sin(2 * a)) * exp(-7 * t)
  },
})
const sniff = Sound.synth("Fuga/Inhale", {
  length: "0.75 seconds",
  render: (t, n) => {
    const a = tau * (208 * t + 176 * t * t)
    return sin((PI * t) / 0.75) ** 2 * (0.21 * sin(a) + 0.17 * sin(a * 1.015) + 0.16 * sin(a * 2) + 0.28 * n())
  },
})
const sneeze = Sound.synth("Fuga/Achoo", {
  length: "0.97 seconds",
  render: (t, n) => {
    const envelope = smooth(t, 0, 0.025) * exp(-t * 4.2)
    const a = tau * (380 * t + 190 * t * exp(-10 * t) - 151 * t * t)
    return envelope * (0.5 * n() + 0.34 * sin(a) + 0.16 * sin(2.04 * a) + 0.12 * sin(5.7 * a))
  },
})
const play = (sound: Sound.Sound, at: number, gain: number, pan = 0) =>
  Sound.play(sound, { offset: Duration.seconds(at), gain, pan })
const score = Effect.gen(function* () {
  const changes = [
    [38, 45, 54, 59, 64],
    [35, 42, 54, 57, 62],
    [40, 47, 55, 59, 62],
    [33, 40, 55, 59, 61],
    [38, 45, 54, 59, 64],
    [42, 49, 57, 61, 64],
    [35, 42, 54, 57, 62],
    [40, 47, 55, 59, 62],
    [33, 40, 55, 59, 61],
    [38, 45, 54, 59, 64],
    [43, 50, 59, 62, 66],
    [38, 45, 54, 59, 64],
  ]
  for (const [bar, chord] of changes.entries()) {
    const at = 2 * bar
    const [root = 38, fifth = 45, ...notes] = chord
    if (bar === 8) continue
    yield* play(bass({ note: root }), at, bar === 0 ? 0.35 : 0.43, -0.1)
    if (bar !== 5 && bar !== 7) yield* play(bass({ note: fifth }), at + 1, 0.35, -0.12)
    for (const [i, note] of notes.entries()) {
      yield* play(keys({ note }), at + 0.48 + i * 0.011, 0.112, -0.31)
      if (bar !== 5 && bar !== 7) {
        yield* play(keys({ note: note + (bar === 11 ? 12 : 0) }), at + (bar === 11 ? 1 : 1.49) + i * 0.013, 0.105, 0.19)
      }
    }
    if (bar !== 7 && bar !== 5) {
      for (const hit of [0, 0.333, 0.5, 1, 1.333, 1.5]) yield* play(brush, at + hit, 0.05, 0.32)
    }
  }
  for (const [onset, note] of [
    [0, 74],
    [0.75, 81],
    [1.33, 78],
    [1.5, 76],
    [2, 74],
    [2.5, 71],
    [2.83, 69],
    [3.5, 66],
    [4.75, 81],
    [5, 85],
    [5.5, 83],
    [6, 79],
    [6.84, 76],
    [7.5, 73],
    [7.84, 71],
    [8.5, 74],
    [9, 78],
    [9.5, 81],
    [9.8, 85],
    [10, 86],
    [11.5, 66],
    [11.83, 69],
    [12, 71],
    [12.5, 74],
    [13, 76],
    [13.33, 78],
    [13.67, 83],
    [14, 86],
    [18.5, 74],
    [19.33, 81],
    [19.5, 78],
    [20, 79],
    [20.5, 83],
    [21, 86],
    [21.5, 88],
    [21.83, 86],
    [22, 81],
    [22.5, 78],
    [23, 74],
  ]) {
    if (onset === undefined || note === undefined) continue
    yield* play(pipe({ note }), onset, 0.18, 0.18)
    yield* play(keys({ note: note + 12 }), onset + 0.02, 0.093, -0.22)
  }
  yield* play(zip, 3.86, 0.32, -0.25)
  yield* play(boing, 4.72, 0.41, 0.51)
  for (const base of [5.15, 6.76]) {
    for (let i = 0; i < 13; i++) {
      yield* play(click, base + i * 0.066 + 0.001 * i * i, 0.23 + i * 0.009, 0.26 - i * 0.039)
    }
  }
  yield* play(boing, 8.25, 0.46, 0.17)
  yield* play(snap, 10.8, 0.72)
  yield* play(snap, 11.38, 0.33)
  yield* play(snap, 11.86, 0.21)
  yield* play(zip, 12.82, 0.29, 0.21)
  yield* play(boing, 14.1, 0.19, 0.51)
  yield* play(sniff, 14.02, 0.36)
  yield* play(sniff, 15.07, 0.48, -0.2)
  yield* play(sniff, 16.12, 0.59, -0.29)
  yield* play(sneeze, 17.21, 0.55)
  yield* play(boing, 17.29, 0.246)
  for (let i = 0; i < 52; i++) {
    const tones = [74, 78, 81, 83, 86, 90, 93, 95]
    const note = tones[Math.floor(random(42, i) * tones.length)]
    if (note !== undefined) {
      yield* play(keys({ note }), 17.32 + i * 0.047, 0.116 * (1 - (0.65 * i) / 52), random(44, i) * 1.8 - 0.9)
    }
  }
  yield* play(keys({ note: 98 }), 21.21, 0.16, 0.3)
  yield* play(keys({ note: 86 }), 23, 0.21)
})
export default Film.make({
  video: { ...frame, fps: 30 },
  defaultFont: font,
  timeline: () =>
    Effect.gen(function* () {
      yield* score
      yield* Film.shot(Night, { length: yield* Tempo.beats(48) })
    }),
}).pipe(Film.provide([Tempo.layer({ bpm: 120 })]), Film.entry)
