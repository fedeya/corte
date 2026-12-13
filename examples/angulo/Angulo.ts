// Al ángulo · a live broadcast at 384 × 216, enlarged five times for the TV.
// bun run corte render examples/angulo/Angulo.ts --loudness -15 --output out/Angulo.mp4
import { Animation, Assets, Film, Pixels, Sound, Tempo, Video } from "corte-video"
import { Duration, Effect, Schema } from "effect"

const { sin, cos, PI, exp } = Math
const { random } = Animation
const tau = PI * 2
const frame = { width: 1920, height: 1080 }
const screen = { width: 384, height: 216 }
const navy = "#151237"
const violet = "#453097"
const yellow = "#ffdf42"
const red = "#ff3746"
const pink = "#ff7ab2"
const ice = "#f9ffff"
const sky = "#32e2ff"
const skin = "#ffae5b"
const face = Assets.font("Press Start", new URL("../cuadro/assets/fonts/PressStart2P-Regular.ttf", import.meta.url))
const ease = (t: number) => {
  const a = Math.min(1, Math.max(0, t))
  return a * a * (3 - 2 * a)
}
const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i))
const at = (h: Video.H, x: number, y: number, scale = 1, rotation = 0) =>
  h.group.geometry({ at: { x, y }, ...screen }).style({ transform: { origin: "start", rotation, scale } })
const box = (h: Video.H, x: number, y: number, width: number, height: number, fill: string) =>
  h.rect.geometry({ at: { x, y }, width, height }).style({ fill })
const dot = (h: Video.H, x: number, y: number, r: number, fill: string) =>
  h.ellipse.geometry({ at: { x, y }, anchor: "center", width: 2 * r, height: 2 * r }).style({ fill })
const line = (h: Video.H, d: string, paint: string, width = 1) =>
  h.path.source(d).style({ stroke: { paint, width, cap: "round", join: "round" } })
const shape = (h: Video.H, d: string, fill: string) => h.path.source(d).style({ fill })
const label = (h: Video.H, text: string, x: number, y: number, fontSize: number, fill: string) =>
  h.label.geometry({ at: { x, y }, anchor: "center" }).style({ fontSize, fill, font: face }).children(text)

const tube = Pixels.filter("Angulo/TV", {
  params: Schema.Struct({ time: Schema.Finite }),
  reach: () => 2,
  sksl: `
  uniform shader layer;
  uniform float2 layerSize;
  uniform float time;
  half4 main(float2 p) {
    float2 uv=p/layerSize-.5;
    float3 c=float3(layer.eval(p).rgb);
    c.r=mix(c.r,float(layer.eval(p+float2(1.5,0.)).r),.35);
    float scan=1.-.125*max(0.,cos(p.y*1.256637));
    float glow=.04*sin(p.y*.015-time*4.);
    return half4(half3(c*scan*(1.16+glow-.36*dot(uv,uv))),1.);
  }`,
})

// The 12 pentagons face the vertices of an icosahedron. The three nearest vertices
// identify a face of the rotating ball. Shade the leather in four inks.
const leather = Pixels.source("Angulo/Ball", {
  params: Schema.Struct({ angle: Schema.Finite }),
  sksl: `
  uniform float2 canvasSize;
  uniform float angle;
  half4 main(float2 p){
    float2 q=p*2./canvasSize-1.;
    float d=dot(q,q);
    if(d>1.) return half4(0.);
    if(d>.90) return half4(.064,.04,.15,1.);
    float3 n=float3(q,sqrt(1.-d));
    float light=dot(n,float3(-.4,-.74,.53));
    float3 v=n;
    v.xy=float2(cos(angle)*n.x+sin(angle)*n.y,cos(angle)*n.y-sin(angle)*n.x);
    float a=angle*.37;
    v.yz=float2(cos(a)*v.y+sin(a)*v.z,cos(a)*v.z-sin(a)*v.y);
    float top=-1.,nextBest=-1.,third=-1.;
    for(int i=0;i<12;++i){
      float u=mod(float(i),2.)*2.-1.;
      float w=mod(floor(float(i)/2.),2.)*2.-1.;
      float3 axis=float3(0.,u*.525731,w*.850651);
      float b=dot(v,i<4?axis:i<8?axis.zxy:axis.yzx);
      third=max(third,min(b,nextBest));
      nextBest=max(nextBest,min(top,b));
      top=max(top,b);
    }
    float3 color=light>.62?float3(1.):light>.06?float3(.91,.92,1.):light>-.36?float3(.52,.64,.95):float3(.29,.23,.64);
    if(nextBest-third<.023)color*=.64;
    if(nextBest<top*.783) color=light>.68?float3(.19,.18,.39):float3(.065,.04,.15);
    return half4(half3(color),1.);
  }`,
})
const ball = (h: Video.H, x: number, y: number, r: number, angle: number) =>
  h.pixels.source(leather.with({ angle })).geometry({ at: { x, y }, anchor: "center", width: r * 2, height: r * 2 })

const stands = Pixels.source("Angulo/Terrace", {
  params: Schema.Struct({ time: Schema.Finite, pan: Schema.Finite }),
  sksl: `
  uniform float2 canvasSize;
  uniform float time;
  uniform float pan;
  float noise(float2 p){
    float3 s=fract(p.xyx*float3(.1031,.103,.0973));
    s+=dot(s,s.yzx+33.33);
    return fract((s.x+s.y)*s.z);
  }
  half4 main(float2 p){
    float2 xy=p/canvasSize*float2(384,216);
    float x=xy.x+pan;
    float y=xy.y;
    float3 col=mix(float3(.2,.15,.65),float3(1.,.32,.47),min(1.,y/59.));
    if(y>53.-noise(float2(floor(x/7.),0.))*19.) col=float3(.19,.1,.41);
    if(y>56.){
      float2 row=floor(float2(x/3.,(y+1.5*sin(time*10.+x*.06))/4.));
      float f=noise(row);
      float3 shirt=f<.34?float3(.14,.7,.99):f<.63?float3(.98,.86,.71):f<.81?float3(.22,.2,.56):float3(1.,.24,.38);
      col=shirt*(.5+.4*noise(floor(xy)+floor(time*6.)));
      if(mod(y,4.)<1.4 || mod(x,3.)<.9)col*=.43;
      if(mod(x,79.)<4. || (y>85. && y<92.))col=float3(.1,.07,.28);
      if(noise(floor(float2(x,y)/2.)+floor(time*9.))>.996)col=float3(1.);
    }
    if(y>=125.)col=float3(.07,.05,.19);
    if(y>=143.){
      float m=mod((x-192.)/(.75+(y-143.)*.02),86.);
      col=m<43.?float3(.02,.68,.38):float3(.008,.57,.32);
      col+=.065*noise(floor(float2(x,y)));
      if(y<145. || abs(y-185.)<1.25)col=float3(.85,1.,.73);
    }
    return half4(half3(col),1.);
  }`,
})
const field = (h: Video.H, time: number, pan = 0) =>
  h.group.geometry(screen).children(
    h.pixels.source(stands.with({ time, pan })).geometry(screen),
    many(4, (i) =>
      at(h, 47 + i * 111 - pan * 0.22, 21, 1, i % 2 === 0 ? -8 : 8).children(
        box(h, -2, 1, 4, 36, navy),
        box(h, -18, -6, 36, 14, navy),
        box(h, -16, -4, 32, 10, ice),
        many(7, (j) => box(h, j * 4 - 12, -4, 1, 10, "#96c3e3")),
        box(h, -16, 0, 32, 1, sky),
      ),
    ),
    many(5, (i) => label(h, i % 2 === 0 ? "CORTE" : "0.2.0", i * 77 + 38, 134, 8, i % 2 === 0 ? ice : yellow)),
  )
const shadow = (h: Video.H, x: number, y: number, width: number) =>
  h.ellipse.geometry({ at: { x, y }, anchor: "center", width, height: 7 }).style({ fill: "#076647" })

// Two links per leg, with separate hip and knee angles on the plant and swing.
const leg = (h: Video.H, hip: number, knee: number, boot: number) => {
  const x = 22 * sin(hip),
    y = 22 * cos(hip)
  const footX = x + 23 * sin(knee),
    footY = y + 23 * cos(knee)
  return h.group
    .geometry(screen)
    .children(
      line(h, `M0 0L${x} ${y}L${footX} ${footY}`, navy, 14),
      line(h, `M0 0L${x} ${y}L${footX} ${footY}`, skin, 10),
      line(h, `M0 0L${x * 0.63} ${y * 0.63}`, navy, 16),
      line(h, `M${0.77 * x} ${0.77 * y}L${x * 0.7} ${y * 0.7}`, sky, 13),
      line(h, `M${x * 0.72 + footX * 0.28} ${y * 0.72 + footY * 0.28}L${footX} ${footY}`, ice, 10),
      at(h, footX, footY, 1, boot).children(
        shape(h, "M-7 -3L5 -3L14 1L14 6H-7Z", navy),
        shape(h, "M-5 -2H3L11 2H-5Z", red),
        box(h, -3, 5, 3, 3, navy),
        box(h, 7, 5, 3, 3, navy),
      ),
    )
}
const striker = (h: Video.H, time: number) => {
  const t = Math.floor(time * 15) / 15
  const wind = ease((t - 1.5) / 0.83)
  const kick = ease((t - 2.34) / 0.48)
  const recovery = ease((t - 2.9) / 1.25)
  const run = sin(t * 13) * (1 - wind)
  const bend = 12 - 10 * run - 39 * kick + 27 * recovery
  return at(h, 0, 0).children(
    leg(h, -0.06 - 0.61 * run + 0.36 * wind - 0.33 * kick, -0.12 - 0.64 * run - 0.2 * wind + 0.13 * kick, 0),
    leg(
      h,
      0.76 * run - 0.86 * wind + 2.37 * kick - 1.36 * recovery,
      0.86 * run - 0.32 - 1.55 * wind + 3.13 * kick - 1.53 * recovery,
      13 + 32 * wind - 63 * kick,
    ),
    at(h, 0, 0, 1, bend).children(
      line(h, "M6 -28L22 -20L33 -29", navy, 11),
      line(h, "M6 -28L22 -20L33 -29", skin, 8),
      shape(h, "M-14 3L-17 -31L-7 -40H5L15 -34L14 2Z", navy),
      shape(h, "M-12 -3L-15 -31L-6 -37H5L12 -32L11 -3Z", ice),
      box(h, -10, -33, 6, 29, sky),
      box(h, 3, -33, 6, 29, sky),
      label(h, "9", 0, -19, 15, navy),
      at(h, -12, -31, 1, run * 43 + 34 * kick).children(
        line(h, "M0 0L-13 18L-27 12", navy, 11),
        line(h, "M0 0L-13 18L-27 12", skin, 7),
        line(h, "M0 0L-5 7", sky, 13),
      ),
      at(h, 2, -46, 1, -bend * 0.66).children(
        shape(h, "M-14 -8L-6 -16H10L15 -11V-3L18 2H15V10H1L-5 6H-11Z", navy),
        shape(h, "M-9 -6L7 -11L13 -9V-3L15 1H12V8H3L-5 4Z", skin),
        shape(h, "M-17 -14L-10 -12L-12 -20L1 -17L4 -20L17 -16L12 -9L3 -7L-3 2L-8 0L-11 5L-15 -5Z", navy),
        shape(h, "M-14 -13L1 -15L13 -13L-1 -11Z", violet),
        box(h, 8, -4, 3, 4, navy),
        box(h, 9, 4, 4, 1, navy),
        dot(h, -4, 0, 3, skin),
        shape(h, "M-15 -9L9 -13L12 -10L-14 -5Z", red),
        shape(h, `M-12 -8L-34 ${-10 + 4 * run}L-28 -6L-38 -2L-12 -5Z`, red),
      ),
    ),
  )
}
const scoreBug = (h: Video.H, t: number) =>
  h.group(
    box(h, 12, 10, 99, 15, navy),
    box(h, 12, 10, 3, 15, sky),
    box(h, 108, 10, 3, 15, red),
    label(h, "SUR", 29, 18, 7, ice),
    label(h, t >= 18 ? "1-0" : "0-0", 61, 18, 8, yellow),
    label(h, "SOL", 93, 18, 7, ice),
    box(h, 111, 10, 47, 15, ice),
    label(h, "90+1'", 135, 18, 7, navy),
    box(h, 328, 10, 44, 15, red),
    label(h, "VIVO", 350, 18, 7, ice),
  )
const shot = (h: Video.H, t: number) => {
  const x = 45 + 103 * ease(t / 2.28)
  const follow = Math.max(0, t - 2.7)
  return h.group
    .geometry(screen)
    .children(
      field(h, t),
      shadow(h, x, 191, 77),
      at(h, x, 137 - 3 * Math.abs(sin(t * 13)) * (1 - ease(t - 1.2))).children(striker(h, t)),
      shadow(h, 201 + follow * 194, 193, 38),
      ball(h, 201 + follow * 194, 175 - follow * 135 - 60 * follow * follow, 16, follow * 10),
      scoreBug(h, t),
    )
}
// The camera catches up with the ball as the skyline gives way to space.
const skybox = Pixels.source("Angulo/Sky", {
  params: Schema.Struct({ altitude: Schema.Finite }),
  sksl: `
  uniform float2 canvasSize;
  uniform float altitude;
  half4 main(float2 p){
    float2 q=p/canvasSize;
    float f=clamp(q.y*.72+.28-altitude,0.,1.);
    float3 c=mix(float3(.053,.029,.18),float3(.148,.089,.57),smoothstep(0.,.39,f));
    c=mix(c,float3(.85,.21,.65),smoothstep(.39,.76,f));
    c=mix(c,float3(1.,.65,.27),smoothstep(.76,1.,f));
    return half4(half3(c),1.);
  }`,
})
const stars = (h: Video.H, t: number) =>
  h.instances
    .placements(
      many(330, (i) => ({
        x: ((430 * random(31, i) + 860 - t * (18 + random(9, i) * 14)) % 430) - 20,
        y: random(32, i) * 216,
        scale: 0.38 + random(33, i) ** 6 * 1.3,
        opacity: 0.62 + 0.37 * sin(t * 6 + i),
        tint: i % 3 === 0 ? sky : ice,
      })),
    )
    .children(shape(h, "M2 0L2.6 1.5L4 2L2.6 2.6L2 4L1.4 2.6L0 2L1.4 1.5Z", "white").geometry({ width: 4, height: 4 }))
const comet = (h: Video.H, t: number, x: number, y: number, r: number, turn: number) =>
  at(h, x, y, r / 20, turn).children(
    shape(h, "M8 -18L-14 -23L-74 -17L-54 -13L-150 -5L-117 -2L-188 4L-48 9L-83 15L-15 23L9 15Z", red),
    shape(h, `M5 -20L-55 -14L-29 -11L${-109 + 12 * cos(t * 42)} -5L-65 1L-144 6L-36 10L-65 16L-9 18L13 12Z`, yellow),
    shape(h, "M2 -14L-76 -7L-47 -3L-101 4L-57 4L-16 14H5Z", ice),
    h.instances
      .placements(
        many(44, (i) => ({
          x: -20 - 165 * ((t * 1.8 + random(41, i)) % 1),
          y: (random(42, i) - 0.5) * 57,
          scale: 0.5 + random(43, i) * 1.6,
          tint: i % 3 === 0 ? ice : yellow,
        })),
      )
      .children(box(h, 0, 0, 5, 1, "white")),
    ball(h, 0, 0, 20, t * 8),
  )
const flight = (h: Video.H, age: number, returning = false) => {
  const t = returning ? 4 - 2.2 * age : age
  const climb = ease(t / 4.1)
  return h.group.geometry(screen).children(
    h.pixels.source(skybox.with({ altitude: climb })).geometry(screen),
    stars(h, t),
    dot(h, 302 - 41 * t, 74 + climb * 242, 45, yellow),
    many(14, (i) =>
      at(
        h,
        ((i * 79 + 1800 - t * (80 + random(15, i) * 70)) % 540) - 115,
        64 + random(16, i) * 112 + t * 51,
        0.5 + random(17, i),
      ).children(
        shape(h, "M0 13H20L29 5H43L48 0H63L70 7H86L92 12H115L120 16H0Z", pink),
        shape(h, "M0 13H20L29 5H45L48 0H63L47 9H30L24 16H0Z", ice),
      ),
    ),
    many(22, (i) => {
      const y = 148 + random(25, i) * 58 + t * 140
      return at(h, ((i * 23 + 1500 - t * 284) % 490) - 70, y).children(
        box(h, 0, 0, 22, 66, navy),
        box(h, 0, 0, 3, 66, violet),
        many(3, (j) => box(h, 7, j * 11 + 4, 10, 3, j === 1 ? yellow : red)),
      )
    }),
    returning
      ? comet(h, age, 68 + age * 116, -42 + age * 155, 64 - age * 23, 52)
      : comet(
          h,
          t,
          131 + 115 * ease(t / 1.5) + 10 * sin(5 * t) + 225 * ease((t - 3.75) / 0.74),
          119 + 13 * sin(6 * t) - 94 * ease((t - 3.75) / 0.72),
          18 + 29 * ease(t / 1.3) - 29 * ease((t - 2) / 2),
          -35 - 12 * sin(t * 2),
        ),
    scoreBug(h, t),
  )
}
const earth = Pixels.source("Angulo/Planet", {
  params: Schema.Struct({ spin: Schema.Finite }),
  sksl: `
  uniform float2 canvasSize;
  uniform float spin;
  float hash(float2 p) { return fract(52.982*fract(dot(p,float2(.06711056,.00583715)))); }
  float noise(float2 p){
    float2 f=smoothstep(float2(0.),float2(1.),fract(p));
    float2 i=floor(p);
    return mix(mix(hash(i),hash(i+float2(1,0)),f.x),mix(hash(i+float2(0,1)),hash(i+1.),f.x),f.y);
  }
  half4 main(float2 p){
    float2 uv=p/canvasSize*2.-1.;
    float d=dot(uv,uv);
    if(d>1.)return half4(0.);
    float z=sqrt(1.-d);
    float2 q=float2(atan(uv.x,z)+spin,uv.y)*3.;
    float a=noise(q)+.46*noise(q*3.1)+.15*noise(q*12.);
    float b=noise(q*float2(1.1,4.)+spin)+.38*noise(q*6.5);
    float3 c=a>.94?float3(.08,.81,.48):a>.88?float3(.73,.88,.42):a>.78?float3(.04,.8,.96):float3(.1,.37,.97);
    if(b>1.02||abs(uv.y)>.89)c=float3(.85,.97,1.);
    if(uv.x+uv.y*.35>z*.45)c*=float3(.48,.35,.64);
    if(d>.91)c=float3(.25,.82,1.);
    if(d>.97)c=float3(.71,1.,1.);
    return half4(half3(c),1.);
  }`,
})
const planet = (h: Video.H, x: number, y: number, r: number, t: number) =>
  h.pixels
    .source(earth.with({ spin: t * 0.41 }))
    .geometry({ at: { x, y }, anchor: "center", width: 2 * r, height: 2 * r })
const satellite = (h: Video.H, t: number) =>
  at(h, 326 - 54 * t, 52 + 11 * t, 1.25, -17 + t * 7).children(
    box(h, -24, -1, 48, 2, ice),
    [-1, 1].map((sign) =>
      at(h, sign * 18, 0).children(
        box(h, -10, -6, 20, 12, sky),
        box(h, -9, -5, 18, 10, violet),
        many(3, (i) => box(h, -5 + 5 * i, -5, 1, 10, sky)),
        box(h, -9, 0, 18, 1, sky),
      ),
    ),
    box(h, -6, -8, 12, 16, yellow),
    box(h, -4, -8, 2, 16, ice),
    line(h, "M0 -12V-19", ice),
    dot(h, 0, -19, 2, red),
    shape(h, "M-9 -15Q0 0 9 -15Z", ice),
  )
const orbit = (h: Video.H, t: number) => {
  const a = -2.91 + t * 0.94
  const x = 192 + 149 * cos(a),
    y = 111 + 28 * sin(a) - 42 * cos(a)
  const near = sin(a) > 0
  const dive = ease((t - 5.12) / 0.88)
  const pass = comet(
    h,
    t,
    x + (208 - x) * dive,
    y + (111 - y) * dive,
    12 + 6 * sin(a) + 199 * dive,
    (Math.atan2(28 * cos(a) + 42 * sin(a), -149 * sin(a)) * 180) / PI,
  )
  return h.group
    .geometry(screen)
    .children(
      box(h, 0, 0, 384, 216, "#0c082b"),
      stars(h, t),
      dot(h, 345, 52, 21, "#c997fc"),
      dot(h, 351, 49, 17, "#6653af"),
      dot(h, 340, 62, 4, "#594498"),
      !near && pass,
      planet(h, 192, 111, 83, t),
      satellite(h, t),
      near && pass,
      scoreBug(h, t + 8),
    )
}
const keeper = (h: Video.H, t: number) => {
  const leap = ease((t - 1.18) / 0.81)
  const fall = ease((t - 2.02) / 0.78)
  return at(
    h,
    192 + 78 * leap + 9 * sin(t * 9) * (1 - leap),
    142 - 44 * leap + 65 * fall - 4 * Math.abs(sin(t * 9)) * (1 - leap),
    1,
    leap * 63 + fall * 21,
  ).children(
    line(h, "M-5 6L-11 23L-21 38M5 6L9 21L13 36", navy, 10),
    line(h, "M-20 38L-26 38M13 36L19 36", red, 6),
    line(h, `M-8 -10L-20 ${4 - 42 * leap} M8 -10L25 ${3 - 39 * leap}`, yellow, 9),
    dot(h, -20, 4 - 42 * leap, 6, ice),
    dot(h, 25, 3 - 39 * leap, 6, ice),
    box(h, -12, -13, 24, 26, red),
    label(h, "1", 0, 0, 14, ice),
    dot(h, 0, -23, 12, navy),
    box(h, -9, -25, 18, 12, skin),
    box(h, -7, -24, 4, 4, navy),
    box(h, 4, -24, 4, 4, navy),
    box(h, -2, -18, 5, 3, navy),
  )
}
const goal = (h: Video.H, t: number) => {
  const p = ease((t - 0.96) / 1.04)
  const drop = ease((t - 2.1) / 0.72)
  const net = sin(PI * ease((t - 1.97) / 0.57))
  return h.group.geometry(screen).children(
    field(h, t),
    h.group
      .geometry(screen)
      .style({ opacity: 0.64 })
      .children(
        box(h, 47, 51, 289, 139, navy),
        line(h, many(29, (i) => `M${49 + i * 10} 49 Q${49 + i * 10 + net * 22} 81 ${49 + i * 10} 187`).join(" "), ice),
        line(h, many(14, (i) => `M47 ${52 + i * 10} Q240 ${52 + i * 10 - 24 * net} 335 ${52 + i * 10}`).join(" "), ice),
      ),
    line(h, "M44 190V47H340V190", navy, 9),
    line(h, "M44 190V47H340V190", ice, 6),
    shadow(h, 192 + p * 78, 186, 70),
    keeper(h, t),
    t > 0.28 &&
      t < 1.14 &&
      at(h, 207, 87, 1 + 0.16 * sin(t * 18), 8).children(
        label(h, "?", 1, 2, 21, navy),
        label(h, "?", 0, 0, 21, yellow),
      ),
    t < 2
      ? comet(h, t, 34 + 283 * p, -146 + 212 * p, 13, 36)
      : ball(
          h,
          317 - 24 * drop,
          66 + 106 * drop - 23 * Math.abs(sin((t - 2.1) * 8)) * drop * exp(-2 * (t - 2.1)),
          13,
          16 + drop * 4,
        ),
    scoreBug(h, t + 16),
    t > 2 &&
      h.instances
        .placements(
          many(510, (i) => ({
            x: random(12, i) * 384 + 21 * sin(i + t * 4),
            y: (((t - 2) * 168 + random(82, i) * 350) % 390) - 160,
            rotation: 360 * sin(t * 3 + i),
            tint: i % 3 === 0 ? sky : i % 3 === 1 ? ice : yellow,
          })),
        )
        .children(box(h, 0, 0, 4, 2, "white")),
    t > 2.32 &&
      at(h, 192, 113, 1 + 0.12 * sin((t - 2.23) * tau * 2), -6).children(
        label(h, "GOLAZO", 2, 5, 41, navy),
        label(h, "GOLAZO", 0, 0, 41, yellow),
      ),
  )
}
const end = (h: Video.H, t: number) =>
  h.group
    .geometry(screen)
    .children(
      box(h, 0, 0, 384, 216, navy),
      stars(h, t),
      planet(h, 192, 324 - t * 4, 159, t),
      at(h, 192, 74, 1, -4).children(
        label(h, "CORTE", 0, 5, 47, red),
        label(h, "CORTE", 0, 0, 47, ice),
        label(h, "0.2.0", 0, 46, 17, yellow),
      ),
      ball(h, 40 + 304 * ease(t / 3.75), 180 - 42 * Math.abs(sin(t * PI)), 13, t * 6),
    )
const broadcast = (name: string, picture: (h: Video.H, t: number) => Video.Content) =>
  Video.view({
    name,
    reads: { time: Video.Time },
    view: (h) => {
      const t = h.reads.time.age
      return h.layer
        .geometry(frame)
        .style({ filters: [tube.with({ time: t })] })
        .children(
          h.layer
            .geometry(frame)
            .style({ resolution: 0.2, sampling: "pixelated" })
            .children(at(h, 0, 0, 5).children(picture(h, t))),
        )
    },
  })
const Kick = broadcast("Kick", shot)
const Climb = broadcast("Climb", flight)
const SpacePass = broadcast("SpacePass", orbit)
const Reentry = broadcast("Reentry", (h, t) => flight(h, t, true))
const Net = broadcast("Net", goal)
const End = broadcast("End", end)

// Two pulse channels, triangle bass, noise drums and a whistle.
const chip = Sound.make("Chip", { args: { midi: Schema.Int } }, ({ midi }) => {
  const f = 440 * 2 ** ((midi - 69) / 12)
  return {
    role: "music",
    length: "0.32 seconds",
    render: (t) => {
      const v = t * f
      const wave = midi < 50 ? 4 * Math.abs((v % 1) - 0.5) - 1 : Math.tanh(3 * sin(tau * v) + 0.78) * 0.58 - 0.1
      return wave * ease(t * 340) * (1 - ease((t - 0.09) / 0.21)) * exp(-3 * t)
    },
  }
})
const kick = Sound.synth("Kick", {
  length: "0.5 seconds",
  role: "music",
  render: (t, noise) =>
    (0.73 * sin(tau * (54 * t + 2.1 * (1 - exp(-48 * t)))) + 0.17 * noise() * exp(-65 * t)) *
    exp(-10 * t) *
    ease(t * 540),
})
const clap = Sound.synth("Clap", {
  length: "0.25 seconds",
  role: "music",
  render: (t, noise) => (noise() * 0.86 + sin(1100 * t) * 0.26) * exp(-22 * t),
})
const whistle = Sound.synth("Whistle", {
  length: "0.62 seconds",
  render: (t) => sin(tau * 1360 * t + 1.8 * sin(155 * t)) * 0.44 * ease(t * 66) * (1 - ease((t - 0.31) * 4)),
})
const roar = Sound.synth("Terrace", {
  length: "4 seconds",
  render: (t, noise) =>
    (0.58 * noise() + 0.13 * sin(1350 * t + sin(20 * t) * 3) + 0.09 * sin(1788 * t + sin(9 * t) * 7)) *
    ease(t * 6) *
    (1 - ease((t - 2) * 0.5)),
})
const fly = Sound.synth("Launch", {
  length: "1.5 seconds",
  render: (t, noise) => (noise() * 0.18 + 0.61 * sin(tau * (60 * t + 400 * t * t))) * exp(-3 * t) * ease(t * 180),
})
const cue = (sound: Sound.Sound, at: number, gain: number, pan = 0) =>
  Sound.play(sound, { offset: Duration.seconds(at), gain, pan })
const score = Effect.gen(function* () {
  yield* cue(whistle, 0.06, 0.19)
  yield* cue(roar, 0, 0.12)
  yield* cue(kick, 2.7, 0.95)
  yield* cue(fly, 2.7, 0.52)
  yield* cue(fly, 14, 0.47)
  yield* cue(chip({ midi: 69 }), 16.28, 0.18)
  yield* cue(chip({ midi: 76 }), 16.41, 0.18)
  yield* cue(fly, 17.42, 0.22)
  yield* cue(roar, 17.96, 0.34)
  yield* cue(roar, 18.12, 0.23, -0.77)
  yield* cue(whistle, 19.25, 0.16)
  yield* cue(whistle, 19.65, 0.18)
  const verse = [64, 67, 71, 76, 74, 71, 67, 71, 62, 66, 69, 74, 78, 74, 69, 66]
  const chorus = [76, 71, 76, 79, 83, 81, 79, 76, 74, 78, 74, 69, 71, 74, 78, 81]
  for (let i = 0; i < 190; i++) {
    const time = i / 8
    const note = (time < 8 ? verse : chorus)[i % 16]
    if (note === undefined || (time >= 16 && time < 18)) continue
    if (i % 4 === 0) yield* cue(kick, time, 0.53)
    if (i % 8 === 4) yield* cue(clap, time, 0.25, 0.24)
    if (i % 2 === 0) {
      yield* cue(chip({ midi: i % 16 < 8 ? 40 : 38 }), time, 0.32)
    }
    if (time > 2.7 || i % 4 === 0) {
      const tone = chip({ midi: time >= 20 ? 76 - (i % 4) * 3 : note })
      yield* cue(tone, time, i % 3 === 0 ? 0.21 : 0.13, -0.26)
      yield* cue(tone, time + 0.125, 0.056, 0.56)
    }
  }
})
export default Film.make({
  video: { ...frame, fps: 30 },
  defaultFont: face,
  timeline: () =>
    Effect.gen(function* () {
      yield* score
      yield* Film.shot(Kick, { length: yield* Tempo.beats(7) })
      yield* Film.shot(Climb, { length: yield* Tempo.beats(9) })
      yield* Film.shot(SpacePass, { length: yield* Tempo.beats(12) })
      yield* Film.shot(Reentry, { length: yield* Tempo.beats(4) })
      yield* Film.shot(Net, { length: yield* Tempo.beats(8) })
      yield* Film.shot(End, { length: yield* Tempo.beats(8) })
    }),
}).pipe(Film.provide([Tempo.layer({ bpm: 120 })]), Film.entry)
