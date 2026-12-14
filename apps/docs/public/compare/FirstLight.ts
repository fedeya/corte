// First Light • a film for corte. Both edits live here.
// bun run corte render apps/docs/public/compare/FirstLight.ts --input '{"cut":"night"}' --incremental --crf 18 --max-bitrate 12M --loudness -14 --output out/light.mp4
// Save the first MP4, then repeat without --input to make the director's cut.
import { Captions, Film, GoogleFonts, Moment, Sound, Space, Speech, Video } from "corte-video"
import { Futz } from "corte-video/kit"
import { Effect, Schema } from "effect"

const g = Space.tags
const h = Video.tags
const size = { width: 1920, height: 816 }
type V = Space.Vec3
const { sin, cos, exp, PI, floor, sqrt, abs } = Math
const tau = PI * 2
const many = <T>(n: number, fn: (i: number) => T) => Array.from({ length: n }, (_, i) => fn(i))
const rand = (i: number) => {
  const x = sin(i * 493.11 + 312.45) * 4531.29
  return x - floor(x)
}
const ease = (v: number, a = 0, b = 1) => {
  const x = Math.max(0, Math.min((v - a) / (b - a), 1))
  return x * x * (3 - 2 * x)
}
const light = (color: string, emission = 4) => ({ color, unlit: true, emission })
const alloy = { color: "#897464", metalness: 0.85, roughness: 0.28 }
const bone = { color: "#e8dcc5", metalness: 0.42, roughness: 0.23 }
const ink = { color: "#081221", metalness: 0.68, roughness: 0.25 }
const box = (position: V, [width, height, depth]: V, radius = 0) =>
  g.box.geometry({ width, height, depth, radius, segments: 3 }).position(position)
const circle = (r: number, radius: number) =>
  Space.tube({
    radius,
    segments: 8,
    closed: true,
    points: many(160, (i): V => [r * cos((tau * i) / 160), r * sin((tau * i) / 160), 0]),
  })
const palette = Schema.Struct({ day: Schema.Finite, time: Schema.Finite, beat: Schema.Finite })
const heat = `let gold=vec3f(1.,.36,.065); let ice=vec3f(.05,.59,1.); let day=params.day;`
// Several octaves of wind shear catch the light along the horizon.
const sky = Space.shader("Cirrus", {
  params: palette,
  surface:
    heat +
    `
 let d=-input.viewDirection;
 let y=max(0.,d.y);
 let haze=exp(-y*5.4);
 let sun=normalize(vec3f(-.36,.17,-1.));
 let halo=length(d-sun);
 var col=mix(mix(vec3f(.0005,.002,.011),vec3f(.026,.16,.37),haze*haze),
   mix(vec3f(.022,.16,.52),vec3f(2.85,1.12,.39),haze),day);
 var q=d.xz/(y+.048)*vec2f(1.,1.9)+vec2f(params.time*.016,0.);
 var clouds=0.;
 var amp=.55;
 for(var i=0;i<6;i++){
   let u=floor(q); let a=smoothstep(vec2f(0.),vec2f(1.),fract(q));
   let b=dot(u,vec2f(1.,131.));
   let n=fract(sin((vec4f(0.,1.,131.,132.)+b)*4.122)*1351.);
   clouds+=mix(mix(n.x,n.y,a.x),mix(n.z,n.w,a.x),a.y)*amp;
   amp*=.51;
   q=mat2x2f(.90,-.43,.43,.90)*q*2.06;
 }
 let cloud=smoothstep(.41,.83,clouds)*smoothstep(.0,.14,y);
 col=mix(col,mix(vec3f(.008,.03,.058),mix(vec3f(.52,.34,.32),vec3f(4.,2.,.87),haze),day),cloud);
 let star=d.xy*490.;
 let speck=fract(sin(dot(floor(star),vec2f(2.225,57.119)))*2761.);
 col+=vec3f(1.25)*step(.993,speck)*(1.-day)*exp(-length(fract(star)-.5)*10.);
 col+=day*vec3f(1.,.56,.24)*(3.9*exp(-halo*4.)+10.*exp(-halo*14.)+24.*(1.-smoothstep(.041,.042,halo)));
 surface.color=col*params.beat;`,
})
// A facade is addressed in metres, so windows line up across the setbacks of a tower.
const glass = Space.shader("Lanterns", {
  params: palette,
  surface:
    heat +
    `
 let p=input.worldPosition; let n=input.worldNormal;
 let r=reflect(-input.viewDirection,n);

 let s=select(p.x,p.z,abs(n.x)>.5);
 let grid=vec2f(s*1.65,p.y*1.28);
 let id=floor(grid);
 let pane=fract(grid);
 let room=fract(sin(dot(id,vec2f(12.525,27.12)))*1011.);
 let block=fract(sin(dot(floor(id/vec2f(5.,2.)),vec2f(4.1,55.47)))*2417.);
 let blind=step(.25,pane.x)*step(.35,pane.y)*step(pane.y,.89);
 let spire=step(.484,abs(input.localPosition.x))*step(.484,abs(input.localPosition.z));
 let strip=step(.88,fract(grid.y/12.));
 let density=.11+.74*step(.53,block);
 let lamp=mix(ice,gold,step(.49,block))*(.3+room*1.5);
 let sunset=pow(max(.0,dot(r,normalize(vec3f(-.36,.17,-1.)))),18.);
 let graze=pow(1.-abs(dot(n,input.viewDirection)),3.);
 let sheen=.05+.95*pow(.5+.5*sin(19.*r.x+13.*r.z+.3*r.y),8.);
 let night=vec3f(.001,.004,.011)+ice*(.024*graze+.04*sheen+.044*max(.0,r.y));
 let warm=vec3f(1.,.45,.155);
 let dawn=mix(vec3f(.002,.013,.041),vec3f(.042,.19,.36),smoothstep(-.32,.48,r.y))
   +warm*(1.05*sheen+sunset*5.+1.1*graze)*max(.0,-n.x-.42*n.z);
 var c=mix(night,dawn,day)*(.52+.45*blind+.07*room);
 c+=lamp*blind*step(1.-density*.39,room)*(1.-.92*day);
 c+=gold*strip*step(.76,block)*(.7+params.beat*3.)*(1.-day*.87);
 c+=mix(ice,gold,step(.5,sin(p.z*.65)))*spire*(.22+params.beat*1.4)*(1.-day*.92);
 if(n.y>.5){c=mix(vec3f(.008,.019,.034),vec3f(.75,.47,.29),day)*(.4+.6*blind);}
 surface.color=c;`,
})
const lens = Space.post("Veil", {
  params: Schema.Struct({ day: Schema.Finite, mist: Schema.Finite, fade: Schema.Finite }),
  wgsl: `
 let uv=input.screenUV; let depth=depthAt(uv);
 let warmth=params.day;
 let fog=1.-exp(-max(0.,depth.distance-13.)*.0027*params.mist);
 let back=mix(vec3f(.022,.108,.213),vec3f(.74,.35,.21),warmth);
 var c=pixel.rgb;
 if(depth.hit){c=mix(c,back,fog*.91*(1.-smoothstep(300.,395.,depth.distance)));}
 var flare=vec3f(0.);
 for(var i=1;i<14;i++){
   let j=f32(i);let d=vec2f(.00032*j*j,0.);
   flare+=(max(colorAt(uv+d).rgb-2.,vec3f(0.))+max(colorAt(uv-d).rgb-2.,vec3f(0.)))*(.009/(1.+.034*j*j));
 }
 let vignette=1.-.59*smoothstep(.18,.817,length(uv-.5));
 pixel=vec4f((c+flare)*vignette*params.fade,1.);`,
})
// A six-lane boulevard beneath the railway. Paint, seams and contact shadows stay
// fixed in world space while the traffic moves in opposite directions.
const street = Space.shader("Boulevard", {
  params: palette,
  surface:
    heat +
    `
  let p=input.worldPosition;
  let x=abs(p.x);
  let z=p.z;
  let seed=fract(sin(dot(floor(p.xz*8.),vec2f(71.2,128.4)))*2193.);
  let paving=fract(sin(dot(floor(p.xz/vec2f(3.,6.)),vec2f(2.33,25.6)))*322.);
  let joint=step(.038,fract(p.x/3.))*step(.018,fract(z/6.));
  let asphalt=mix(vec3f(.003,.006,.013),vec3f(.049,.068,.092),day);
  let lane=1.-smoothstep(.025,.09,abs(fract((x-4.)/3.)-.5)*3.);
  let dashes=lane*step(.57,fract(z/5.))*step(5.,x)*step(x,11.);
  let median=1.-smoothstep(.035,.10,abs(x-4.25));
  let shoulder=1.-smoothstep(.03,.075,abs(x-13.));
  let glow=exp(-abs(x-12.9)*.75)*(.38+.62*pow(.5+.5*cos(.5712*(z+182.)),5.));
  let stripe=exp(-abs(x-5.)*.93);
  var c=asphalt*(.69+.25*seed+.23*paving)*(.83+.17*joint);
  c+=vec3f(.36,.39,.43)*(dashes+shoulder)+gold*median;
  c+=ice*glow*(.16+.14*params.beat)+gold*stripe*.095;
  c*=.44+.56*smoothstep(3.6,5.5,x);
  if (x>13.5) {
    c=mix(vec3f(.009,.015,.022),vec3f(.31,.265,.235),day)*(.72+.24*paving)*(.3+.7*joint);
  }
  let horizon=mix(vec3f(.02,.095,.2),vec3f(.74,.35,.21),day);
  surface.color=mix(c,horizon,smoothstep(175.,260.,abs(z)));`,
})
const precinct = g.group(
  box([0, 0.12, 0], [1.05, 0.4, 482], 0.04).material(ink),
  box([0, 0.36, 0], [0.72, 0.08, 482]).material(light("#85efff", 2)),
  box([4, 0.32, 0], [0.47, 0.75, 482]).material(alloy),
  box([4, 0.71, 0], [0.19, 0.09, 482]).material(light("#ffbd66", 2.6)),
  g.instances
    .placements(many(39, (i) => ({ position: [0.1, 0, 12 * i - 228] as const })))
    .children(
      box([2.1, 0.36, 0], [3.1, 0.62, 10.7]).material(ink),
      box([2.1, 0.69, 0], [3, 0.05, 9.9]).material(alloy),
      box([2.1, 0.74, 0], [2.6, 0.04, 0.095]).material(light("#ffbe58", 3)),
    ),
)
const carriage = g.group(
  box([0, 0.32, 0], [1.52, 0.44, 3.72], 0.14).material(ink),
  box([0, 0.58, 0.14], [1.44, 0.35, 2.3], 0.17).material(alloy),
  box([0, 0.67, 0.14], [1.31, 0.26, 1.66], 0.11).material(ink),
  box([0, 0.4, 1.85], [1.29, 0.092, 0.076]).material(light("#ff3e14", 12)),
  ...[-1, 1].map((s) => box([s * 0.51, 0.4, -1.85], [0.39, 0.12, 0.08]).material(light("#b4eeff", 11))),
  box([0, 0.031, 0], [1.73, 0.05, 3.92]).material({ color: "#05080e", unlit: true }),
)
const traffic = (time: number) =>
  g.instances
    .placements(
      many(84, (i) => {
        const direction = i < 42 ? 1 : -1
        const lane = i % 3
        const stretch = 30 * 14
        const offset = floor((i % 42) / 3) * 30 + rand(i + 407) * 13 + lane * 9
        const z = stretch / 2 - ((offset + time * (23 - 3 * lane)) % stretch)
        return {
          position: [direction * (5.85 + lane * 2.76), 0, z * direction] as const,
          rotation: [0, direction === 1 ? 0 : 180, 0] as const,
        }
      }),
    )
    .children(carriage)
const boulevard = (params: typeof palette.Type) =>
  g.group(
    g.plane.scale(860).rotation([-90, 0, 0]).material({ unlit: true }).material(street.with(params)),
    precinct.position([13.5, 0, 0]),
    precinct.rotation([0, 180, 0]).position([-13.5, 0, 0]),
    traffic(params.time),
  )
const blocks: Array<Space.Instance> = []
const needles: Array<Space.Instance> = []
for (const side of [-1, 1]) {
  for (let i = 0; i < 340; i++) {
    const row = i % 10
    const k = i + side * 400
    const x = side * (24 + row * 13 + rand(k) * 4)
    const z = -238 + floor(i / 10) * 14 + rand(k + 1) * 4
    const height = 5 + (16 + row * 9) * rand(k + 27) ** 2 + 8 * rand(k + 88)
    const width = 5 + rand(k + 10) * 6
    const deep = 6 + rand(k + 12) * 5
    if (z > -2 && z < 144 && row > 1 && height > 44 && side < 0) continue
    // Low arcades flank the ring so the camera can swing above them.
    blocks.push({ position: [x, 1.1, z], scale: [width + 1.35, 3.1, deep + 1] })
    if (abs(z + 50) < 42 && row < 2) {
      blocks.push({ position: [x, 2, z], scale: [width, 5 + rand(k) * 7, deep] })
      continue
    }
    const tier = (y: number, w: number, d: number, offset = 0) =>
      blocks.push({ position: [x + offset, y / 2 - 1, z], scale: [w, y, d] })
    tier(height, width, deep)
    tier(height + 2, width * 0.82, deep * 0.76)
    tier(height * 1.14, width * 0.36, deep * 0.64, width * 0.15)
    if (rand(k + 34) > 0.49) {
      needles.push({ position: [x + width * 0.15, height * 1.14, z], scale: [0.11, 4 + height * 0.2, 0.11] })
    }
  }
}
for (let i = 0; i < 45; i++) {
  const height = 11 + rand(i + 811) * 29
  blocks.push({ position: [(i - 22) * 7, height / 2, -253 - rand(i) * 14], scale: [6, height, 9] })
}
const ring = circle(24, 0.48)
const line = circle(24, 0.078)
const radial = (n: number) => many(n, (i) => ({ rotation: [0, 0, (360 * i) / n] as const }))
const rim = g.group(
  g.mesh(ring).material(alloy),
  g.mesh(line).scale(1.03).material(light("#ffd683", 9)),
  g.mesh(line).scale(0.98).material(light("#ffa651", 6)),
  g.instances.placements(radial(120)).children(box([0, 24, 0], [0.15, 1.8, 1.25]).material(alloy)),
  g.instances.placements(radial(24)).children(box([0, 24, 0], [0.11, 2.25, 1.36]).material(light("#ffe09c", 5))),
)
const latitude = circle(18, 0.034)
const meridians = many(9, (i) =>
  g
    .mesh(latitude)
    .rotation([0, i * 20, 0])
    .material(light("#ffb462", 3)),
)
const halo = (t: number, beat: number, open: number, ignition = 0) =>
  g
    .group(
      rim.rotation([0, 0, t * 3]),
      g
        .group(...meridians)
        .scale([0.53, 0.53, 0.53])
        .rotation([40, t * 10, 25]),
      g
        .mesh(line)
        .scale(0.39)
        .rotation([58, 0, 25 + t * 5])
        .material(light("#ffc968", 8)),
      rim.scale(0.9).rotation([0, 27 * sin(t * 0.29), -t * 7]),
      g
        .mesh(line)
        .scale(1.16)
        .rotation([0, -38 * sin(t * 0.29), t * 5])
        .material(light("#ffa546", 7)),
      g
        .mesh(line)
        .scale(1.19)
        .rotation([0, -38 * sin(t * 0.29), t * 5])
        .material(alloy),
      g.sphere.scale(13).material(ignition ? { ...ink, color: "#ffad43", emission: ignition ** 3 * 14 } : ink),
      g
        .mesh(line)
        .scale(0.284)
        .material(light("#ffbf53", 16 + beat * 11)),
      g.sphere
        .scale(1.2 + beat * 0.4)
        .position([0, 0, 7])
        .material(light("#fff4a4", 24)),
    )
    .scale(open)
    .position([0, 34, -50])
// The express runs down the central boulevard. Its nose is the origin of the travelling shot.
const car = g.group(
  box([0, 0, 0], [2.95, 2.5, 10.6], 0.6).material(bone),
  box([0, 0.2, 0], [3.02, 1.41, 10.64], 0.46).material(ink),
  box([0, -0.66, 0], [2.99, 0.13, 10.6]).material(light("#ff7031", 6)),
  g.instances
    .placements(many(8, (i) => ({ position: [0, 0, i * 1.16 - 4] as const })))
    .children(
      box([0, 0.21, 0], [3.05, 0.7, 0.93], 0.08).material(light("#ffdb91", 2)),
      box([0, 0.21, 0], [3.08, 0.05, 0.99]).material(ink),
    ),
)
const express = g.group(
  g.instances.placements(many(9, (i) => ({ position: [0, 0, 6 + 11 * i] as const }))).children(car),
  g.loft
    .geometry({
      sections: [
        [0, 0.24, -0.42],
        [1, 1, -0.26],
        [3, 1.48, 0],
        [7, 1.5, 0],
      ].map(([z = 0, w = 0, y = 0]) =>
        many(32, (i): V => [w * cos((i * tau) / 32), y + w * 0.814 * sin((i * tau) / 32), z - 4]),
      ),
    })
    .material(bone),
  box([0, 0.43, 0], [2.78, 1.29, 3.8], 0.57).rotation([-15, 0, 0]).material(ink),
  box([0, -0.33, -2.8], [2.26, 0.16, 1.3], 0.064).material(light("#fff4c3", 13)),
)
const viaduct = g.group(
  box([0, 5, 0], [4, 0.96, 490], 0.15).material(ink),
  g.instances
    .placements(many(290, (i) => ({ position: [0, 5.49, i * 1.6 - 230] as const })))
    .children(box([0, 0, 0], [3.27, 0.12, 0.49]).material(alloy)),
  ...[-1, 1].map((s) => box([1.2 * s, 5.56, 0], [0.13, 0.12, 490]).material(bone)),
  ...[-1, 1].map((s) => box([1.86 * s, 5.34, 0], [0.25, 0.12, 490]).material(light("#ffc175", 4))),
  g.instances
    .placements(many(40, (i) => ({ position: [0, 2, i * 12 - 237] as const })))
    .children(box([0, 0, 0], [1.4, 6, 2]).material(alloy), box([0, 2.3, 0], [3.4, 1, 2.3]).material(alloy)),
)
const ribs = (beat: number) =>
  g.instances
    .placements(many(64, (i) => ({ position: [i % 2 === 0 ? -14 : 14, 0, floor(i / 2) * 11 - 182] as const })))
    .children(
      box([0, 5, 0], [0.27, 19, 0.26]).material(alloy),
      box([0, 12, 0], [0.35, 5, 0.35]).material(light("#73deff", 0.85 + beat * 6)),
    )
// A fixed seed keeps the same dust in every cut. The GPU winds it into six filaments,
// then sends the filaments past the lens as the central star ignites.
const stardust = Space.compute("Stardust", {
  params: Schema.Struct({ time: Schema.Finite, open: Schema.Finite, beat: Schema.Finite, ignition: Schema.Finite }),
  outputs: {
    position: { size: 3, bounds: { low: [-180, -180, -70], high: [180, 180, 217] } },
    color: { size: 3 },
    diameter: { size: 1, bounds: { low: [0], high: [0.25] } },
  },
  wgsl: `
 let i=input.index;
 let v=random(i,3u);
 let arm=f32(i%6u)*1.04719755;
 let grain=random(i,2u);
 let spread=pow(random(i,5u),3.);
 let opening=sin(params.open*3.14159265);
 let blast=params.ignition;
 let orbit=7.2+19.*v;
 let a=arm+v*4.6+params.time*(.45-.32*v)+spread*(grain-.5)*2.1;
 let r=(orbit+spread*(random(i,4u)-.5)*16.)*params.open+opening*18.+blast*blast*v*85.;
 let z=sin(2.*a+v*6.)*9.+(random(i,6u)-.5)*29.*spread;
 output.position=vec3f(cos(a)*r,sin(a)*r,(z+opening*34.*cos(a))*params.open+blast*170.*v);
 let glint=pow(random(i,9u),18.);
 output.diameter=(.025+.098*glint)*(.7+params.beat*.61+opening*.62)*params.open;
 output.color=mix(vec3f(.048,.46,1.),vec3f(1.,.49,.095),step(.26,grain))*(.85+glint*9.+blast*3.);`,
})
const sparks = (time: number, open: number, beat: number, ignition = 0) => {
  const dust = stardust.with({ time, open, beat, ignition }, { count: 96_000 })
  return g.points
    .geometry({ positions: dust.position, colors: dust.color, diameters: dust.diameter })
    .position([0, 34, -50])
    .material({ color: "#ffffff", unlit: true })
}
type Camera = {
  eye: V
  aim: V
  fov: number
  bank?: number
  rise?: number
  mist?: number
  open?: number
  fade?: number
  train?: number
  ignition?: number
}
type Path = (u: number) => Camera
const idea: Path = (u) => ({
  eye: [0, 34, 40 - 29 * u],
  aim: [0, 34, -50],
  fov: 42,
  rise: 0,
  open: ease(u, 0.21, 1),
  fade: ease(u, 0, 0.13),
})
const foundations: Path = (u) => ({
  eye: [0, 34 - 20 * u, 11 + 77 * u],
  aim: [0, 34, -50],
  fov: 42,
  bank: 0.24 * sin(u * PI),
  rise: ease(u, 0, 0.84),
})
const dive: Path = (u) => ({
  eye: [-10 + 10 * u, 26 - 17 * u, 88 - 76 * u],
  aim: [1, 16, -55],
  bank: 0.25 * (1 - u),
  fov: 54,
})
const fog: Path = (u) => ({
  eye: [9 + 3 * u, 2.6 + 1.4 * u, 42 - 74 * u],
  aim: [-12, 11 + 18 * u, -50],
  mist: 1 + 2.4 * sin(u * PI),
  fov: 49,
})
const orbit: Path = (u) => ({
  eye: [35 * cos(0.21 + 1.31 * u), 26 + 17 * u, -50 + 35 * sin(0.21 + 1.31 * u)],
  aim: [0, 34, -50],
  bank: -0.19,
  fov: 56,
})
const pulse: Path = (u) => ({ eye: [0, 7 + 9 * u, 142 - 96 * u], aim: [0, 8, -80], fov: 55, train: 110 - 140 * u })
const pass: Path = (u) => ({
  eye: [-7, 5 + 4 * u, 33 - 17 * u],
  aim: [3, 7, 10 - 15 * u],
  bank: -0.14,
  fov: 44,
  train: 98 - 150 * u,
})
const skyline: Path = (u) => ({ eye: [-52 + 64 * u, 68 - 22 * u, 86 + 12 * u], aim: [0, 25, -50], fov: 33 })
const chase: Path = (u) => ({
  eye: [-7 - 4 * u, 9 + 4 * u, 74 - 90 * u],
  aim: [-1, 8 + 8 * u, 56 - 90 * u],
  fov: 47,
  train: 62 - 90 * u,
})
const roof: Path = (u) => ({ eye: [0, 41 + 21 * u, 120 - 79 * u], aim: [-18 * u, 25, -50], bank: -0.12 * u, fov: 36 })
const ascent: Path = (u) => ({
  eye: [0, 10 + 32 * u, -7 - 12 * u],
  aim: [0, 34, -50],
  fov: 65 - 18 * u,
  bank: 1.28 * (1 - u) ** 2,
})
const horizon: Path = (u) => ({
  eye: [2, 32 + 12 * u, 5 + 118 * u],
  aim: [0, 34, -50],
  fov: 48 - 21 * u,
  ignition: ease(u, 0.125, 0.76),
  fade: 1 - ease(u, 0.87, 1),
})
// A wave moves out from the core. Each ribbon of sparks has a different radius and velocity.
const rays = many(240, (i) => ({
  angle: rand(i) * tau,
  radius: 12 + rand(i + 200) * 52,
  travel: rand(i + 740) * 123,
  width: 0.017 + 0.056 * rand(i - 100),
}))
const sunrise = (ignition: number) =>
  g
    .group(
      g.instances
        .placements(
          rays.map(({ angle, radius, travel, width }) => {
            const r = radius * ignition
            const z = travel * ignition * ignition
            return {
              position: [r * cos(angle), r * sin(angle), z] as const,
              scale: [width * ignition, width * ignition, 2 + z * 0.24] as const,
            }
          }),
        )
        .children(g.box.material(light("#ffca68", 9))),
    )
    .position([0, 34, -50])
const world = (camera: Camera, t: number, beat: number, day: number) => {
  const { eye, aim, bank = 0, fov, rise = 1, mist = 1, fade = 1, open = 1, train = -180 - 16 * t } = camera
  const params = { time: t, day, beat }
  const stage = g.world
    .camera({
      position: eye,
      target: aim,
      up: [sin(bank), cos(bank), 0],
      projection: { kind: "perspective", near: 0.08, far: 890, fov },
    })
    .environment({
      sky: {
        kind: "gradient",
        zenith: day ? "#96e1ff" : "#558ebd",
        horizon: day ? "#ffcb81" : "#8cc7f8",
        ground: "#132631",
        shown: false,
      },
      light: { direction: [-0.36, 0.22, -1], color: day ? "#ffe0a0" : "#ffb972", ambient: day ? 0.56 : 0.25 },
      background: "#000105",
      ...(mist > 1
        ? { fog: { near: 8, far: 560 / (mist - 1), color: "#184270", scatter: { strength: 0.08, forward: 0.16 } } }
        : {}),
      bloom: { strength: 0.28, threshold: 1.24, radius: 28 },
      tone: "agx",
      exposure: -0.35,
    })
    .post(lens.with({ day, mist: mist * rise, fade }))
  const city = g
    .group(
      g.instances.placements(blocks).children(g.box.material({ unlit: true }).material(glass.with(params))),
      g.instances.placements(needles).children(g.box.material(light("#ffbe79", 2 + beat * 6))),
      viaduct.position([-2.7, 0, 0]),
      viaduct.position([2.7, 0, 0]),
      ribs(beat),
      express.position([-2.7, 6.92, train]),
      boulevard(params),
    )
    .position([0, -146 * (1 - rise), 0])
  return h
    .space(
      stage.children(
        ...(rise > 0
          ? [
              g.sphere
                .position(eye)
                .scale(1260)
                .shadow(false)
                .material({ doubleSided: true, unlit: true })
                .material(sky.with({ ...params, beat: ease(rise, 0, 0.32) })),
              city,
            ]
          : []),
        halo(t, beat, Math.max(0.0001, open), camera.ignition),
        ...(camera.ignition ? [sunrise(camera.ignition)] : []),
        sparks(t, Math.max(0.001, open), beat, camera.ignition),
        ...(open < 1
          ? [
              g.sphere
                .scale((1.2 + beat * 0.4) * (1 - 0.85 * open))
                .position([0, 34, -43])
                .material(light("#fff4b6", 24)),
            ]
          : []),
      ),
    )
    .geometry(size)
}
const openingBeats = 8
const cameraView = (name: string, path: Path) =>
  Video.view({
    name,
    props: Schema.Struct({ day: Schema.Finite, period: Schema.Finite }),
    reads: { time: Video.Time },
    view: (view) => {
      const { age, remaining } = view.reads.time
      return world(
        path(age / (age + remaining)),
        path === foundations ? age + openingBeats * view.props.period : age,
        exp(-9 * (age % view.props.period)),
        view.props.day,
      )
    },
  })
const shots = {
  Idea: cameraView("Idea", idea),
  Build: cameraView("Build", foundations),
  Dive: cameraView("Dive", dive),
  Mist: cameraView("Mist", fog),
  Orbit: cameraView("Orbit", orbit),
  Pulse: cameraView("Pulse", pulse),
  Pass: cameraView("Pass", pass),
  Skyline: cameraView("Skyline", skyline),
  Rail: cameraView("Rail", chase),
  Roof: cameraView("Roof", roof),
  Rise: cameraView("Rise", ascent),
  Horizon: cameraView("Horizon", horizon),
}
const Cut = Schema.Literals(["night", "dawn"])
// The note is part of the film. These three cues also trigger the three relay clicks.
const display = GoogleFonts.Barlow_Condensed({ weight: 700 })
const mono = GoogleFonts.IBM_Plex_Mono({ weight: 600 })
const sans = GoogleFonts.Inter({ weight: 600 })
const relay = [1.25, 1.875, 2.5]
const card = (line: string, y: number, fontSize: number, fill: string, font = display, x = 0, opacity = 1) =>
  h.group
    .geometry({ at: { x, y: y - 20 }, width: size.width, height: 220 })
    .style({ opacity })
    .children(h.label.geometry({ align: "center" }).style({ font, fontSize, fill }).children(line))
const Note = Video.view({
  name: "Note",
  props: Schema.Struct({ dawn: Schema.Boolean }),
  reads: { time: Video.Time },
  view: (view) => {
    const { age, remaining } = view.reads.time
    const dawn = view.props.dawn
    const notes = dawn ? ["SUNRISE.", "TRAIN FIRST.", "FASTER."] : ["MIDNIGHT.", "ROOFTOPS FIRST.", "LET IT BREATHE."]
    return h.group.style({ fill: "#040914" }).children(
      card("D I R E C T O R ’ S   N O T E", 46, 28, "#94c4d9", mono),
      ...notes.map((word, i) => {
        const reveal = ease(age, relay[i] ?? 0, (relay[i] ?? 0) + 0.2)
        return card(
          word,
          161 + i * 139 + 22 * (1 - reveal),
          148,
          i === 1 ? "#ffbf6c" : "#fff5e7",
          display,
          0,
          reveal * ease(remaining, 0, 0.24),
        )
      }),
      h.rect
        .geometry({ at: { x: 640, y: 658 }, height: 3, width: (640 * age) / (age + remaining) })
        .style({ fill: "#ffbd66" }),
    )
  },
})
// Film supplies the words and cue times from Voice.say, even across a camera cut.
const Subtitle = Video.view({
  name: "Subtitle",
  props: Captions.Cue,
  reads: { time: Video.Time },
  view: (view) => {
    const { age, remaining } = view.reads.time
    const enter = ease(age, 0, 0.11)
    return h.group
      .overlap({ padding: { bottom: 58 }, align: { x: "center", y: "end" } })
      .style({ opacity: enter * ease(remaining, 0, 0.12), translate: { x: 0, y: 6 * (1 - enter) } })
      .children(
        h.group
          .overlap({ padding: { x: 26, y: 10 } })
          .style({ fill: "#020710", fillOpacity: 0.77, radius: 12 })
          .children(
            h.label.style({ font: sans, fontSize: 58, fill: "#fff9ec", textAlign: "center" }).children(view.props.text),
          ),
      )
  },
})
const logo = GoogleFonts.Limelight()
const Brand = Video.view({
  name: "Signature",
  reads: { time: Video.Time },
  view: (view) => {
    const { age } = view.reads.time
    return h.group
      .style({ fill: "#02050a" })
      .children(
        card("corte", 221, 168, "#fff7e9", logo, 0, ease(age, 0, 0.34)),
        card(
          "Give your coding agent a film studio.",
          385 + 12 * (1 - ease(age, 0.24, 0.62)),
          49,
          "#ffc476",
          sans,
          0,
          ease(age, 0.24, 0.62),
        ),
      )
  },
})
// A felt mallet, two detuned string choirs and a filtered bass play the same four notes.
// The beat period travels with each take, from the score to the luminous pylons.
const slow = 0.625
const fast = 0.5
const bell = (f: number, t: number) => {
  const p = tau * f * t
  return (
    (sin(p) + 0.34 * sin(2.001 * p) * exp(-2 * t) + 0.18 * sin(4.08 * p) * exp(-3 * t)) *
    exp(-1.8 * t) *
    ease(t, 0, 0.006)
  )
}
const chords = [
  [38, 57, 62, 65, 69],
  [34, 53, 57, 62, 65],
  [41, 53, 60, 65, 69],
  [36, 55, 60, 62, 67],
] as const
const pitch = (n: number) => 440 * 2 ** ((n - 69) / 12)
const score = (name: string, period: number, seconds: number, part: "night" | "revision" | "finale") =>
  Sound.synth(name, {
    length: `${seconds} seconds`,
    role: "music",
    render: (t, noise) => {
      const n = t / period
      const b = floor(n)
      const bar = floor(n / 4)
      const beat = t % period
      const sub = t % (period / 2)
      const local = t % (period * 4)
      const chord = chords[bar % 4] ?? chords[0]
      const [root, ...notes] = chord
      const ending = part === "finale"
      const build = part === "night"
      const energy = build ? ease(t, 5, 23) : 1
      const arrival = ending ? 1 - ease(t, 3, 6) : 1
      const bass = tau * pitch(root) * local
      const attack = ease(local, 0, 0.22) * (1 - ease(local, 3.5 * period, 4 * period))
      const strings = notes.reduce((sum, m) => {
        const p = tau * pitch(m) * local
        return sum + sin(p + 0.22 * sin(p * 2.001)) + 0.54 * sin(p * 1.004) + 0.33 * sin(p * 0.996)
      }, 0)
      const arp = (index: number, age: number) =>
        bell(pitch((notes[[0, 2, 1, 3, 2, 0, 1, 2][index % 8] ?? 0] ?? 62) + 12), age)
      const marimba =
        arp(floor(n * 2), sub) + arp(floor(n * 2) + 7, sub + period / 2) + arp(floor(n * 2) + 6, sub + period)
      const pulse = sin(tau * (45 * beat + 2.25 * (1 - exp(-46 * beat)))) * exp(-9 * beat)
      const clap = b % 4 === 2 ? noise() * exp(-beat * 20) * (0.4 + 0.6 * sin(beat * 82) ** 2) : 0
      const ticking = noise() * exp(-sub * 95) * ease(sub, 0, 0.002) * (floor(n * 2) % 2 ? 0.1 : 0.035)
      const drum =
        (0.68 * pulse + 0.21 * clap + ticking) * ease(beat, 0, 0.003) * (1 - ease(beat, period - 0.03, period))
      const ostinato =
        (0.42 * sin(bass + 0.35 * sin(2 * bass)) + 0.22 * sin(bass * 0.5)) * attack * (0.5 + 0.5 * ease(beat, 0, 0.19))
      const overtone = bell(pitch(notes[bar % 4] ?? 62) * 2, local)
      const swell = build ? ease(t, 1, 12) : 1
      const bed = attack * strings * (0.035 + 0.028 * energy) + ostinato
      return (
        ease(t, 0, 0.015) *
        (1 - ease(t, seconds - 0.58, seconds)) *
        (0.31 * overtone + bed * swell + arrival * (energy * (0.14 * marimba + drum * (build ? ease(t, 13, 25) : 1))))
      )
    },
  })
const flyby = Sound.synth("Magnetic rail", {
  length: "3 seconds",
  points: { nose: "1.25 seconds" },
  role: "ambience",
  render: (t, noise) => {
    const d = t - 1.25
    const r = sqrt(d * d + 0.047)
    const p = tau * (94 * t - 39 * r)
    const clack = (t + 0.033) % 0.18333
    return (
      (ease(t, 0, 0.45) *
        (1 - ease(t, 2.25, 3)) *
        (0.082 * sin(p + 0.55 * sin(p * 2)) +
          0.018 * sin(p * 6.01) +
          0.039 * noise() +
          0.034 * exp(-clack * 48) * noise())) /
      r
    )
  },
})
const wind = Sound.synth("Incoming tide", {
  role: "ambience",
  length: "5 seconds",
  render: (t, noise) => {
    const wave = t / 5
    return (0.16 * sin(180 * t + 7 * t * t) + 0.092 * sin(351 * t + 11 * t * t) + noise() * 0.064) * sin(PI * wave) ** 3
  },
})
const click = Sound.synth("Relay", {
  length: "0.23 seconds",
  role: "ambience",
  render: (t, noise) => (0.7 * noise() + sin(2960 * t)) * exp(-t * 57),
})
const resolve = Sound.synth("First light", {
  length: "4 seconds",
  role: "music",
  render: (t) =>
    (bell(293.66, t) + 0.77 * bell(440, t) + 0.53 * bell(659.25, t) + 0.65 * bell(146.83, t)) * (1 - ease(t, 3, 4)),
})
class Voice extends Speech.Voice<Voice>()("FirstLight/Voice") {}
const seconds = (n: number): `${number} seconds` => `${n} seconds`
const take = (key: keyof typeof shots, beats: number, day = 0, period = slow, line?: string) =>
  Film.shot(
    shots[key],
    Effect.gen(function* () {
      const start = yield* Film.now
      if (key === "Pass" || key === "Rail") yield* Sound.play(flyby, { gain: 0.45 })
      if (key === "Build" || key === "Mist" || key === "Horizon") yield* Sound.play(wind, { gain: 0.27 })
      if (line) {
        yield* Effect.sleep(seconds(period))
        yield* Voice.say(line, { wait: false })
      }
      yield* Film.until(Moment.add(start, seconds(beats * period)))
      return { day, period }
    }),
    { key },
  )
const night = Effect.gen(function* () {
  yield* take("Roof", 8, 0, slow, "Above the rooftops, the last train home.")
  yield* take("Rail", 8)
})
const dawn = Effect.gen(function* () {
  yield* take("Rail", 6, 1, fast, "The first train brings the morning.")
  yield* take("Roof", 6, 1, fast)
  yield* take("Rise", 8, 1, fast)
})
export default Film.make({
  video: { ...size, fps: 24 },
  captions: { view: Subtitle, linger: "250 millis" },
  props: Schema.Struct({ cut: Schema.optional(Cut) }),
  timeline: ({ cut = "dawn" }) =>
    Effect.gen(function* () {
      const revised = cut === "dawn"
      yield* Sound.play(score("Nightfall", slow, 35, "night"), { gain: 0.34 })
      yield* take("Idea", openingBeats, 0, slow, "Every great film starts with an idea.")
      yield* take("Build", 10, 0, slow, "Give it a world.")
      yield* take("Dive", 6)
      yield* take("Mist", 8, 0, slow, "Give it atmosphere.")
      yield* take("Orbit", 8)
      yield* take("Skyline", 8, 0, slow, "Make it feel alive.")
      yield* take("Pulse", 4)
      yield* take("Pass", 4)
      yield* Film.shot(
        Note,
        Effect.gen(function* () {
          const at = yield* Film.now
          for (const cue of relay) yield* Sound.play(click, { offset: seconds(cue), gain: 0.22 })
          yield* Voice.say("Now, imagine it differently.", { wait: false })
          yield* Film.until(Moment.add(at, "5 seconds"))
          return { dawn: revised }
        }),
      )
      yield* Sound.play(score("Departure", revised ? fast : slow, 10, "revision"), { gain: 0.36 })
      yield* revised ? dawn : night
      yield* Sound.play(score("Daybreak", fast, 6, "finale"), { gain: 0.4 })
      yield* take("Horizon", 12, 1, fast, "Not just frames. A film.")
      yield* Sound.play(resolve, { gain: 0.2 })
      yield* Film.shot(Brand, { length: "4 seconds" })
    }).pipe(Futz.underDialogue({ threshold: -38, ratio: 6, release: "240 millis" })),
}).pipe(Film.provide(Voice.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.94 }))), Film.entry)
