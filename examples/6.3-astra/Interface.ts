import { Pixels, type Video } from "corte-video"
import { Schema } from "effect"
import {
  dim,
  heavy,
  ink,
  line,
  many,
  medium,
  easeOutCubic,
  linearStep,
  paper,
  pen,
  seededRandom,
  smoothStep,
  size,
  track,
  typeOn,
  violet,
} from "./art.ts"
import { keys } from "./Hands.ts"
import { assembly, bench } from "./Bench.ts"
import { cosmos } from "./Cosmos.ts"
import { race } from "./Race.ts"

const request = "Optimize the rain shader for 120 fps. Test every track overnight."

function selector(h: Video.H, t: number, opening = false) {
  const { group, panel, text, box, dot, path, cursor, mic, send } = pen(h)
  const open = opening ? 1 : easeOutCubic(t, 59.59, 59.97),
    switching = opening ? 0 : smoothStep(t, 60.11, 60.51)
  const close = opening ? smoothStep(t, 0.21, 0.5) : smoothStep(t, 61.04, 61.46)
  const k = opening ? 0 : 1 - open + close
  const w = 368 + 238 * switching
  const mode = switching > 0.48 ? "Persistent" : "Extra High"
  return group()
    .style({
      transform: { scale: opening ? 1.1 + 0.84 * close : 1 + 0.06 * (1 - k) },
      translate: { x: opening ? -28 : -200 * k, y: opening ? 0 : 25 - 82 * k },
      opacity: 1 - close,
    })
    .children(
      panel(-81, opening ? 289 : 312, 1385, opening ? 278 : 254, 59, paper),
      text(opening ? "GPT-6.2 Astra" : "GPT-6.3 Astra", 535, 489, 33, ink, medium),
      text(mode, 771, 489, 33, switching > 0.48 ? violet : dim),
      mic(1019, 489),
      send(1112, 489, opening),
      group(270, (opening ? 174 : 126) + 55 * k, 740, 282)
        .style({ opacity: open, transform: { scale: 1 - 0.17 * k } })
        .children(
          panel(0, 0, 740, 282, 51, paper).children(
            !opening &&
              path("M60 39 L44 62 H58 L54 76 L75 53 H61 Z M668 57 A16 16 0 1 1 675 71 M667 48 V59 H678", dim, 2.4),
            opening && box(194, 80, 352, 60, "#e8edee", 30),
            text(mode, 370, 57, 40, switching > 0.48 ? violet : ink, medium, true),
            text(
              opening ? "GPT-6.2 Astra" : switching > 0.48 ? "May consume more usage limits" : "GPT-6.3 Astra  ›",
              370,
              111,
              34,
              dim,
              undefined,
              true,
            ),
            box(37, 177, 666, 68, "#e9eded", 34),
            box(37, 177, w, 68, switching > 0.48 ? line("#361258", "#9852cd", 35, 506) : "#5588ec", 34),
            many(6, (i) => dot(72 + 119 * i, 211, 4, i < 4 || switching > 0.48 ? "#ffffff99" : "#b8bdbe")),
            switching > 0 &&
              many(77, (i) =>
                dot(
                  59 + ((seededRandom(i) * 610 + 102 * t) % 610),
                  185 + seededRandom(i, 1) * 51,
                  1 + 3 * seededRandom(i, 2),
                  "#fff",
                ).style({ opacity: switching * seededRandom(i, 3) }),
              ),
            dot(52 + w, 211, 39, "#fff").style({ shadow: { x: 0, y: 4, blur: 13, color: "#1c243748" } }),
            !opening && text("∞", 656, 207, 48, ink, medium, true),
          ),
        ),
      cursor(
        opening ? 739 + 36 * smoothStep(t, 0, 0.33) : 980 - 48 * open + 115 * smoothStep(t, 60.4, 60.94),
        opening ? 285 + 80 * close : 473 - 134 * open + 58 * smoothStep(t, 60.4, 60.94),
        1.23,
      ),
    )
}

export function intro(h: Video.H, t: number, post: boolean) {
  const { group, box, panel, text, path, cursor, toolbar } = pen(h)
  if (t < 0.5) {
    return group().children(
      group()
        .style({ blur: 9 * smoothStep(t, 0.24, 0.45) })
        .children(selector(h, t, true)),
      group()
        .style({ opacity: smoothStep(t, 0.29, 0.49) })
        .children(cosmos(h, t)),
    )
  }
  if (t < 4.28) return cosmos(h, t)
  const enter = easeOutCubic(t, 4.38, 4.94),
    send = smoothStep(t, 5.26, 5.62)
  return group().children(
    t < 4.66 &&
      group()
        .style({ opacity: 1 - smoothStep(t, 4.31, 4.66) })
        .children(cosmos(h, t)),
    group()
      .style({ transform: { scale: 1 + 0.64 * (1 - enter) }, opacity: enter * (1 - send), blur: 8 * (1 - enter) })
      .children(
        panel(147, 206, 986, 260, 35, paper).children(
          box(0, 0, 986, 77, "#edf1f1", 29),
          box(0, 37, 986, 40, "#edf1f1"),
          path("M31 28 H55 V44 H31 Z M27 48 H59 M286 29 H299 L303 33 H310 V47 H286 Z", ink, 2),
          text("This computer", 68, 38, 23),
          text("Choose project", 326, 38, 23, dim),
          text("···", 930, 38, 30),
          text("Work with Codex", 30, 124, 24, dim),
          toolbar(986, 216, true),
        ),
        cursor(505 - 295 * smoothStep(t, 4.78, 5.25), 495 - 75 * smoothStep(t, 4.78, 5.25)),
      ),
    send > 0 &&
      group()
        .style({ opacity: send, blur: (1 - send) * 8 })
        .children(race(h, t, "pitch", post)),
  )
}

// The edit flies through two tilted player windows. Project each drawing
// back onto its own moving card, settling into the next player's coordinates.
const Flip = Pixels.source("Handoff", {
  params: Schema.Struct({
    left: Schema.Finite,
    right: Schema.Finite,
    top: Schema.Finite,
    far: Schema.Finite,
    bottom: Schema.Finite,
    x: Schema.Finite,
    w: Schema.Finite,
    y: Schema.Finite,
    tilt: Schema.Finite,
    base: Schema.Finite,
  }),
  inputs: ["race", "keys"],
  sksl: `
    uniform float2 canvasSize,raceSize,keysSize;
    uniform shader race,keys;
    uniform float left,right,top,far,bottom,x,w,y,tilt,base;
    float edge(float2 uv,float2 wh,float r){
      float2 q=abs(uv-.5)*wh-wh*.5+r;
      return length(max(q,float2(0.)))+min(max(q.x,q.y),0.)-r;
    }
    half4 main(float2 xy) {
      float2 pt=xy/canvasSize*float2(480.,270.);
      float u=(pt.x-left)/(right-left);
      float a=mix(top,far,u);
      float2 v=float2(u,(pt.y-a)/max(1.,bottom-a));
      float de=edge(v,float2(right-left,bottom-top),9.);
      float3 c=mix(race.eval(v*raceSize).rgb,float3(.995),smoothstep(-.45,.45,de));
      float k=(pt.x-x+.026*(pt.y-y))/w;
      float b=y+tilt*k;
      float2 q=float2(k,(pt.y-b)/max(1.,base-b+3.*k));
      float dist=edge(q,float2(w,base-y),11.);
      c*=1.-.18*exp(-abs(dist)*.09);
      return half4(mix(keys.eval(q*keysSize).rgb,c,smoothstep(-.45,.45,dist)),1.);
    }`,
})

export function handoff(h: Video.H, t: number, post: boolean) {
  const { group } = pen(h)
  const f = Math.round(t * 60)
  const curve = (points: ReadonlyArray<readonly [number, number]>) => track(f, points)
  const values = {
    left: curve([
      [760, -10],
      [776, 25],
      [786, 40],
      [793, 34],
      [800, 14],
      [806, -29],
      [818, -189],
      [825, -309],
    ]),
    right: curve([
      [760, 490],
      [776, 467],
      [787, 444],
      [792, 425],
      [797, 382],
      [802, 331],
      [807, 265],
      [812, 190],
      [817, 114],
      [822, 47],
      [826, -20],
    ]),
    top: curve([
      [760, -7],
      [776, 14],
      [788, 28],
      [802, 49],
      [824, 93],
    ]),
    far: curve([
      [760, -3],
      [790, -14],
      [807, -1],
      [824, 12],
    ]),
    bottom: curve([
      [760, 274],
      [776, 252],
      [788, 238],
      [802, 229],
      [824, 217],
    ]),
    x: curve([
      [780, 522],
      [787, 443],
      [792, 388],
      [797, 318],
      [802, 240],
      [807, 184],
      [812, 131],
      [817, 94],
      [822, 69],
      [827, 52],
      [837, 46],
      [850, 46],
    ]),
    w: curve([
      [785, 165],
      [792, 189],
      [797, 207],
      [802, 221],
      [807, 247],
      [812, 284],
      [817, 318],
      [822, 343],
      [827, 356],
      [837, 377],
      [850, 378.75],
    ]),
    y: curve([
      [785, 110],
      [797, 91],
      [807, 73],
      [817, 54],
      [827, 40],
      [837, 33],
      [850, 35.45],
    ]),
    tilt: curve([
      [785, 38],
      [800, 29],
      [813, 21],
      [827, 18],
      [838, 15],
      [850, 7.93],
    ]),
    base: curve([
      [785, 218],
      [798, 217],
      [810, 219],
      [824, 221],
      [838, 224],
      [850, 221],
    ]),
  }
  return h.pixels
    .geometry(size)
    .source(Flip.with(values), {
      race: f < 826 ? race(h, t, "macro", post) : group().style({ fill: "white" }),
      keys: keys(h, t, false),
    })
}

export function piano(h: Video.H, t: number, post: boolean) {
  if (t < 850 / 60) return handoff(h, t, post)
  const { group, controls, text, panel, toolbar, cursor, box } = pen(h)
  const shrink = smoothStep(t, 14.26, 15.55),
    up = smoothStep(t, 15.44, 16.09),
    up2 = smoothStep(t, 17.82, 18.26)
  const show = easeOutCubic(t, 17.99, 18.52)
  const w = 1010 - 390 * shrink,
    d = w * 0.49,
    x = 118 + 362 * shrink,
    y = 105 - 48 * shrink - 241 * up - 370 * up2
  const answer = typeOn("Lead with your left wrist on the jump.", t, 15.64, 16.22)
  const end = smoothStep(t, 22.04, 22.65)
  return group()
    .style({ fill: "#fff" })
    .children(
      t < 18.51 &&
        group().children(
          y + d > 0 &&
            panel(x, y, w, d, 36)
              .style({ transform: { rotation: 1.2 * (1 - shrink) }, clip: "box" })
              .children(
                group((w - 1280) / 2, (d - 720) / 2)
                  .style({ transform: { scaleX: w / 1280, scaleY: d / 720 } })
                  .children(keys(h, t, false)),
                shrink > 0.38 &&
                  group(0, 0, w, d)
                    .style({ opacity: smoothStep(shrink, 0.38, 0.64) })
                    .children(controls(w, d, 0.06 + 0.04 * shrink)),
              ),
          panel(514, 634 - 237 * shrink - 241 * up - 370 * up2, 587, 76, 32, "#f6f6f6")
            .style({ opacity: shrink, shadow: undefined })
            .children(text("How can I play this more smoothly?", 294, 38, 32, ink, undefined, true)),
          group(94, 377 - 108 * up - 231 * up2).children(
            h.label
              .geometry({ at: { x: 0, y: 0 }, anchor: { y: "center" } })
              .style({ fontSize: 37, letterSpacing: -1, fill: ink })
              .children(h.span.style({ font: heavy }).children(answer.slice(0, 25)), answer.slice(25)),
            text(typeOn("Let your fingers follow.", t, 16.22, 16.65), 0, 56, 37),
          ),
          up2 < 1 &&
            panel(91, 489, 1098, 210, 42, "#fff")
              .style({ opacity: up * (1 - up2) })
              .children(
                text(
                  t < 16.55 ? "Ask a follow-up" : typeOn("Show me that jump in 3D.", t, 16.55, 17.48),
                  33,
                  59,
                  32,
                  t < 16.55 ? dim : ink,
                ),
                toolbar(1098, 159, t < 16.55),
              ),
          t > 17.4 &&
            cursor(1209 - 80 * easeOutCubic(t, 17.4, 17.83), 704 - 63 * easeOutCubic(t, 17.4, 17.83)).style({
              opacity: 1 - up2,
            }),
          up2 > 0 && box(823, 350 - 203 * up2, 369, 76, "#f6f6f6", 35),
          up2 > 0 && text("Show me that jump in 3D.", 1007, 388 - 203 * up2, 28, ink, undefined, true),
        ),
      t >= 17.99 &&
        group(89 * (1 - show), 726 * (1 - show) + 834 * end, 1102 + 178 * show, 720)
          .style({
            transform: { scale: 1 - 0.2 * end, rotation: -5 * end },
            clip: "box",
            radius: 33 * (1 - show + end),
          })
          .children(keys(h, t, true, 1280, 720, false, true)),
    )
}

export function robotics(h: Video.H, t: number, post: boolean) {
  const { group, box, text, path, dot, cursor, panel } = pen(h)
  if (t >= 29.983) {
    const f = smoothStep(t, 34.37, 34.92)
    return group(0, 817 * f)
      .style({ clip: "box", radius: 45 * f, transform: { rotation: -6 * f, scale: 1 - 0.24 * f } })
      .children(bench(h, t, post))
  }
  if (t >= 25.6) {
    const f = Math.round(t * 60)
    const soft = f >= 1688
    const swapping = f >= 1656 && f < 1688
    const press =
      smoothStep(f, 1544, 1561) * (1 - smoothStep(f, 1598, 1612)) +
      smoothStep(f, 1711, 1724) * (1 - smoothStep(f, 1749, 1761))
    return group()
      .style({ fill: "#080d14" })
      .children(
        bench(h, t, post),
        box(0, 570, 1280, 150, line("#03091400", "#030914c0", 150)),
        press > 0 &&
          group()
            .style({ opacity: press })
            .children(
              ...[-1, 1].map((k) =>
                group(578 + 440 * k, 401, 124, 18)
                  .style({ transform: { scaleX: k } })
                  .children(path("M122 9 H2 L14 2 M2 9 L14 16", "#b9dbe4", 2)),
              ),
            ),
        text(soft ? "Soft TPU pads" : "Rigid pads", 52, 647, 29, "#f0f3f4"),
        text(
          swapping ? "→  Soft TPU pads" : t > 29.25 ? "hold" : t > 26.6 && !soft ? "slip" : "",
          soft ? 253 : 207,
          647,
          29,
          soft ? "#82e1c3" : "#ff7c76",
          heavy,
        ),
        (f < 1650 || f >= 1710) &&
          group(1187, 598, 68, 86).children(
            path("M0 0 V48 L30 56 M0 48 L-22 39", "#eee", 1.5),
            ...["#57b3ff", "#fb7869", "#4ed582"].map((color, i) =>
              dot([0, 30, -22][i] ?? 0, [0, 56, 39][i] ?? 0, 9, color),
            ),
          ),
      )
  }
  const arrival = easeOutCubic(t, 22.36, 23.38),
    focus = smoothStep(t, 25.21, 25.54)
  const sweep = smoothStep(t, 25.51, 25.61)
  const end = smoothStep(t, 22.04, 22.65)
  const r = easeOutCubic(t, 22.81, 23.65)
  return group()
    .style({ fill: "#fff" })
    .children(
      group()
        .style({ transform: { scale: 1 + 0.23 * focus }, translate: { x: 0, y: -73 * focus } })
        .children(
          panel(414, 35, 676, 111, 27, "#f6f7f7")
            .style({ opacity: r, shadow: undefined })
            .children(
              text("Design a two-material gripper for our robot arm.", 29, 37, 27),
              text("Simulate lifting a 1 kg steel cylinder before printing.", 29, 73, 27),
            ),
          group()
            .style({ opacity: smoothStep(t, 23.54, 24.05) * (1 - focus) })
            .children(
              group(181, 168, 26, 26)
                .style({ transform: { rotation: t * 600 } })
                .children(path("M1 13 a12 12 0 1 0 12 -12", dim, 3)),
              text("Running  grip_test.py", 227, 181, 26, dim),
              box(183, 214, 920, 505, line("#f9fafb", "#f3f6f7", 463), 22),
              text("Gripper.3mf", 211, 235, 17),
              path("M1044 263 v-9 h9 M1063 280 h9 v-9", ink, 2),
            ),
          sweep > 0 && box(1170 - 1410 * sweep, -50, 1800, 900, "#172129", 46).style({ blur: 104 }),
          group(0, 699 * (1 - arrival)).children(
            ...[-1, 1].map((side) =>
              h.ellipse
                .geometry({ at: { x: 538 + side * 218, y: 646 }, width: 203, height: 22 })
                .style({ fill: "#16243126", blur: 16 }),
            ),
            assembly(h, t),
          ),
          cursor(1237 - 180 * smoothStep(t, 24.75, 25.32), 546 - 277 * smoothStep(t, 24.75, 25.32)).style({
            opacity: smoothStep(t, 24.75, 25.1) * (1 - focus),
          }),
        ),
      t < 22.65 &&
        group(0, 834 * end)
          .style({ transform: { rotation: -5 * end, scale: 1 - 0.2 * end }, clip: "box", radius: 33 * end })
          .children(keys(h, t, true)),
    )
}

export function persistent(h: Video.H, t: number, post: boolean) {
  const { group, panel, text, box, dot, cursor, toolbar } = pen(h)
  const level = smoothStep(t, 55.92, 56.69),
    select = smoothStep(t, 56.51, 56.93),
    leave = smoothStep(t, 57.39, 57.89)
  const close = smoothStep(t, 59.59, 60.04),
    submit = smoothStep(t, 61.24, 61.59),
    done = smoothStep(t, 61.56, 62.22)
  const on = easeOutCubic(t, 55.74, 56.21)
  const message = typeOn(request, t, 57.68, 59.02)
  const infinity = easeOutCubic(t, 54.89, 55.19)
  if (t >= 3776 / 60) return cosmos(h, t, { post })
  const f = Math.round(t * 60)
  const clipW = track(f, [
    [3350, 722],
    [3375, 758],
    [3391, 832],
    [3400, 880],
    [3412, 913],
    [3430, 928],
    [3447, 1016],
  ])
  const clipY = track(f, [
    [3350, 847],
    [3362, 542],
    [3375, 307],
    [3385, 160],
    [3391, 88],
    [3400, 20],
    [3412, -32],
    [3420, -37],
    [3430, -56],
    [3436, -112],
    [3442, -189],
    [3447, -270],
  ])
  return group().children(
    t < 56.34 &&
      group()
        .style({ opacity: 1 - on })
        .children(
          text(
            typeOn("Try your most ambitious tasks", t, 52.86, 53.99),
            640,
            354 - smoothStep(t, 53.97, 54.26) * 60,
            68,
            ink,
            heavy,
            true,
          ),
          group(0, 404)
            .style({ opacity: smoothStep(t, 54.12, 54.27) })
            .children(
              text(typeOn("with", t, 54.12, 54.33), 267, 0, 64, ink, heavy),
              text(typeOn("Persistent", t, 54.33, 54.69), 423, 0, 64, infinity > 0.15 ? violet : ink, heavy),
              group()
                .style({ opacity: smoothStep(t, 54.65, 54.78) })
                .children(
                  dot(785, 3, 40, "#fff").style({ shadow: { x: 0, y: 3, blur: 17, color: "#0003" } }),
                  dot(785, 3, 40, violet).style({ transform: { scale: infinity } }),
                  text("∞", 785, 0, 49, infinity > 0.25 ? "white" : ink, medium, true),
                ),
              text(typeOn("mode", t, 54.97, 55.15), 847, 0, 64, ink, heavy),
            ),
          cursor(1007 - 225 * smoothStep(t, 54.48, 54.83), 620 - 215 * smoothStep(t, 54.48, 54.83)).style({
            opacity: smoothStep(t, 54.48, 54.63) * (1 - infinity),
          }),
        ),
    t > 55.74 &&
      t < 57.6 &&
      group()
        .style({ opacity: 1 - smoothStep(f, 3442, 3452) })
        .children(
          level < 1 &&
            [0, 1].map((i) =>
              group(69 + i * 541, 111 + 53 * i + 700 * smoothStep(t, 56.43, 56.78) + 675 * (1 - on), 586, 330)
                .style({ clip: "box", radius: 26, transform: { rotation: i === 0 ? -9 : 9 } })
                .children(
                  i === 0 ? bench(h, 33.37 + 0.5 * level, post, 586, 330) : keys(h, 19.5 + level, true, 586, 330),
                ),
            ),
          group(640 - clipW / 2, clipY, clipW, (clipW * 9) / 16)
            .style({ radius: 26, clip: "box", transform: { rotation: -3 + 3 * level } })
            .children(
              group((clipW - 1280) / 2, ((clipW * 9) / 16 - 720) / 2)
                .style({ transform: { scale: clipW / 1280 } })
                .children(race(h, (667 + 68 * linearStep(f, 3350, 3452)) / 60, "chase", post)),
              select > 0.9 && pen(h).controls(clipW, (clipW * 9) / 16, 0.84 + 0.08 * leave),
            ),
          panel(181, clipY + (clipW * 9) / 16 + 22, clipW, 196, 35, paper)
            .style({ opacity: select })
            .children(text("Ask a follow-up", 23, 51, 27, dim), toolbar(clipW, 151, true)),
        ),
    t >= 57.39 &&
      t < 61.8 &&
      panel(109, 260 + 489 * (1 - leave) - 117 * submit, 1062, 213, 42, paper)
        .style({ opacity: Math.max(1 - close, submit) * (1 - done) })
        .children(
          text(message + (t > 57.86 && t < 59.47 ? "|" : ""), 31, 58, 31),
          toolbar(1062, 160, t < 58, submit > 0.4),
          t > 59.23 && cursor(1096 - 250 * smoothStep(t, 59.23, 59.67), 270 - 103 * smoothStep(t, 59.23, 59.67)),
        ),
    t > 59.59 && t < 61.46 && selector(h, t),
    t > 61.57 &&
      group()
        .style({ opacity: done })
        .children(
          panel(209, 249 - 53 * done, 954, 83, 31, "#f1f4f3")
            .style({ shadow: undefined })
            .children(text(request, 476, 40, 31, ink, undefined, true)),
          dot(179, 356, 8, violet),
          text("Profiling the rain shader", 215, 356, 30, dim),
          text(`∞   Working  ${t < 63 ? "1" : "2"}s`, 640, 481, 29, dim, undefined, true),
          box(0, 0, 1280, 720, "#fff").style({ opacity: linearStep(t, 62.78, 62.94) }),
        ),
  )
}
