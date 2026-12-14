// PERIHELION. Every visible object, including the atmosphere, is drawn by corte.
// The pilots travel down -Z. Work in the lead ship's moving frame so the camera can skim its hull.
// Run corte install speech kokoro, then corte render Perihelion.ts --loudness -14 --output race.mp4.
// Add --input '{"opponent":"hyperframes"}' for the HyperFrames cut.
// The site encodes the same frames for streaming with FFmpeg (-c:v libx264 -preset slow -crf 24
// -pix_fmt yuv420p -movflags +faststart -c:a copy). For subtitles, run corte captions Perihelion.ts
// --output race.vtt and append " line:5%" to each timing line to clear the titles on phones.
import { Film, GoogleFonts, Moment, Scene, Sound, Space, Speech, Video } from "corte-video"
import { Futz } from "corte-video/kit"
import { Effect, Schema } from "effect"

const g = Space.tags
type V = Space.Vec3
const { sin, cos, PI, abs, sign } = Math
const tau = PI * 2
const many = <T>(n: number, fn: (i: number) => T) => Array.from({ length: n }, (_, i) => fn(i))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const ease = (v: number, a = 0, b = 1) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const random = (i: number) => {
  const f = sin(i * 17.31 + 19.075) * 43_758.545
  return f - Math.floor(f)
}
const steel = { color: "#838995", roughness: 0.26, metalness: 0.88 }
const carbon = { color: "#191f26", roughness: 0.39, metalness: 0.54 }
const black = { color: "#060a10", roughness: 0.51, metalness: 0.24 }
const brass = { color: "#e5a050", roughness: 0.27, metalness: 0.7 }
const hot = (color: string, emission = 4) => ({ color, emission, unlit: true })
const plate = (at: V, size: V, radius = 0) =>
  g.box.geometry({ width: size[0], height: size[1], depth: size[2], radius, segments: 3 }).position(at)
const can = (r: number, depth: number, z: number) =>
  g.cylinder.geometry({ radius: r, height: depth, segments: 64 }).rotation([90, 0, 0]).position([0, 0, z])
const arc = (r: number, d: number) =>
  Space.tube({
    radius: d,
    segments: 8,
    closed: true,
    points: many(96, (i): V => [r * cos((i * tau) / 96), r * sin((i * tau) / 96), 0]),
  })
const square = (x: number, p: number) => sign(x) * abs(x) ** p
type Section = readonly [number, number, number, number, number]
const shell = (sections: ReadonlyArray<Section>, p = 0.63) =>
  Space.loft({
    sections: sections.map(([z, x, y, w, h]) =>
      many(44, (i): V => [x + w * square(cos((i * tau) / 44), p), y + h * square(sin((i * tau) / 44), p), z]),
    ),
  })
const body = shell([
  [-3.94, 0, -0.13, 0.006, 0.005],
  [-3.88, 0, -0.13, 0.18, 0.055],
  [-3.63, 0, -0.11, 0.34, 0.11],
  [-2.65, 0, -0.04, 0.49, 0.208],
  [-1.72, 0, 0, 0.61, 0.275],
  [-0.87, 0, 0.035, 0.73, 0.326],
  [0.14, 0, 0.04, 0.81, 0.37],
  [1.35, 0, 0.045, 0.79, 0.345],
  [1.88, 0, 0, 0.66, 0.32],
  [2.03, 0, 0, 0.55, 0.28],
  [2.03, 0, 0, 0.01, 0.01],
])
const canopy = shell(
  [
    [-2.64, 0, 0.15, 0.025, 0.017],
    [-2.45, 0, 0.172, 0.23, 0.081],
    [-1.79, 0, 0.241, 0.39, 0.292],
    [-1.22, 0, 0.3, 0.453, 0.405],
    [-0.83, 0, 0.331, 0.466, 0.426],
    [-0.46, 0, 0.344, 0.452, 0.4],
    [-0.15, 0, 0.32, 0.405, 0.32],
    [0.32, 0, 0.28, 0.34, 0.23],
    [0.7, 0, 0.3, 0.04, 0.065],
  ],
  0.87,
)
const spine = shell([
  [-0.69, 0, 0.31, 0.403, 0.45],
  [-0.56, 0, 0.315, 0.455, 0.459],
  [-0.1, 0, 0.32, 0.478, 0.42],
  [0.55, 0, 0.31, 0.39, 0.315],
  [1.45, 0, 0.3, 0.183, 0.183],
  [1.76, 0, 0.3, 0.01, 0.02],
])
const pontoon = shell([
  [-2.38, 0, -0.06, 0.02, 0.01],
  [-2.26, 0, -0.04, 0.15, 0.085],
  [-1.4, 0, 0.01, 0.236, 0.155],
  [-0.36, 0, 0, 0.345, 0.29],
  [0.45, 0, 0, 0.415, 0.369],
  [1.3, 0, 0, 0.432, 0.403],
  [1.72, 0, 0, 0.416, 0.395],
  [1.77, 0, 0, 0.31, 0.31],
])
const wing = shell(
  [
    [-2.18, 0.45, -0.08, 0.014, 0.01],
    [-1.1, 0.84, -0.08, 0.45, 0.09],
    [0.72, 1.79, -0.05, 1.29, 0.133],
    [1.23, 2.16, -0.04, 1.58, 0.112],
    [1.74, 2.475, -0.04, 1.84, 0.083],
    [1.98, 2.82, -0.03, 1.49, 0.043],
    [2.03, 3.94, 0, 0.36, 0.006],
  ],
  0.48,
)
const fin = shell(
  [
    [-0.25, 0, 0, 0.032, 0.012],
    [0.43, 0, 0.21, 0.077, 0.24],
    [1.96, 0, 0.78, 0.071, 0.81],
    [2.39, 0, 1.16, 0.05, 0.47],
    [2.54, 0, 1.56, 0.018, 0.086],
  ],
  0.48,
)
const exhaust = arc(0.312, 0.019)
const ribs = Space.combine(
  many(32, (i) => ({
    mesh: Space.box({ width: 0.05, height: 0.055, depth: 0.29, radius: 0.009 }),
    position: [0.343 * sin((i * tau) / 32), 0.343 * cos((i * tau) / 32), 1.94],
    rotation: [0, 0, (-360 * i) / 32],
  })),
)
const scoop = shell(
  [
    [-1.581, 0, 0, 0.235, 0.235],
    [-1.58, 0, 0, 0.262, 0.262],
    [-1.54, 0, 0, 0.285, 0.285],
    [-1.32, 0, 0, 0.297, 0.297],
    [-0.82, 0, 0, 0.28, 0.28],
  ],
  1,
)
const blades = Space.combine(
  many(19, (i) => ({
    mesh: Space.box({ width: 0.033, height: 0.22, depth: 0.05 }),
    position: [0.177 * sin((i * tau) / 19), 0.177 * cos((i * tau) / 19), -1.47],
    rotation: [0, 18, (-360 * i) / 19 + 24],
  })),
)
// Racing lacquer, panel joints, heat vents and contrasting livery in object coordinates.
const enamel = Space.shader("Enamel", {
  params: Schema.Struct({ stripe: Schema.String, wing: Schema.Finite }),
  surface: `
  let p=input.localPosition;
  let x=abs(p.x);
  let onWing=params.wing>.5;
  let s=select(p.z+0.37*x,x-.45*p.z,onWing);
  let flash=select(s>1.1||s< -3.25||abs(s+.14)<.074,s>2.28||abs(s-1.98)<.057,onWing);
  let seam=abs(fract(s*1.3)-.5);
  let edge=pow(1.-abs(dot(input.viewDirection,surface.normal)),3.);
  var paint=mix(surface.color,params.stripe,select(0.,1.,flash));
  if(onWing&&p.z>1.42&&x<3.46){paint=vec3f(.015,.022,.033);}
  if(onWing&&p.z>1.55&&p.z<1.62&&x>1.95){paint=params.stripe;}
  if(onWing&&p.z>1.15&&p.z<1.82&&s>2.55&&s<3.10&&fract(s*13.)>.56){paint=vec3f(.05,.035,.024);}
  let line=1.-smoothstep(.001,.012,seam);
  let rivet=select(.0,.63,abs(seam-.033)<.009 && abs(fract((p.y+p.x)*9.)-.5)<.08);
  let slit=select(.0,.8, !onWing&&p.z>.44&&p.z<1.04&&fract(p.z*13.)>.36&&p.y>.18);
  let hash=fract(sin(dot(floor(p*780.),vec3f(19.2,4.56,7.9)))*1151.);
  surface.color=paint*(.966+.068*hash)*(1.-max(max(.73*line,rivet),slit));
  surface.roughness+=.058*hash;
  let r=reflect(-input.viewDirection,surface.normal);
  let band=exp(-abs(r.y+.3*r.x-.25)*54.);
  surface.emission+=vec3f(.45,.68,1.)*(edge*.12+band*.46);
  surface.emission+=vec3f(1.,.54,.22)*max(.0,r.x)*edge*.35;
 `,
})
const visor = Space.shader("Visor", {
  params: Schema.Struct({ t: Schema.Finite }),
  surface: `
  let r=reflect(-input.viewDirection,surface.normal);
  let horizon=r.y+.35*r.x-.08;
  let e=pow(1.-abs(dot(input.viewDirection,surface.normal)),2.);
  surface.emission=vec3f(.15,.31,.51)*e+vec3f(1.,.34,.13)*exp(-11.*abs(horizon))*.83;
  surface.emission+=vec3f(1.,.88,.6)*pow(max(0.,dot(r,normalize(vec3f(.48,.2,-1.)))),90.)*3.;
  surface.emission+=vec3f(.25,.53,.75)*pow(max(.0,cos(24.*r.z+params.t*6.)),48.)*.38;
 `,
})
const plume = Space.shader("Ion", {
  params: Schema.Struct({ t: Schema.Finite, hue: Schema.String }),
  composite: {
    alpha: "blend",
    wgsl: `
  let q=input.localPosition.z+.5;
  let facing=abs(dot(input.worldNormal,input.viewDirection));
  let f=max(.001,facing)*max(.0,1.-q);
  let core=pow(f,4.);
  let diamonds=pow(abs(sin(q*38.+.24*sin(49.*params.t))),12.);
  pixel=vec4f(params.hue*(3.5+3.*diamonds)+vec3f(6.*core),min(.84,f*f*1.5));`,
  },
})
const craft = (t: number, ice: boolean, boost: number, teal = false) => {
  const stripe = ice ? (teal ? "#adff4b" : "#03c7ff") : "#ff3709"
  const color = ice ? (teal ? "#039675" : "#164abe") : "#f1e9dc"
  const heat = ice ? (teal ? "#04ffbb" : "#00bfff") : "#ff5715"
  const paint = { color, metalness: 0.47, roughness: 0.19, coat: { strength: 1, roughness: 0.13 } }
  const skin = (mesh: Space.Mesh, isWing = false) =>
    g
      .mesh(mesh)
      .material(paint)
      .material(enamel.with({ stripe, wing: isWing ? 1 : 0 }))
  const drive = g.group(
    skin(pontoon),
    g.mesh(scoop).material(steel),
    can(0.237, 0.05, -1.43).material(black),
    g
      .mesh(blades)
      .material(steel)
      .rotation([0, 0, t * 1700]),
    can(0.096, 0.22, -1.51).material(brass),
    can(0.366, 0.36, 1.89).material(black),
    g.mesh(ribs).material(steel),
    can(0.375, 0.042, 1.845).material(brass),
    can(0.34, 0.09, 2.058).material(carbon),
    g.mesh(exhaust).position([0, 0, 2.108]).material(hot(heat, 7)),
    can(0.271, 0.02, 2.11).material(hot(heat, 9)),
    can(0.203, 0.026, 2.12).material(hot("#fff0bc", 10)),
    g.box.geometry({ width: 0.084, height: 0.014, depth: 1.76 }).position([0, 0.39, 0.9]).material(carbon),
    ...many(6, (i) => plate([0, 0.409, 0.96 + i * 0.12], [0.25, 0.027, 0.04]).material(carbon)),
    g.sphere
      .position([0, 0, 2.13 + boost * 0.36])
      .scale([0.39, 0.39, boost])
      .material({ color: heat, unlit: true })
      .material(plume.with({ t, hue: heat })),
  )
  return g.group(
    skin(body),
    g.mesh(canopy).scale([1.045, 1.02, 1.025]).position([0, -0.042, 0]).material(carbon),
    g
      .mesh(canopy)
      .material({ color: "#070e16", metalness: 0.83, roughness: 0.075, coat: { roughness: 0.055 } })
      .material(visor.with({ t })),
    skin(spine),
    ...[-1, 1].map((side) =>
      g
        .group(
          skin(wing, true),
          drive.position([1.278, 0.115, 0.095]),
          g
            .mesh(fin)
            .rotation([0, 0, -31])
            .position([1.313, 0.17, 0.034])
            .material({ ...paint, color: stripe })
            .material(enamel.with({ stripe: carbon.color, wing: 0 })),
          plate([0.695, 0.015, 0.56], [0.22, 0.235, 2.3], 0.058).material(carbon),
          plate([0.69, 0.15, 0.66], [0.096, 0.023, 1.54]).material(hot("#8fffff", 2)),
          plate([3.995, 0.013, 1.745], [0.59, 0.095, 0.06], 0.028).material(hot(heat, 5)),
          plate([0.336, 0.008, -3.24], [0.065, 0.087, 0.72], 0.032).material(hot("#c1f7ff", 5)),
          ...many(7, (i) =>
            plate([0.58, 0.194, 0.43 + i * 0.13], [0.285, 0.066, 0.056], 0.013)
              .rotation([0, -12, -24])
              .material(steel),
          ),
        )
        .scale([side, 1, 1]),
    ),
    plate([0, 0.006, 1.863], [1.24, 0.49, 0.454], 0.082).material(black),
    ...many(6, (i) => plate([0, -0.159 + i * 0.067, 2.101], [0.99, 0.019, 0.024]).material(hot(heat, 1.7))),
  )
}

// The sky dome carries a ray/sphere intersection, a thin scattering layer and a
// rotating cloud field. It follows the viewing ray and stays far behind the gates.
const atmosphere = Space.shader("OrbitalDawn", {
  params: Schema.Struct({ t: Schema.Finite, tilt: Schema.Finite }),
  surface: `
   let d=-input.viewDirection;
   let north=normalize(vec3f(params.tilt,1.,0.));
   let center=-north;
   let sun=normalize(vec3f(-.32,-.255+.32*params.tilt,-1.));
   let v=dot(center,d);
   let disc=dot(sun,d);
   let rim=v-.315;
   let warm=vec3f(1.,.32,.052);
   let cool=vec3f(.055,.30,.91);
   let glow=exp(-length(d-sun)*3.);
   var color=vec3f(.0009,.002,.006)+vec3f(.004,.009,.024)*(.5+.5*d.z);
   var st=vec2f(atan2(d.x,d.z),asin(d.y))*615.;
   for(var i=0;i<3;i++){
     let rnd=fract(sin(dot(floor(st),vec2f(43.13,78.719)))*11568.);
     let peak=exp(-length(fract(st)-.5)*7.);
     color+=select(vec3f(0.),vec3f(.86,.88,1.)*peak*(2.-.32*f32(i)),rnd>.998);
     st=st*.6+14.;
   }
   if(rim>0.){
     let n=normalize(d*(v-sqrt(max(.0,v*v-.315*.315)))-center);
     let light=dot(n,sun);
     let daylight=clamp(light*4.+.7,0.,1.);
     var uv=vec2f(atan2(n.x,n.y),asin(n.z))*vec2f(32.,46.)+vec2f(.09*params.t,0.);
     var cloud=0.;
     var amp=.56;
     for (var i=0;i<9;i++){
       let g=floor(uv);
       let a=smoothstep(vec2f(0.),vec2f(1.),fract(uv));
       let h=fract(sin(dot(g,vec2f(17.,117.))+vec4f(0.,17.,117.,134.))*11293.);
       let value=mix(mix(h.x,h.y,a.x),mix(h.z,h.w,a.x),a.y);
       cloud+=amp*(value-.45);
       amp*=.64;
       uv=mat2x2f(1.66,1.15,-1.15,1.66)*uv+.52*value;
     }
     let ocean=vec3f(.006,.029,.061)+vec3f(.02,.12,.24)*smoothstep(-.18,.21,cloud);
     color=mix(ocean,vec3f(.9,.855,.81),smoothstep(.055,.39,cloud))*(.28+.73*daylight)*(.55+cloud);
     color*=mix(vec3f(.28,.56,.98),vec3f(1.,.96,.89),daylight);
     let city=fract(sin(dot(floor(n.xz*1780.),vec2f(38.,15.)))*1141.);
     color+=warm*pow(city,10.)*smoothstep(.045,.26,cloud)*(1.-daylight)*.33;
     color+=cool*(.035+.14*daylight)*exp(-rim*4.);
     color+=vec3f(1.,.52,.22)*glow*(.066+cloud*.18);
   }
   let air=exp(-abs(rim)*49.);
   color+=mix(cool,vec3f(1.,.42,.15),min(1.,2.65*glow))*(.66*air+1.3*exp(-abs(rim)*245.));
   color+=vec3f(.14,.058,.017)*exp(-abs(d.y-sun.y)*282.-abs(d.x-sun.x)*3.)*smoothstep(.5,.94,disc);
   color+=warm*(.052*glow+3.1*exp(-length(d-sun)*29.));
   color+=vec3f(1.,.83,.58)*min(28.,.00023/max(.000001,1.-disc))*(1.-smoothstep(-.002,.002,rim));
   surface.color=max(color,vec3f(0.));
 `,
})
const optics = Space.post("Anamorphic", {
  params: Schema.Struct({ scan: Schema.Finite }),
  wgsl: `
   let p=input.screenUV;
   // Wipe from the shaded object to contours from the actual depth and normal buffers.
   let sweep=params.scan-p.x;
   if(sweep>-.02&&sweep<.86){
     let z=depthAt(p);
     let n=normalAt(p);
     let dx=vec2f(.001,0.);
     let dy=vec2f(0.,.0023);
     let edge=length(n-normalAt(p+dx))+length(n-normalAt(p+dy));
     let stripe=pow(.5+.5*cos(50.*z.distance),15.);
     let ink=vec3f(.025,.54,1.);
     let glow=vec3f(.58,.96,1.)*smoothstep(.11,.8,edge);
     let fill=ink*(.06+.24*abs(n.y)+.25*stripe);
     var probe=mix(pixel.rgb*.15,fill+glow,1.-smoothstep(15.,21.,z.distance));
     probe+=ink*exp(-min(abs(sweep),abs(sweep-.84))*218.)*4.;
     pixel=vec4f(mix(pixel.rgb,probe,smoothstep(-.02,.01,sweep)*(1.-smoothstep(.83,.86,sweep))),1.);
   }
   var light=vec3f(0.);
   for(var i=1;i<19;i++){
     let j=f32(i);
     let d=vec2f(.000138*j*j,0.);
     light+=(max(colorAt(p+d).rgb-1.,vec3f(0.))+max(colorAt(p-d).rgb-1.,vec3f(0.)))*(.008/(1.+.021*j*j));
   }
   let vignette=1.-smoothstep(.22,.82,length(p-.5))*.52;
   pixel=vec4f((pixel.rgb+light*vec3f(1.,.92,.81))*vignette,1.);
 `,
})
// Bolt a service bay to a rotating race gate. Reuse its geometry across the run.
const collar = arc(12.12, 0.25)
const cable = arc(11.5, 0.063)
const crown = arc(14.42, 0.09)
const bay = g.group(
  plate([0, 13, 0], [1.78, 1.6, 2.38], 0.085).material(carbon),
  plate([0, 12.33, 0], [1.48, 1.01, 1.89], 0.04).material(steel),
  plate([0, 11.83, 0], [1.19, 0.15, 1.72]).material(black),
  plate([0, 11.735, 0], [0.78, 0.04, 1.46]).material(hot("#d1eaff", 2.6)),
  ...[-1, 1].map((side) =>
    g
      .group(
        plate([0, 13, 1.21], [1.55, 1.35, 0.13], 0.047).material(steel),
        plate([0, 13, 1.283], [1.23, 1.04, 0.08]).material(black),
        ...many(4, (j) =>
          plate([-0.44 + j * 0.3, 13, 1.346], [0.091, 0.85, 0.08])
            .rotation([0, 0, 19])
            .material(carbon),
        ),
        plate([0.85, 12.4, 1.1], [0.086, 1.88, 0.76]).material(carbon),
        plate([0, 11.99, 1.08], [1.11, 0.135, 0.25]).material(hot("#ff5022", 4)),
      )
      .rotation([0, side === 1 ? 0 : 180, 0]),
  ),
)
const pylon = g.group(
  plate([0, 16, 0], [1.27, 7, 2.52]).material(carbon),
  plate([0, 18.7, 0], [2.8, 2.6, 2.8], 0.2).material(steel),
  ...[-1, 1].map((s) =>
    g.group(
      plate([s * 1.5, 15.08, 0], [0.36, 4.62, 1.11])
        .rotation([0, 0, s * 26])
        .material(steel),
      plate([s * 0.35, 16, s * 1.3], [0.19, 5.8, 0.15]).material(hot("#ff5113", 3)),
    ),
  ),
)
const radial = (n: number) => many(n, (i) => ({ rotation: [0, 0, (i * 360) / n] as const }))
const gate = g.group(
  g.instances.placements(radial(48)).children(bay),
  g.instances.placements(radial(12)).children(pylon),
  g.mesh(cable).material(hot("#ff5315", 4)),
  g.mesh(crown).material(steel),
  ...[-1, 1].map((s) =>
    g
      .mesh(collar)
      .position([0, 0, s * 1.34])
      .material(carbon),
  ),
)
const service = Space.combine(
  many(152, (i) => {
    const a = (i * tau) / 152
    const r = 14 + random(i) * 2
    return {
      mesh: Space.box({
        width: 0.35 + random(i + 51) * 0.35,
        height: 0.4 + random(i + 76) * 2,
        depth: 3.5 + random(i + 100) * 6,
      }),
      position: [-r * sin(a), r * cos(a), 0],
      rotation: [0, 0, (a * 360) / tau],
    }
  }),
)
const station = (z: number, t: number) =>
  g
    .group(
      g.mesh(service).material(carbon),
      gate.rotation([0, 0, 9 * t]),
      g.instances
        .placements(radial(24))
        .children(
          plate([0, 13.5, -9], [1.3, 0.81, 18.2]).material(carbon),
          plate([0, 13, -9], [0.22, 0.12, 16.2]).material(hot("#74d1ff", 3)),
        ),
    )
    .position([0, 0, z])
const speedLines = (t: number) =>
  g.instances
    .placements(
      many(248, (i) => {
        const a = random(5 * i) * tau,
          r = 6 + random(i * 73) * 26
        return {
          position: [sin(a) * r, cos(a) * r, ((t * 39 + random(i + 47) * 90) % 90) - 60] as const,
          scale: [0.009, 0.009, 0.11 + random(i + 153) * 0.87] as const,
        }
      }),
    )
    .children(g.box.material(hot("#c2eaff", 1.7)))

const size = { width: 1600, height: 680 }
// Block the chase in the orange pilot's frame. A gate passes every beat at full speed.
type Shot = {
  eye: V
  aim: V
  bank: number
  roll: number
  rival: V
  rivalBank: number
  gates?: number
  fov?: number
  scan?: number
}
const fly = (t: number): Shot => {
  if (t < 2.5) {
    const u = ease(t, 0, 2.5)
    const a = mix(-0.46, 0.17, u)
    const r = 10 + 2 * sin(t * 1.7)
    return {
      eye: [r * sin(a), 3.55 - u * 2.8, r * cos(a)],
      aim: [0, u * 0.44, -u * 2],
      bank: 0.29 - 0.41 * u,
      roll: -14 + 35 * u,
      rival: [4 + 2 * u, 1 + 1.3 * sin(2.3 * t), -10 - 7 * u],
      rivalBank: 28 - 66 * u,
      gates: -32 + t * 18,
    }
  }
  if (t < 5) {
    const u = (t - 2.5) / 2.5
    const a = 2.26 + 0.96 * u
    const r = 4.3 + 4.68 * u * u
    return {
      eye: [sin(a) * r, 1.52 + u * r * 0.29, cos(a) * r],
      aim: [0, 0.24, -1.36 + 0.94 * u],
      bank: -0.43 + 0.28 * u,
      roll: 18 - 42 * u,
      rival: [-5, 1.3, 6 + 4 * u],
      rivalBank: 22,
      gates: 13 + 18 * (t - 2.5),
    }
  }
  if (t < 9.5) {
    const u = (t - 5) / 4.5
    const a = 2.46 - 1.68 * u
    const r = 11 - 0.8 * sin(PI * u)
    const pan = -3.21 * ease(u, 0.0, 0.21) * (1 - ease(u, 0.91, 1))
    return {
      eye: [sin(a) * r, 5.3 + 1.5 * sin(PI * u), cos(a) * r],
      aim: [pan * cos(a), 0.1, -pan * sin(a)],
      bank: -0.14 + 0.4 * u,
      roll: -23 + 48 * ease(u, 0.08, 0.93),
      rival: [-8, 1.7, -22 - 18 * u],
      rivalBank: 18,
      scan: -0.08 + 2.1 * ease(u, 0.03, 0.96),
    }
  }
  if (t < 12.5) {
    const u = (t - 9.5) / 3
    const a = 0.24 - 0.73 * u
    const r = 8.2 + 6 * ease(u, 0, 0.8)
    return {
      eye: [r * sin(a), 1.45 + 3.5 * u, r * cos(a)],
      aim: [0, 0.1, -1.4],
      bank: 0.31 - 1.04 * u,
      roll: 25 - 360 * ease(u, 0.16, 0.86) - 53 * u,
      rival: [-5.75 + 2 * u, -1.6 + 5 * u, 3.5 - 17 * u],
      rivalBank: 63 - 105 * u,
      gates: -33 + 36 * (t - 9.5),
      fov: 46,
    }
  }
  if (t < 17.5) {
    const u = (t - 12.5) / 5
    const a = -2.42 + 0.86 * u
    const r = 13 - 1.8 * u
    const pan = -3.21
    return {
      eye: [sin(a) * r, 4.5 + 2.36 * u, cos(a) * r],
      aim: [pan * cos(a), 0.06, -pan * sin(a)],
      bank: 0.17 + 0.075 * sin(t),
      roll: -17 + 42 * u,
      rival: [-3.3 - 0.5 * u, 2.34 + 0.4 * cos(u * tau), 7.8 - 14.8 * u],
      rivalBank: 6 - 21 * u,
    }
  }
  if (t < 19) {
    const u = (t - 17.5) / 1.5
    return {
      eye: [-4.84 + 3.33 * u, 2.32 - 0.82 * u, 1 + 5 * u],
      aim: [-0.84, 0.1, 0.67],
      bank: -0.36 + 0.9 * u,
      roll: 13 - 39 * u,
      rival: [6, -1, -9],
      rivalBank: 32,
      gates: -28 + u * 48,
      fov: 49,
    }
  }
  const u = (t - 19) / 3
  const pull = 1 - Math.exp(-4.9 * u)
  return {
    eye: [-2.55 + 3.4 * pull, 2.34 + 11 * pull, 6.1 + 41 * pull],
    aim: [-13 * pull, 2 * pull, -2],
    bank: -0.26 + 0.38 * pull,
    roll: -18 + 51 * pull,
    rival: [-5 - 5 * pull, 1.6, -5 + 9 * pull],
    rivalBank: 17 - 53 * pull,
  }
}
// Debug views of the same camera and geometry. The sky dome sits beyond the race gates.
const Pass = Schema.Literals(["geometry", "lighting", "depth", "normals", "final"])
const buffers = Space.post("RaceBuffers", {
  params: Schema.Struct({ mode: Schema.Finite }),
  wgsl: `
    let uv=input.screenUV;
    let z=depthAt(uv);
    let normal=normalAt(uv);
    var ink=vec3f(.004,.009,.023);
    if(z.hit && z.distance < 150.){
      let edge=length(normal-normalAt(uv+vec2f(.001,0.)))+length(normal-normalAt(uv+vec2f(0.,.002)));
      let lambert=max(0.,dot(normal,normalize(vec3f(-.55,.72,.52))));
      ink=vec3f(.58,.69,.83)*(.20+lambert)*(1.-.8*smoothstep(.15,.83,edge));
      if(params.mode==1.){
        let near=1.-smoothstep(3.,38.,z.distance);
        ink=mix(vec3f(.012,.042,.24),vec3f(.013,.62,.95),smoothstep(.05,.7,near));
        ink=mix(ink,vec3f(1.8,.62,.18),smoothstep(.75,1.,near));
      }
      if(params.mode==2.){ ink=normal*.5+.5; }
    }
    pixel=vec4f(ink,1.);
  `,
})
const scene = (h: Video.H, t: number, frames: boolean, pass: typeof Pass.Type = "final") => {
  const { eye, aim, bank, roll, rival, rivalBank, gates, fov, scan } = fly(t)
  const burn = 5.4 + 0.36 * sin(54 * t) + 4 * ease(t, 17.5, 19)
  const setup = g.world
    .camera({
      position: eye,
      target: aim,
      up: [sin(bank), cos(bank), 0],
      projection: { kind: "perspective", fov: fov ?? 37, near: 0.08, far: 700 },
    })
    .environment({
      sky: { kind: "gradient", zenith: "#6586b0", horizon: "#ffdab1", ground: "#233153", shown: false },
      light: { direction: [-0.51, 0.45, -0.7], ambient: 0.29, color: "#ffe5c4", shadow: { softness: 0.022 } },
      background: "#000004",
      occlusion: { strength: 1, radius: 0.27 },
      bloom: { strength: pass === "final" ? 0.21 : 0, threshold: 1, radius: 19 },
      tone: "agx",
      exposure: -0.22,
    })
  const stage =
    pass === "final"
      ? setup.post(optics.with({ scan: scan ?? -1 }))
      : pass === "lighting"
        ? setup
        : setup.post(buffers.with({ mode: pass === "depth" ? 1 : pass === "normals" ? 2 : 0 }))
  const world = stage.children(
    g.sphere
      .scale([760, 760, 760])
      .shadow(false)
      .material({ color: "#030307", doubleSided: true, unlit: true })
      .material(atmosphere.with({ t, tilt: 0.24 })),
    craft(t, false, burn).rotation([0, 0, roll]),
    craft(t, true, burn * 1.3, frames)
      .position(rival)
      .rotation([0, 0, rivalBank]),
    ...(gates === undefined ? [] : many(3, (i) => station(gates - 18 * i, t))),
    speedLines(t),
    g.pointLight.position([1.5, 2.8, 1.2]).style({ color: "#b6ddff", intensity: 6, range: 10 }),
    g.pointLight.position([-2, 0.3, -2]).style({ color: "#ffba62", intensity: 4, range: 6 }),
  )
  return h.space(world).geometry(size)
}
// Flight computer type and the race numbers share one margin, clear of the pilots.
const h = Video.tags
const type = GoogleFonts.Barlow_Condensed({ weight: 700 })
const mono = GoogleFonts.IBM_Plex_Mono({ weight: 600 })
const label = (text: string, y: number, fontSize: number, fill: string, font = type) =>
  h.label
    .geometry({ at: { x: 213, y } })
    .style({ font, fontSize, fill })
    .children(text)
const shade = Scene.Paint.Linear({
  from: { x: 0, y: 0 },
  to: { x: "100%", y: 0 },
  stops: [
    { offset: 0, color: "#020714ef" },
    { offset: 0.57, color: "#040819d9" },
    { offset: 1, color: "#02071400" },
  ],
})
const legend = (t: number, start: number, end: number, who: string, line1: string, line2: string, accent: string) => {
  const amount = ease(t, start, start + 0.22) * (1 - ease(t, end - 0.28, end))
  return h.group
    .style({ opacity: amount })
    .children(
      h.rect.geometry({ width: 950, height: size.height }).style({ fill: shade }),
      label(who, 184, 41, accent, mono),
      label(line1, 237, 80, "#ffffff"),
      label(line2, 318, 80, "#ffffff"),
      h.rect
        .geometry({ at: { x: 215, y: 439 }, width: (370 * (t - start)) / (end - start), height: 5 })
        .style({ fill: accent }),
    )
}
const copy = (t: number, frames: boolean) => {
  const orange = "#ff996a"
  if (t >= 2.5 && t < 5) return legend(t, 2.5, 5, "corte / 01", "Sync camera", "and sound", orange)
  if (t >= 5 && t < 9.5) return legend(t, 5, 9.5, "corte / 02", "Inspect the scene", "and mix as JSON", "#80eaff")
  if (t >= 12.5 && t < 16.9) {
    return frames
      ? legend(t, 12.5, 16.9, "HyperFrames Studio", "Adjust keyframes", "by hand", "#7effde")
      : legend(t, 12.5, 16.9, "Remotion Player", "Live previews", "in React", "#83daff")
  }
  if (t >= 19.2) return legend(t, 19.2, 22, "corte 0.2.0", "One file.", "Perihelion.ts", orange)
  return null
}
const Dive = Video.view({
  name: "Perihelion",
  props: Schema.Struct({ frames: Schema.Boolean, pass: Pass }),
  reads: { time: Video.Time },
  view: (view) =>
    h.group(
      scene(view, view.reads.time.age, view.props.frames, view.props.pass),
      copy(view.reads.time.age, view.props.frames),
    ),
})

// 120 BPM. The kick bends down to the sub. A detuned pair hangs over each chord change.
const score = Sound.synth("Escape velocity", {
  length: "22 seconds",
  role: "music",
  render: (t, noise) => {
    const bar = Math.floor(t / 2) % 4
    const hz = bar === 0 ? 55 : bar === 1 ? 43.654 : bar === 2 ? 65.406 : 49
    const beat = t % 0.5
    const note = t % 0.125
    const attack = ease(beat, 0, 0.004)
    const release = (1 - ease(beat, 0.43, 0.5)) * (1 - ease(t, 19, 21.96))
    const drop = 1 - 0.83 * ease(t, 4.8, 5.1) * (1 - ease(t, 8.1, 9.5))
    const kick = sin(tau * (48 * beat + 2.6 * (1 - Math.exp(-41 * beat)))) * Math.exp(-beat * 12)
    const motor = tau * hz * t
    const bass = sin(motor + 0.82 * sin(2 * motor)) * ease(beat, 0.015, 0.16)
    const chord = sin(4 * motor) + sin(4.007 * motor) + sin(6 * motor) + sin(8.008 * motor)
    const pulse = Math.floor(t * 8) % 8
    const arp =
      sin(motor * (pulse % 3 === 0 ? 8 : pulse % 2 === 0 ? 4 : 6)) * ease(note, 0, 0.003) * Math.exp(-note * 29)
    const hat = noise() * Math.exp(-note * 94) * (pulse % 2 === 0 ? 0.044 : 0.083)
    return attack * release * (0.076 * chord + drop * (0.54 * kick + 0.3 * bass + 0.178 * arp + hat))
  },
})
// Integral of a Doppler pitch curve. Align the closest approach with the cut.
const turbine = (closest: number) =>
  Sound.synth("Twin turbine", {
    length: "2 seconds",
    points: { closest: `${closest} millis` },
    role: "ambience",
    render: (t, noise) => {
      const d = t - closest / 1000
      const r = Math.sqrt(d * d + 0.026)
      const phase = tau * (89 * t - 40 * r)
      const roar = sin(phase + 1.2 * sin(phase * 2.02)) + 0.64 * sin(0.5 * phase)
      const whine = sin(6.003 * phase) + sin(6.12 * phase)
      return (ease(t, 0, 0.28) * (1 - ease(t, 1.4, 2)) * (0.064 * roar + 0.014 * whine + 0.039 * noise())) / r
    },
  })
const pass = turbine(860)
const launch = turbine(900)
class Pilot extends Speech.Voice<Pilot>()("Perihelion/Pilot") {}
const script = (frames: boolean) =>
  [
    [0.38, "In corte, one timeline drives the camera and the sound."],
    [5.18, "An agent can inspect the scene and measure the mix."],
    [
      12.45,
      frames
        ? "Want to drag keyframes by hand? Try HyperFrames Studio."
        : "Need a live preview in React? Use Remotion Player.",
    ],
    [18.5, "This entire race? One TypeScript file."],
  ] as const

// For the editing exercise, swap the radio call and let it set the cut.
const Approach = Video.view({
  name: "Approach",
  reads: { time: Video.Time },
  view: (view) =>
    scene(view, 2.5 + (2.45 * view.reads.time.age) / (view.reads.time.age + view.reads.time.remaining), false),
})
const Tunnel = Video.view({
  name: "Tunnel",
  reads: { time: Video.Time },
  view: (view) => scene(view, 9.5 + view.reads.time.age, false),
})
const fps = Moment.FrameRate.make(30)
const Take = Schema.Literals(["short", "long"])
const calls = { short: "Clear to launch.", long: "Gate is open. You are clear to launch." }
const edit = (take: typeof Take.Type) =>
  Effect.gen(function* () {
    yield* Sound.play(score, { gain: 0.34 })
    yield* Film.shot(
      Approach,
      Effect.gen(function* () {
        const call = yield* Pilot.say(calls[take])
        // Open on the first frame boundary after the call.
        yield* Film.until(Moment.fromFrameUnsafe(Moment.toFrame(call.end, fps) + 1, fps))
        return {}
      }),
    )
    yield* Sound.play(launch, { sync: "closest", gain: 0.35 })
    yield* Film.shot(Tunnel, { length: "3 seconds" })
  })
export default Film.make({
  props: Schema.Struct({
    opponent: Schema.optional(Schema.Literals(["remotion", "hyperframes"])),
    pass: Schema.optional(Pass),
    take: Schema.optional(Take),
    duck: Schema.optional(Schema.Boolean),
    stem: Schema.optional(Schema.Literals(["music", "engine", "radio"])),
  }),
  video: { ...size, fps },
  timeline: ({ opponent = "remotion", pass: layer = "final", take, duck = true, stem }) => {
    // Export the isolated audio files for editors using the two silent shots.
    if (stem !== undefined) {
      return Film.shot(
        Tunnel,
        Effect.gen(function* () {
          if (stem === "radio") {
            yield* Pilot.say(calls[take ?? "long"])
          } else {
            yield* Sound.play(stem === "engine" ? launch : score)
            yield* Effect.sleep(stem === "engine" ? "2 seconds" : "6 seconds")
          }
          return {}
        }),
      )
    }
    const lowerBed = Futz.underDialogue({ threshold: -30, ratio: 4, release: "240 millis" })
    if (take !== undefined) return duck ? edit(take).pipe(lowerBed) : edit(take)
    return Effect.gen(function* () {
      const frames = opponent === "hyperframes"
      yield* Sound.play(score, { gain: 0.29 })
      for (const hit of [1.79, 3.78, 9.55, 10.95, 15.88, 18.99]) {
        yield* Sound.play(pass, { offset: `${hit - 0.86} seconds`, gain: 0.35 })
      }
      yield* Film.shot(
        Dive,
        Effect.gen(function* () {
          const start = yield* Film.now
          for (const [at, caption] of script(frames)) {
            yield* Film.until(Moment.add(start, `${at} seconds`))
            const spoken = caption
              .replaceAll("corte", "Cortay")
              .replaceAll("HyperFrames", "Hyper Frames")
              .replaceAll("Remotion", "Re-motion")
            yield* Pilot.say(spoken, { caption, wait: false })
          }
          yield* Film.until(Moment.add(start, "22 seconds"))
          return { frames, pass: layer }
        }),
      )
    }).pipe(lowerBed)
  },
}).pipe(Film.provide(Pilot.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 1.07 }))), Film.entry)
