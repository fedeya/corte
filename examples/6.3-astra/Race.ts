import { Pixels, Space, type Video } from "corte-video"
import { Material } from "corte-video/kit"
import { Schema } from "effect"
import {
  heavy,
  line,
  many,
  medium,
  easeOutCubic,
  linearStep,
  pen,
  seededRandom,
  smoothStep,
  size,
  track,
  typeOn,
} from "./art.ts"
import { coupe } from "./Car.ts"
import { spray } from "./Spray.ts"
import { road, wetLens, wetRoad } from "./Optics.ts"

const Windows = Space.shader("CityWindows", {
  params: Schema.Struct({}),
  surface: `
    let grid=input.uv*vec2f(24.,43.);
    let w=fract(grid);
    let l=fract(sin(dot(floor(grid),vec2f(35.43,75.91)))*4132.);
    let band=fract(sin(dot(floor(grid/vec2f(5.,1.)),vec2f(31.9,13.11)))*4711.);
    let mullion=step(.951,fract(grid.x*.25));
    let glow=step(.59,.58*l+.42*band)*step(.12,w.x)*step(.19,w.y)*step(w.y,.86);
    surface.color=vec3f(.013,.019,.033)+vec3f(.015,.023,.033)*w.y+vec3f(.036)*mullion;
    surface.emission+=mix(vec3f(.38,.56,.72),vec3f(.98,.64,.38),step(.77,band))*glow*(l*.83+.07)*.66;`,
})

// The car stays at the origin; the wheels, light strips, road and competitors
// move in the same reference frame. Every angle sees the same geometry.
type View = "main" | "turntable" | "mirror" | "bridge" | "tunnel"
const rivalAt = (frame: number) =>
  track(frame, [
    [585, 10],
    [629, 5.5],
    [667, 2.6],
    [696, -1.7],
    [735, -10],
  ])
const steeringAt = (frame: number) => (frame >= 667 && frame < 736 ? 3 * Math.sin(frame * 0.061) : 0)

export function drive(h: Video.H, f: number, view: View, post: boolean) {
  const g = Space.tags
  const turntable = view === "turntable"
  const mirror = view === "mirror"
  const cockpit = !turntable && f >= 585 && f < 667,
    back = !turntable && f >= 667 && f < 736,
    macro = !turntable && f >= 736
  const inside = view === "tunnel" || (view === "main" && f >= 514 && f < 585)
  const useOptics = post && !turntable
  const yaw =
    ((turntable
      ? (f - 330) * 1.5
      : track(f, [
          [313, -79],
          [356, -68],
          [430, -53],
          [490, -39],
          [529, -30],
          [546, -18],
          [570, -6],
          [584, 2],
          [585, 180],
          [667, 181],
          [697, 188],
          [735, 174],
          [736, 44],
          [768, 78],
          [808, 111],
        ])) *
      Math.PI) /
    180
  const radius = turntable
    ? 6.7
    : track(f, [
        [312, 5.76],
        [385, 6.12],
        [493, 6.03],
        [533, 5.67],
        [560, 4.92],
        [584, 4.17],
        [585, 0.5],
        [666, 0.5],
        [667, 7.5],
        [735, 7.88],
        [736, 4.78],
        [762, 4.21],
        [808, 4.02],
      ])
  const eye = turntable
    ? 2.35
    : track(f, [
        [313, 2.44],
        [424, 2.49],
        [507, 1.71],
        [531, 1.13],
        [584, 0.706],
        [585, 1.31],
        [666, 1.31],
        [667, 2.25],
        [735, 2.07],
        [736, 0.28],
        [800, 0.52],
      ])
  const position: Space.Vec3 = mirror
    ? [0, 1.33, -2.3]
    : [Math.sin(yaw) * radius, eye + 0.009 * Math.sin(f * 0.36), Math.cos(yaw) * radius]
  const target: Space.Vec3 = mirror
    ? [0.37 * Math.sin(f * 0.045), 0.91, -14]
    : cockpit
      ? [0.17 * Math.sin(f * 0.057), 1.02, 7]
      : back
        ? [0.08, 1.27, 1.5]
        : macro
          ? [0, 0.56, 0.35 - 1.02 * linearStep(f, 736, 808)]
          : turntable
            ? [0, 0.62, 0]
            : [
                -0.48 + 0.28 * smoothStep(f, 496, 534) + 0.56 * smoothStep(f, 542, 584),
                0.056 + 0.72 * smoothStep(f, 438, 562),
                0.27,
              ]
  const steer = turntable ? 0 : steeringAt(f)
  const body = coupe(f, inside ? 0 : 1, undefined, cockpit, !turntable).rotation([0, steer, 0.3 * Math.sin(f * 0.28)])
  const block = (x: number, y: number, z: number, w: number, d: number, l: number, color: string, emission = 0) =>
    g.box.geometry({ width: w, height: d, depth: l }).position([x, y, z]).material({ color, emission, unlit: true })
  const z0 = -((f * 0.66) % 12)
  const walls = inside
    ? [-1, 1].map((side) =>
        g.group(
          block(side * 7, 2.4, -45, 0.3, 5, 120, "#978e89"),
          block(side * 6.7, 0.4, -45, 0.35, 0.8, 120, "#837777"),
          block(side * 6.5, 0.5, -45, 0.09, 0.17, 120, "#302c30"),
          block(side * 6.8, 1.4, -45, 0.09, 0.44, 120, "#353337"),
          block(side * 6.78, 1.64, -45, 0.08, 0.025, 120, "#ba7544"),
          ...many(10, (i) => {
            const z = 10 + z0 - i * 12
            return g.group(
              block(side * 6.48, 1.47, z + 3.5, 0.43, 0.79, 0.64, "#972d1f"),
              block(side * 6.23, 1.56, z + 3.5, 0.06, 0.41, 0.25, "#ee9b56"),
              ...many(6, (j) => block(side * 6.45, 1.81 + 0.13 * j, z - 1.8, 0.12, 0.061, 0.83, "#151920")),
              ...many(7, (j) => block(side * 6.72, 3.45, z - 5.85 + j * 1.72, 0.08, 1.42, 0.035, "#443d3d")),
              block(side * 6.31, 4.1, z, 0.2, 0.12, 11.85, "#ffeacb", 2.8),
              block(side * 2.33, 4.49, z, 0.33, 0.08, 10.3, "#ffeede", 1.75),
              block(side * 6.69, 2.8, z, 0.27, 4.8, 0.32, "#2f2d30"),
              block(side * 6.6, 2.1, z - 1.8, 0.19, 2.5, 1.2, "#454143"),
              block(side * 6.45, 3.13, z - 1.8, 0.2, 0.14, 0.62, "#a2e6d4", 1.6),
              block(side * 6.45, 0.17, z, 0.1, 0.14, 12, "#454140"),
              block(side * 6.45, 0.31, z, 0.1, 0.08, 12, "#b2a294"),
              block(0, 4.35, z, 0.95, 0.1, 8.2, "#27272a"),
              block(0, 4.25, z + 4.75, 5.5, 0.07, 0.14, "#8e8075"),
              block(side * 3.25, 4.4, z, 0.1, 0.1, 12, "#585052"),
              block(side * 6.45, 0.65, z + 4, 0.12, 0.12, 0.46, "#ffd498", 2),
              ...many(4, (j) => block(side * 6.34, 0.43, z + 3 * j, 0.086, 0.099, 0.21, "#ffddbc", 2)),
              ...many(3, (j) => block(side * 6.68, 1.92 + 0.097 * j, z, 0.084, 0.032, 11.85, "#726d6c")),
              block(side * 5.89, 3.72, z, 0.18, 0.052, 11.96, "#d7cec1", 0.7),
              block(side * 1.69, 4.39, z, 0.29, 0.08, 11.92, "#49464a"),
              block(side * 2.9, 0.006, z, 0.085, 0.01, 3.4, "#9b9796"),
            )
          }),
        ),
      )
    : [-1, 1].map((side) =>
        g.group(
          block(side * 6.3, 0.44, 0, 0.22, 0.81, 200, "#293442"),
          block(side * 6.1, 0.87, 0, 0.15, 0.08, 200, "#81959f"),
          block(side * 6.1, 0.17, 0, 0.21, 0.055, 200, "#94a3ac"),
          ...many(3, (k) => block(side * 5.98, 1.07 + k * 0.31, 0, 0.041, 0.038, 200, "#7d8992")),
          block(side * 6.13, 2.04, 0, 0.16, 0.115, 200, "#586573"),
          ...many(33, (i) => block(side * 6.04, 1.4, (i - 15) * 4 + z0, 0.077, 1.28, 0.084, "#3a4653")),
          ...many(14, (i) => {
            const z = z0 + 12 * (i - 6)
            return g.group(
              block(side * 2.08, 0.006, z, 0.085, 0.01, 4.4, "#b9c4c4"),
              block(side * 5.68, 0.006, z, 0.068, 0.01, 12, "#bcc2b5"),
              block(side * 6.03, 0.83, z, 0.1, 0.065, 0.4, "#ffc58b", 1.4),
              block(side * 6.22, 3.5, z, 0.09, 7, 0.09, "#30465a"),
              block(side * 5.48, 6.95, z, 1.51, 0.095, 0.27, "#bce7ff", 2.1),
              ...(side === 1 && f >= 585
                ? [
                    g
                      .group(
                        block(0, 0, 0, 1.68, 1.07, 0.07, "#15191f"),
                        ...[-1, 1].flatMap((j) =>
                          [-1, 1].map((k) =>
                            block(j * 0.37, k * 0.206, -0.052, 0.172, 0.568, 0.05, "#ffdba8", 1.99).rotation([
                              0,
                              0,
                              -k * 36,
                            ]),
                          ),
                        ),
                      )
                      .position([5.87, 1.68, z])
                      .rotation([0, 42, 0]),
                  ]
                : []),
              ...(f >= 585
                ? many(4, (j) => block(side * 6, 0.41, z + j * 3, 0.198, 0.66, 2.98, j % 2 ? "#aa1a1c" : "#ada8a2"))
                : []),
            )
          }),
          ...many(12, (i) =>
            g.box
              .geometry({ width: 13, height: 37 + 15 * seededRandom(i), depth: 15 })
              .position([side * (20 + 7 * seededRandom(i, 4)), 5, i * 17 - 85 - ((f * 0.66) % 17)])
              .material({ unlit: true })
              .material(Windows.with({})),
          ),
          ...many(4, (i) => {
            const z = 47 * i - 66 - ((f * 0.66) % 47)
            return g.group(
              block(side * 5.95, 7, z, 0.55, 15, 1.15, "#536171"),
              block(side * 5.68, 6.7, z, 0.064, 12, 0.19, "#f0b37d", 0.8),
              block(side * 3, 13, z, 6.2, 0.8, 1.2, "#657d8a"),
              block(side * 5.98, 6, z + 6, 0.08, 18, 0.08, "#1d303c").rotation([43, 0, 0]),
              ...many(6, (k) =>
                block(side * 5.91, 6.88, z + 1.23 + k * 1.31, 0.06, 13.84, 0.064, "#384859").rotation([
                  12 + 9 * k,
                  0,
                  0,
                ]),
              ),
              ...many(3, (k) => block(side * 5.58, 3.88 + k * 3.08, z, 0.085, 1.48, 0.15, "#ffd8b8", 1.84)),
            )
          }),
        ),
      )
  const floor = g.plane
    .geometry({ width: 50, height: 220 })
    .rotation([-90, 0, 0])
    .shadow(false)
    .material({ color: inside ? "#514d51" : "#283947", unlit: true, layer: road })
    .material(Material.reflector({ strength: inside ? 0.57 : 0.55, roughness: 0.37, blur: 6 }))
  const rivalZ = rivalAt(f)
  const distant =
    cockpit || back
      ? [
          coupe(f, 1, "#a1a5ab", false, true).position([3.4, 0, rivalZ]),
          coupe(f, 1, "#112332", false, true).position([-1.36, 0, 33 + 0.04 * (f - 585)]),
        ]
      : []
  const world = g.world
    .camera({
      position,
      target,
      projection: { kind: "perspective", fov: mirror ? 22 : cockpit ? 58 : macro ? 37 : back ? 40 : 41 },
      focus: {
        distance: cockpit ? 7.7 : Math.max(1.9, radius - (macro ? 1.12 : 1.55)),
        blur: turntable ? 0 : macro ? 0.008 : 0.005,
      },
    })
    .environment({
      sky: {
        kind: "gradient",
        zenith: "#45678e",
        horizon: inside ? "#eed5bb" : "#688699",
        ground: "#111623",
        shown: false,
      },
      light: { direction: [0.47, 1, 0.33], ambient: 0.45 },
      background: inside ? "#42505d" : "#294458",
      fog: { near: inside ? 11 : 8, far: inside ? 80 : 60, color: inside ? "#766e6c" : "#475c70" },
      occlusion: { strength: 0.85, radius: 0.4 },
      bloom: { threshold: 0.99, strength: 0.32, radius: 15 },
      tone: "neutral",
      exposure: -0.42,
    })
    .post(
      useOptics && wetRoad.with({ frame: f, tunnel: inside ? 1 : 0 }, { asphalt: road }),
      useOptics && wetLens.with({ strength: inside ? 0.46 : 0.37 }),
    )
    .children(
      body,
      floor,
      ...walls,
      ...distant,
      ...(turntable ? [] : [spray(f, inside, cockpit, steeringAt, rivalAt)]),
      ...(inside
        ? [block(0, 4.65, -45, 15, 0.3, 120, "#4c4846"), block(0, 4.48, -45, 2, 0.2, 120, "#333238")]
        : [-1, 1].flatMap((j) => [
            g.box
              .geometry({ width: 19, height: 37, depth: 5 })
              .position([j * 14, 11, 46])
              .material({ unlit: true })
              .material(Windows.with({})),
            ...many(4, (i) => {
              const z = 24 * i - 21 - ((f * 0.66) % 24)
              return g.group(
                block(j * 5.62, 5.1, z, 0.32, 10.2, 0.43, "#394149"),
                block(j * 5.41, 5.22, z, 0.045, 10, 0.1, "#afc7cc", 0.34),
                block(j * 2.86, 7.54, z, 5.72, 0.41, 0.43, "#323b46"),
                block(j * 2.86, 7.28, z, 5.72, 0.064, 0.21, "#c4d8dd", 1.31),
                block(j * 4.56, 6.33, z, 0.29, 3.14, 0.23, "#383e46").rotation([0, 0, 44 * j]),
                block(j * 4.95, 3.54, z, 0.24, 0.32, 0.26, "#ffb377", 2.17),
              )
            }),
          ])),
      g.pointLight.position([3, 3.6, -0.6]).style({ color: "#a7d9ff", intensity: 6, range: 9 }),
      g.pointLight.position([-2.4, 2.48, 1.46]).style({ color: "#ffe3bb", intensity: 4, range: 8 }),
      ...(back
        ? [
            g.pointLight.position([0, 1.36, -3.78]).style({ color: "#ff846a", intensity: 6, range: 5 }),
            ...[-1, 1].map((side) =>
              g.pointLight
                .position([side * 0.71, 0.68, -2.52])
                .style({ color: "#ff3528", intensity: 0.32, range: 1.07 }),
            ),
          ]
        : []),
      ...[-1, 1].map((side) =>
        g.pointLight
          .position([side * 1.8, 3, z0 + 5])
          .style({ color: inside ? "#ffdead" : "#adcfff", intensity: 10, range: 8 }),
      ),
    )
  return h.space(world).geometry(mirror ? { width: 379, height: 118 } : size)
}

const Wet = Pixels.source("Puddles", {
  params: Schema.Struct({ frame: Schema.Finite }),
  inputs: ["set"],
  sksl: `
    uniform float2 canvasSize,setSize;
    uniform float frame;
    uniform shader set;
    float hash(float2 q){float3 p=fract(q.xyx*float3(.1213,.1377,.1173));p+=dot(p,p.yzx+17.42);return fract((p.x+p.y)*p.z);}
    float noise(float2 v){float2 i=floor(v),q=fract(v);q=q*q*(3.-2.*q);
      return mix(mix(hash(i),hash(i+float2(1,0)),q.x),mix(hash(i+float2(0,1)),hash(i+1.),q.x),q.y);}
    half4 main(float2 xy){
      float2 uv=xy/canvasSize;
      float2 pt=uv*float2(480,270);
      float side=smoothstep(124.,196.,abs(pt.x-240.));
      half3 c=set.eval(uv*setSize).rgb;
      c*=1.-.13*side*noise(pt*.026+frame*.015);
      float sparkle=hash(xy+floor(frame));
      float inCar=step(585.,frame)*(1.-step(667.,frame));
      c+=float3(.17,.198,.223)*(.19+.52*inCar+.13*side)*exp(-abs(uv.y-.47)*5.)*(.55+noise(pt*.016+frame*.022));
      float2 pane=pt*float2(.21,.19)+float2(.004*frame,-.012*frame);
      float2 droplet=fract(pane)-.5;
      float wet=step(.78,hash(floor(pane)))*inCar;
      if(inCar>0.){
        float sweep=25.+41.*sin(frame*.15);
        for(int i=0;i<2;i++){
          float2 d=pt-float2(141.+191.*float(i),179.);
          float angle=degrees(atan(d.x,max(.01,-d.y)));
          wet*=1.-.92*(1.-smoothstep(1.,17.,abs(angle-sweep)))*(1.-smoothstep(130.,144.,length(d)));
        }
        float2 smear=float2(.0019,.0078);
        float3 halo=set.eval((uv+smear)*setSize).rgb+set.eval((uv-smear)*setSize).rgb;
        c=c*float3(.85,.78,.72)+.095*halo;
        c+=float3(.124,.062,.038)*exp(-abs(uv.y-.6)*11.);
      }
      c+=wet*exp(-abs(length(droplet)-.174)*25.)*(.24+1.31*droplet.y);
      c+=.031*(sparkle-.5);
      return half4(c,1.);
    }`,
})

function counters(h: Video.H, f: number) {
  const { group, text, box, path, dot } = pen(h)
  const pilot = f >= 585 && f < 667
  const speed = Math.round(
    track(f, [
      [530, 152],
      [554, 155],
      [569, 154],
      [585, 150],
      [602, 145],
      [631, 134],
      [640, 130],
      [667, 123],
      [683, 121],
      [702, 121],
      [735, 118],
    ]),
  )
  const ms = Math.round(((f - 540) * 1000) / 60 + 43_964)
  const time = `0:${Math.floor(ms / 1000)}.${String(ms % 1000).padStart(3, "0")}`
  const dial = (x: number, y: number, k: number) =>
    group(x - 35, y - 35, 70, 70)
      .style({ transform: { scale: k } })
      .children(
        path("M11 58 A33 33 0 1 1 67 39", "#fff", 3),
        path("M67 39 Q66 49 57 57", "#d83627", 3),
        text(speed > 133 ? "4" : "3", 35, 33, 33, "white", medium, true),
      )
  return group()
    .style({ opacity: smoothStep(f, 529, 538), shadow: { x: 0, y: 2, blur: 5, color: "#000a" } })
    .children(
      text("P O S", 54, 51, 13, "#fff", heavy),
      text(f >= 696 ? "2" : "3", 53, 92, 57, "#fff", medium),
      text("/ 3", 108, 100, 28, "#fffd"),
      box(146, 41, 1.3, 74, "#fff5"),
      text("L A P   1  /  3", 166, 51, 13, "#fff", heavy),
      text(time, 165, 94, 33, "white", medium),
      pilot
        ? group().children(
            box(307, 41, 1.3, 74, "#fff5"),
            text("K M / H", 324, 51, 13, "#fff", heavy),
            text(String(speed), 324, 94, 33, "#fff", medium),
            dial(415, 94, 0.6),
          )
        : group().children(
            path(
              "M1076 118 L1112 66 Q1121 49 1147 49 L1213 51 Q1236 54 1224 65 L1205 75 Q1198 80 1206 88 L1222 108 Q1230 122 1212 118 L1190 112 L1171 94 Q1163 84 1154 94 L1141 112 Q1135 119 1132 107 Q1126 91 1115 100 L1087 123 Q1070 132 1076 118Z",
              "#fff",
              2.1,
            ),
            dot(1104 + 18 * linearStep(f, 535, 735), 77 - 19 * linearStep(f, 535, 735), 5, "#ff5348"),
            text(String(speed), 1088, 602, 65, "white", medium, true),
            text("km/h", 1121, 649, 18, "#fff", undefined, true),
            dial(1204, 609, 1),
          ),
    )
}

function prompt(h: Video.H, f: number, post: boolean) {
  const { group, box, path, text, mic, send, cursor, dot } = pen(h)
  const enter = easeOutCubic(f, 319, 350),
    submit = smoothStep(f, 494, 511)
  const str = typeOn("Create a realistic racing game using this car. Add rain and real physics.", f, 342, 438)
  return group().children(
    group(70, 370, 1140, 93)
      .style({
        radius: 47,
        fill: "#323e47c7",
        stroke: { width: 1.1, paint: "#f3fdff77" },
        opacity: 1 - submit,
        shadow: { x: 0, y: 7, blur: 25, color: "#0a101632" },
      })
      .children(
        path("M35 46 H61 M48 33 V59", "#fff", 2.4),
        text(str + (f < 489 ? "|" : ""), 89, 46, 27.5, "#fff"),
        mic(1016, 46, "#fff"),
        send(1092, 46, false, "#0001"),
        dot(1092, 46, 32, "#0000").style({ stroke: { width: 1.4, paint: "#fff9" } }),
        box(0, 0, 1140, 93, "white", 47).style({ opacity: 1 - enter }),
      ),
    group(833 - 659 * (1 - enter) - 93 * submit, 236 + 91 * (1 - enter) + 15 * submit, 282, 96)
      .style({
        fill: "#fafdfb",
        radius: 22,
        opacity: 1 - smoothStep(f, 503, 513),
        transform: { scale: 0.65 + 0.35 * enter, rotation: -10 * (1 - enter) },
      })
      .children(
        group(9, 8, 75, 80)
          .style({ clip: "box", radius: 16 })
          .children(
            group(-603, -316)
              .style({ transform: { scale: 0.16 } })
              .children(drive(h, 502, "main", post)),
          ),
        text("Rainy car", 101, 34, 24, "#121416", medium),
        text("Image", 101, 65, 20, "#777"),
        dot(274, 8, 11, "#101517"),
        text("×", 274, 7, 20, "white", medium, true),
      ),
    f > 451 &&
      cursor(
        1295 - 137 * easeOutCubic(f, 451, 481),
        766 - 348 * easeOutCubic(f, 451, 481),
        1.2 - 0.22 * smoothStep(f, 486, 494),
      ).style({ opacity: 1 - smoothStep(f, 498, 515) }),
  )
}

function instruments(h: Video.H, f: number, post: boolean) {
  const { group, dot, path, box, text, glow } = pen(h)
  const gauge = (x: number, n: number, scale = 1) =>
    group(x - 114, 557, 228, 228)
      .style({ transform: { scale } })
      .children(
        dot(114, 114, 123, line("#4c4641", "#181516", 234)),
        dot(114, 114, 119, line("#fff9e7", "#635b50", 94, 54)),
        dot(114, 114, 114, "#121118"),
        dot(114, 114, 109, line("#07080e", "#241c19", 178)).style({ stroke: { width: 3, paint: "#82705d" } }),
        ...many(45, (i) => {
          const a = i * 0.107 + 2.36,
            r = i % 5 ? 92 : 82
          return path(
            `M${114 + 103 * Math.cos(a)} ${114 + 103 * Math.sin(a)} L${114 + r * Math.cos(a)} ${114 + r * Math.sin(a)}`,
            i > 38 ? "#ff4830" : "#eee6ce",
            3,
          )
        }),
        ...many(9, (i) => {
          const a = i * 0.535 + 2.36
          return text(
            String(x < 600 ? i * 20 : i),
            114 + 69 * Math.cos(a),
            114 + 69 * Math.sin(a),
            15,
            "#fff2dd",
            heavy,
            true,
          )
        }),
        text(x < 600 ? "km/h" : "× 1000", 114, 85, 10, "#decab9", medium, true),
        path(`M114 114 l${88 * Math.cos(n)} ${88 * Math.sin(n)}`, "#f83827", 5).style({
          shadow: { x: 1, y: 1, blur: 7, color: "#ff3214" },
        }),
        dot(114, 114, 12, line("#dab495", "#5c4337", 23)),
        dot(114, 114, 7, "#230d09"),
        glow(140, 52, 82, "#fff1e633"),
      )
  const wiper = 41 * Math.sin(f * 0.15)
  const turn = 9 * Math.sin((f - 616) * 0.063)
  const pulse = 0.5 + 0.5 * Math.sin(f * 0.208)
  return group().children(
    ...[375, 884].map((x) =>
      group(x - 5, 109, 24, 380)
        .style({ transform: { rotation: wiper + 25, origin: { x: 10, y: 369 } }, blur: 1.1 })
        .children(
          box(0, 0, 13, 380, "#0a0c11", 5),
          box(7, 11, 3, 341, "#666b71"),
          path("M10 276 L18 198 V101 L11 54", "#101012", 6),
          path("M10 276 L18 198 V101 L11 54", "#a09b92", 1.8),
        ),
    ),
    path("M-75 0 L225 507 M0 5 L1280 18", "#07090d", 63),
    path("M-54 0 L246 507", "#33414d", 6).style({ blur: 3 }),
    path("M1001 0L1013 81", "#17171b", 29),
    group(836, 64, 379, 118)
      .style({ clip: "box", fill: "#06090d", radius: 28, shadow: { x: 0, y: 4, blur: 10, color: "#0009" } })
      .children(
        group(0, 0, 379, 118)
          .style({ transform: { scaleX: -1 }, blur: 2, opacity: 0.63 })
          .children(drive(h, f, "mirror", post)),
        box(0, 0, 379, 118, line("#07132890", "#a1a7ad43", 118), 28),
        path("M34 2 H199 L292 116 H109Z", "#dce0e808", 2).style({ fill: "#dce0e812" }),
        box(0, 0, 379, 118, "#0000", 28).style({ stroke: { width: 21, paint: "#0a0b0d" } }),
      ),
    group()
      .style({ blur: 1.45, translate: { x: 2 * Math.sin(f * 0.25), y: 2 * Math.cos(f * 0.31) } })
      .children(
        box(-20, 452, 1320, 322, line("#343c46", "#02040a", 137), 60),
        box(374, 465, 581, 17, "#07090d", 8),
        box(15, 558, 1265, 5, "#925345"),
        box(0, 553, 1280, 3, "#b6a199"),
        box(0, 565, 1280, 164, line("#1c1c24", "#010207", 24)),
        dot(183, 664, 72, line("#fbf9ed", "#363b41", 84)),
        dot(183, 664, 66, "#030509"),
        ...many(9, (i) => {
          const y = (i - 4) * 13,
            r = Math.sqrt(64 * 64 - y * y)
          return box(183 - r, 664 + y, 2 * r, 6, line("#d1c4b5", "#3e4146", 6), 3)
        }),
        gauge(534, 5.32 - 0.46 * linearStep(f, 585, 666)),
        gauge(795, 5.9 - 0.57 * linearStep(f, 585, 666) + 0.51 * smoothStep(f, 630, 637)),
        gauge(1063, 4.88, 0.79),
        gauge(1259, 5.86, 0.74),
        glow(630, 596, 43, "#ff802858"),
        glow(1002 - 676 * pulse, 471, 237, "#feb27141"),
        group(676 - 387, 887 - 387, 774, 774)
          .style({ transform: { rotation: turn } })
          .children(
            dot(387, 387, 384, "#0000").style({ stroke: { width: 65, paint: line("#353d48", "#06090e", 118) } }),
            dot(387, 387, 380, "#0000").style({ stroke: { width: 51, paint: line("#10151c", "#04070e", 106) } }),
            dot(387, 387, 356, "#0000").style({ stroke: { width: 5, paint: "#5c251c" } }),
            ...many(79, (i) => {
              const a = (i - 39) * 0.028
              return dot(387 + 360 * Math.sin(a), 387 - 360 * Math.cos(a), 2.3, "#976550")
            }),
            box(361, -29, 52, 66, line("#582519", "#a44625", 63), 6),
            glow(187, 45, 120, "#c7d6eb33"),
          ),
        glow(1065, 501, 285, "#a9c1dd21").style({ opacity: pulse }),
      ),
  )
}
export function race(h: Video.H, t: number, mode: "pitch" | "chase" | "cockpit" | "macro", post = true) {
  const { group, glow } = pen(h)
  const f = mode === "macro" ? Math.round(t * 60_000) / 1000 : Math.round(t * 60)
  const lights = smoothStep(f, 501, 517) * (1 - smoothStep(f, 517, 530))
  return group()
    .style({ clip: "box", fill: "#101724" })
    .children(
      h.pixels.geometry(size).source(Wet.with({ frame: f }), {
        set:
          f > 504 && f < 527
            ? group().children(
                drive(h, f, "bridge", post),
                group()
                  .style({ opacity: smoothStep(f, 504, 527) })
                  .children(drive(h, f, "tunnel", post)),
              )
            : drive(h, f, "main", post),
      }),
      mode === "cockpit" && instruments(h, f, post),
      lights > 0 &&
        group()
          .style({ opacity: lights })
          .children(glow(765, 364, 370, "#ffd49892"), glow(1043, 357, 274, "#fff5c882")),
      f >= 529 && f < 736 && counters(h, f),
      mode === "pitch" && f < 515 && prompt(h, f, post),
    )
}
