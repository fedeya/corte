// Materia · a jewellery film in which the jewel looks back.
// bun run corte render examples/materia/Materia.ts --concurrency 4 --loudness -14 --output out/Materia.mp4
import { Assets, Film, Pixels, Sound, Video } from "corte-video"
import { Duration, Effect, Schema } from "effect"

const video = { width: 1920, height: 1080, fps: 30 }
const mark = Assets.font("Limelight", new URL("../cuadro/assets/fonts/Limelight-Regular.ttf", import.meta.url))
const type = Assets.font("Michroma", new URL("../cuadro/assets/fonts/Michroma-Regular.ttf", import.meta.url))

// Shared light tent, atmosphere and lens. Radiance stays linear until the last pass.
const studio = `
uniform float2 canvasSize;
uniform float t;

float2 turn(float2 p, float a) {
  float c=cos(a),s=sin(a);
  return float2(c*p.x-s*p.y, s*p.x+c*p.y);
}
float sat(float x) { return clamp(x,0.,1.); }
float sq(float x) {return x*x;}
float hash(float2 p) {
  float3 q=fract(p.xyx*float3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise2(float2 p) {
  float2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i), hash(i+float2(1.,0.)),f.x),
    mix(hash(i+float2(0.,1.)),hash(i+1.),f.x),f.y);
}
float3 dust(float2 uv,float z) {
  float2 q=turn(uv,.4)*z+float2(.11,.41)*t;
  float2 cell=floor(q);
  float h=hash(cell);
  float d=length(fract(q)-.27-.46*float2(hash(cell+7.),hash(cell-3.)));
  float size=.016+.21*pow(h,8.)/z;
  float pulse=.48+.48*cos(4.*h+t*1.9);
  return float3(1.,.57,.25)*pulse*step(.52,h)*(.017*exp(-10.*d)+
    (.34+sq(1.-h))*(1.-smoothstep(size*.47,size*1.6,d)));
}
float3 air(float2 uv) {
  float2 p=turn(uv,-.38+.06*sin(t));
  float shafts=0.7+0.18*sin(14.*p.x+1.4*t)+.13*sin(21.*p.x-.9*t);
  float3 c=float3(.002,.0008,.0025);
  c+=float3(.19,.068,.026)*shafts*exp(-2.6*length(p-float2(-.6,1.1)));
  c+=float3(.056,.007,.025)*exp(-6.*sq(p.y+.42)-1.5*sq(p.x-.5));
  c+=float3(.074,.021,.006)*exp(-13.*sq(length(uv)-.55));
  return c+dust(uv,8.)+dust(uv,18.);
}
float3 tent(float3 r) {
  r.xz=turn(r.xz,t*.44);
  float3 blaze=float3(1.,.71,.46);
  float3 sky=float3(.022,.012,.018);
  sky+=.74*blaze*exp(-7.*sq(r.y+.55));
  sky+=float3(.75,.87,1.) * (1.1*exp(-23.*sq(r.x+.42)-12.*sq(r.y-.56)));
  sky+=blaze*5.*smoothstep(.27,.31,r.y)*(1.-smoothstep(.37,.49,r.y))*smoothstep(-.65,.63,r.z);
  sky+=float3(1.,.91,.77)*10.*smoothstep(.87,.89,dot(r,normalize(float3(-.4,.9,-.16))));
  sky+=blaze*2.*smoothstep(.92,.98,dot(r,normalize(float3(.7,-.4,.6))));
  sky+=float3(2.,2.5,3.)*exp(-930.*sq(r.x-.21)-3.*sq(r.y+.31))*smoothstep(.4,.55,-r.z);
  sky+=blaze*exp(-580.*sq(r.y+.78))*(.6+.5*sin(r.x*44.));
  sky+=float3(9.,6.,3.)*exp(-500.*sq(r.x+.78)-4.*sq(r.y)) * smoothstep(.1,.4,r.z);
  return sky;
}
half4 finish(float3 col,float2 uv) {
  col*=1.-.46*dot(uv,uv);
  col=col/(.92+col);
  col=pow(max(col,float3(.0)),float3(.54));
  col+=(hash(floor(uv*canvasSize.y)+floor(t*11.))-.5)*.026;
  return half4(half3(col),1.);
}
`

// Four drops merge into a single polished sphere. The same surface is used for the
// silhouette and reflection normals so the highlights follow the narrowing necks.
const Quicksilver = Pixels.source("Materia/Mercury", {
  params: Schema.Struct({ t: Schema.Finite }),
  sksl:
    studio +
    `
float fuse(float a,float b) {
  float k=.31;
  float h=max(k-abs(a-b),0.);
  return min(a,b)-h*h*.25/k;
}
float drop(float3 p) {
  float h=1.-smoothstep(2.4,5.8,t);
  float a=t*.96;
  p.xy=turn(p.xy,-.36*t);
  p.xz=turn(p.xz,-a);
  float radius=1.-.195*h;
  float d=length(p)-radius;
  float ab=1.7*h*(1.+.25*cos(1.8*t));
  float cd=1.68*h*(1.+.26*sin(1.65*t));
  d=fuse(d,length(p-ab*float3(1.,.18,.26))-.43);
  d=fuse(d,length(p+ab*float3(.94,.21,-.3))-.53);
  d=fuse(d,length(p+cd*float3(.22,.66,.72))-.33);
  d=fuse(d,length(p-cd*float3(.14,.74,.62))-.37);
  return d+.045*h*sin(p.x*5.+2.*t)*sin(p.y*4.-t)*sin(p.z*6.);
}
half4 main(float2 px) {
  float2 uv=(px-.5*canvasSize)/canvasSize.y;
  uv.y=-uv.y;
  float zoom=1.63+2.08*smoothstep(.0,2.3,t)-1.31*smoothstep(3.7,6.,t);
  float3 ray=normalize(float3(zoom*uv,-7.));
  float3 eye=float3(0.,0.,7.);
  float dist=4.;
  for(int i=0;i<55;i++){
    float d=drop(eye+ray*dist);
    if(d<.0006||dist>10.)break;
    dist+=d*.87;
  }
  float3 p=eye+ray*dist;
  float3 col=air(uv);
  if(abs(drop(p))<.003){
    float2 e=float2(.001,0.);
    float3 n=normalize(float3(drop(p+e.xyy)-drop(p-e.xyy),drop(p+e.yxy)-drop(p-e.yxy),drop(p+e.yyx)-drop(p-e.yyx)));
    float3 r=reflect(ray,n);
    float edge=1.-sat(dot(n,-ray));
    float3 oil=.54+.45*cos(float3(.1,2.2,4.3)+6.*(n.y+p.z*.6)+t*.76);
    float shadow=sat(.5*drop(p+n*.45)+1.5*drop(p+n*.46));
    float3 gold=float3(1.,.53,.18);
    float3 color=mix(.28+.92*oil,gold,smoothstep(3.05,5.84,t));
    col=tent(r)*color*(.4+.6*shadow)+gold*(.04+.55*edge*edge*edge);
  }
  return finish(col,uv);
}
`,
})
const Mercury = Video.view({
  name: "Mercury",
  reads: { time: Video.Time },
  view: (h) => h.pixels.source(Quicksilver.with({ t: h.reads.time.age })).geometry({ width: "fill", height: "fill" }),
})
// The jeweller's lathe turns latitude and longitude into a diamond cut and a
// beaded gold rim. Rotation around two independent hinges uncovers the eye.
const Jewel = Pixels.source("Materia/Oracle", {
  params: Schema.Struct({ t: Schema.Finite }),
  sksl:
    studio +
    `
float3 enamel(float2 st) {
  float x=st.x*20.0;
  float y=st.y*19.;
  float wire=max(abs(cos(x+y)),abs(cos(x-y)));
  float gold=smoothstep(.948,.993,wire);
  float joint=pow(abs(cos(x+y)*cos(x-y)),29.);
  float inlay=sin(y+x)*sin(y-x);
  float layers=sin(st.x*120.+24.*sin(st.y*5.)+4.*sin(12.*st.y+st.x*12.));
  float rib=smoothstep(.09,.10,st.y)*(1.-smoothstep(.17,.174,st.y));
  float flutes=cos(120.*st.x);
  float trim=exp(-sq((st.y-.061)/.027))+exp(-sq((st.y-.191)/.017));
  float border=1.-smoothstep(.206,.216,st.y);
  float h=mix(.005*gold+.019*joint+.006*inlay+.0003*layers,.013*trim+.0045*rib*flutes,border);
  float belt=smoothstep(.201,.213,st.y);
  return float3(h,mix(.3+.7*sat(trim*2.+rib),gold,belt),layers*.5+.5);
}
float3 iris(float3 p,float separation) {
  float gaze=smoothstep(10.8,11.3,t)-smoothstep(11.93,12.09,t);
  float left=smoothstep(12.61,12.74,t)-smoothstep(13.18,13.35,t);
  p.xz=turn(p.xz,.33*gaze-.41*left);
  p.yz=turn(p.yz,-.18*gaze-.13*left);
  float a=atan(p.y,p.x);
  float r=length(p.xy);
  float pupil=.206+.034*sin(3.4*t)+.11*smoothstep(13.7,14.9,t);
  float u=sat((r-pupil)/(.65-pupil));
  float wave=sin(a*19.)*.45+sin(a*7.)*.65;
  float strands=noise2(float2(a*82.+wave*sin(12.*u),u*4.));
  strands+=noise2(float2(a*185.-1.3*cos(u*9.+a*11.),u*8.))*.67;
  strands+=noise2(float2(a*31.+wave,u*4.))*.5;
  strands*=strands;
  float collarette=.24+.07*sin(13.*a)+.056*sin(34.*a)+.06*cos(76.*a);
  float3 color=mix(float3(1.34,.54,.08),float3(.024,.53,.47),smoothstep(.05,.59,u));
  color*=strands*(.25+.72*(1.-u)+.65*exp(-sq((collarette-u)/.08)));
  color+=float3(.05,.13,.15);
  color*=smoothstep(pupil,pupil+.011,r)*(1.-smoothstep(.548,.64,r));
  color+=float3(1.,.62,.2)*4.*exp(-sq((r-pupil)/.008));
  color+=float3(.1,.52,.64)*exp(-sq((r-.62)/.013));
  float3 shell=float3(.6,.48,.34)*(.18+.87*sat(dot(p,normalize(float3(-.4,.4,.8)))));
  color+=shell*smoothstep(.638,.705,r);
  color*=smoothstep(0.,.14,separation)*.82+.18;
  float3 glint=tent(reflect(float3(0.,0.,-1.),p));
  glint*=.02+.25*pow(1.-sat(p.z),3.);
  float2 g=p.xy-float2(-.265,.28);
  glint+=float3(1.,.92,.83)*1.45*exp(-sq(g.x/.069)-sq(g.y/.043));
  glint+=float3(1.,.86,.7)*1.1*exp(-sq((g.x+.097)/.024)-sq((g.y+.041)/.022));
  return color+glint*(1.-smoothstep(14.35,15.2,t));
}
half4 main(float2 px) {
  float2 uv=(px-.5*canvasSize)/canvasSize.y;
  uv.y=-uv.y;
  float macro=smoothstep(6.,7.84,t)-smoothstep(8.,10.,t);
  float zoom=2.4-1.52*macro-.38*smoothstep(10.4,12.3,t)-1.66*smoothstep(13.56,16.0,t);
  float2 uv2=turn(uv+.095*macro,-.45*macro)*zoom;
  float3 ray=normalize(float3(uv2,-7.));
  float3 origin=float3(0.,0.,7.);
  float b=-7.*ray.z;
  float det=b*b-48.;
  float3 col=air(uv);
  if(det>0.){
    float3 p=origin+ray*(b-sqrt(det));
    float cut=smoothstep(6.63,7.45,t+.63*p.y);
    float hinge=smoothstep(10.,11.08,t)-smoothstep(12.05,12.2,t)+smoothstep(12.21,12.51,t);
    float yaw=.52*(t-6.)+.14*sin(2.*t);
    float3 n=p;
    n.xy=turn(n.xy,-.35*macro+.12*smoothstep(6.,6.8,t)*(1.-smoothstep(9.,10.5,t)));
    float signY=sign(n.y);
    n.y=abs(n.y);
    n.yz=turn(n.yz,.84*hinge);
    float separation=-n.y;
    if(separation>0.){
      float q=b*b-49.+.955*.955;
      if(q>0.) col=iris((origin+ray*(b-sqrt(q)))/.955,separation);
      else col=float3(.016,.006,.002);
    }else{
      float lon=atan(n.x,n.z);
      float lat=asin(clamp(n.y,-1.,1.));
      float2 st=float2(lon+yaw*signY,lat);
      float3 pattern=enamel(st);
      float2 e=float2(.0008,0.);
      float dx=(enamel(st+e.xy).x-enamel(st-e.xy).x)/.0016;
      float dy=(enamel(st+e.yx).x-enamel(st-e.yx).x)/.0016;
      float3 across=float3(cos(lon),0.,-sin(lon));
      float3 up=cross(n,across);
      float3 face=normalize(n-.59*cut*(dx*across+dy*up));
      face.yz=turn(face.yz,-.84*hinge);
      face.y*=signY;
      face.xy=turn(face.xy,.35*macro-.12*smoothstep(6.,6.8,t)*(1.-smoothstep(9.,10.5,t)));
      float rim=1.-sat(dot(face,-ray));
      float3 gold=float3(1.,.53,.18);
      float3 mirror=tent(reflect(ray,face));
      float3 brass=mirror*gold+gold*(.04+.55*rim*rim*rim);
      float3 obsidian=mix(float3(.007,.018,.044),float3(.004,.119,.131),pattern.z*.85+.15);
      float shine=sat(dot(face,normalize(float3(-.51,.31,1.))));
      float3 lacquer=obsidian*(.35+.68*shine)+mirror*(.084+.45*pow(rim,4.));
      col=mix(brass,lacquer,cut*(1.-pattern.y));
      col+=cut*gold*exp(-sq((st.y-.01)/.006))*(.45+.37*sin(st.x*18.));
    }
  }
  return finish(col,uv);
}
`,
})
const Oracle = Video.view({
  name: "Oracle",
  reads: { time: Video.Time },
  view: (h) => h.pixels.source(Jewel.with({ t: 6 + h.reads.time.age })).geometry({ width: "fill", height: "fill" }),
})

// On the other side of the pupil, the little threads around its edge become
// solar filaments. Noise follows the circumference to keep the seam invisible.
const Corona = Pixels.source("Materia/Corona", {
  params: Schema.Struct({ t: Schema.Finite }),
  sksl:
    studio +
    `
float stars(float2 p) {
  float h=hash(floor(p));
  float scale=.012+.054*h;
  return smoothstep(.86,1.,h)*exp(-sq(length(fract(p)-.5)/scale))*(.62+.37*sin(24.*h+2.*t));
}
half4 main(float2 px) {
  float2 uv=(px-.5*canvasSize)/canvasSize.y;
  uv.y=-uv.y;
  float rise=smoothstep(16.,18.45,t);
  float settle=smoothstep(19.,21.38,t);
  // At the cut the 0.955-unit eye is 7 units from the camera.
  // Project the end of the pupil through the last lens for a matching silhouette.
  float pupil=.955*(.316+.034*sin(3.4*16.));
  float projected=7.*pupil/((7.-sqrt(.955*.955-pupil*pupil))*.36);
  float radius=mix(projected,.29,rise)+.109*settle;
  float2 p=uv;
  float r=length(p);
  float2 n=p/max(r,.0001);
  float d=r-radius;
  float2 sampleAt=turn(n,t*.043+sin(4.*r-.72*t)*.23);
  float a=noise2(sampleAt*10.+d*14.);
  float v=noise2(sampleAt*42.+d*10.)*.83+.15*noise2(sampleAt*153.+d*70.);
  float cloud=noise2(uv*8.+t*.12)*.11+noise2(uv*15.-t*.13)*.04+noise2(uv*41.)*.026;
  float2 sky=turn(uv,t*.03)*(1.+.75*(1.-rise));
  float3 col=float3(.001,.002,.006)+float3(.17,.38,.49)*cloud*cloud*6.*exp(-sq((uv.x+1.6*uv.y)*1.8));
  col+=float3(1.,.89,.78)*(stars(sky*43.)*.5+stars(sky*96.)*.21);
  float3 gold=float3(1.,.49,.15);
  float3 fire=mix(gold,float3(1.,.76,.45),smoothstep(.2,.8,a));
  float corona=exp(-max(d,0.)*(12.+(1.-a)*24.));
  float stream=exp(-max(d,0.)*5.)*a*a*a;
  float brightness=1.7-.88*settle;
  col+=brightness*fire*((.13+2.*v*v)*corona+.68*v*stream);
  col*=smoothstep(-.001,.001,d);
  col+=float3(.0008,.001,.002);
  col+=brightness*gold*exp(-abs(d)*63.)*.35;
  float edge=d-.0009*v;
  col+=float3(1.,.85,.63)*2.1*exp(-sq(edge/.002));
  float phase=4.8*(1.-rise)+2.8-2.45*(1.-cos((t-18.42)*.67));
  float2 star=radius*float2(cos(phase),sin(phase));
  float2 g=p-star;
  float flash=exp(-sq((t-18.55)/.68))+.55*exp(-sq((t-21.31)/.49));
  col+=gold*flash*(.018/(.001+dot(g,g)*3.)+.6*exp(-abs(g.y)*240.-sq(g.x*2.)));
  col+=float3(1.,.85,.68)*flash*exp(-abs(g.x)*340.-sq(g.y*14.));
  col+=float3(.51,.64,.92)*.048*flash*exp(-sq((length(uv+star*.61)-.04)/.012));
  return finish(col,uv);
}
`,
})

const Eclipse = Video.view({
  name: "Eclipse",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const reveal = (start: number, duration: number) => {
      const u = Math.min(1, Math.max(0, (t - start) / duration))
      return u * u * (3 - 2 * u)
    }
    return h.group.geometry({ width: "fill", height: "fill" }).children(
      h.pixels.source(Corona.with({ t: t + 16 })).geometry({ width: "fill", height: "fill" }),
      h.label
        .geometry({ at: { x: 960, y: 471 }, anchor: "center" })
        .style({ font: mark, fontSize: 215, fill: "#fff3d7" })
        .children(
          ...Array.from("corte", (letter, i) => {
            const opacity = reveal(3.72 + i * 0.15, 1.07)
            return h.span
              .style({ opacity, translate: { x: 0, y: (1 - opacity) * 28 }, blur: (1 - opacity) * 23 })
              .children(letter)
          }),
        ),
      h.label
        .geometry({ at: { x: 960, y: 661 }, anchor: "center" })
        .style({ font: type, fontSize: 48, letterSpacing: 14, fill: "#edb680", opacity: reveal(4.86, 0.96) })
        .children("0.2.0"),
    )
  },
})

// A bowed chord in the distance, beating strings of glass close to the lens,
// a short double click each time the mechanism hits its stop.
const { sin, exp, PI } = Math
const tau = PI * 2
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12)
const crystal = Sound.make("Materia/Chalice", { args: { key: Schema.Int } }, ({ key }) => {
  const w = tau * hz(key)
  return {
    role: "music",
    length: "2.5 seconds",
    render: (a, noise) => {
      const pick = noise() * 0.044 * exp(-97 * a)
      const ring = sin(w * a + 0.64 * exp(-17 * a) * sin(w * 3.2 * a)) * 0.46 + sin(w * 1.002 * a) * 0.22
      const shimmer = sin(w * 2.714 * a) * 0.14 * exp(-4.1 * a) + sin(w * 5.39 * a) * 0.078 * exp(-6 * a)
      return Math.min(1, a * 500) * (pick + ring * exp(-2.4 * a) + shimmer) * Math.min(1, (2.5 - a) * 8)
    },
  }
})
const bow = Sound.make("Materia/Wire", { args: { key: Schema.Int } }, ({ key }) => {
  const w = tau * hz(key)
  return {
    role: "music",
    length: "6 seconds",
    render: (a) => {
      const swell = sin((PI * a) / 6) ** 1.5
      const f = w * a + 0.044 * sin(a * 29.7)
      return (
        swell *
        (0.29 * sin(f + 0.5 * swell * sin(f * 2.001)) +
          0.31 * sin(f * 0.997) +
          0.26 * sin(f * 1.004) +
          0.1 * sin(f * 2.003) +
          0.037 * sin(f * 3.003))
      )
    },
  }
})
const pulse = Sound.synth("Materia/Pulse", {
  role: "music",
  length: "1.5 seconds",
  render: (a) => {
    const phi = tau * (41.203 * a + 2.36 * (1 - exp(-26 * a)))
    return (
      Math.min(1, 200 * a) *
      (0.67 * sin(phi) + 0.21 * sin(2 * phi) * exp(-4 * a) + 0.1 * sin(3 * phi) * exp(-9 * a)) *
      exp(-4 * a)
    )
  },
})
const snap = Sound.synth("Materia/Clasp", {
  length: "300 millis",
  render: (a, noise) =>
    Math.min(1, a * 1000) *
    ((0.19 * sin(16_933 * a) + 0.46 * noise()) * exp(-120 * a) +
      (0.27 * sin(5256 * a) + 0.42 * sin(2704 * a)) * exp(-28 * a)),
})
const suction = Sound.synth("Materia/Surface", {
  length: "1 second",
  render: (a) => {
    const p = tau * (73 * a + 29 * a * a - 2 * exp(-18 * a))
    return sin(PI * a) ** 2 * (0.51 * sin(p) + 0.2 * sin(2.002 * p) + 0.13 * sin(4.013 * p))
  },
})
const rush = Sound.synth("Materia/Passage", {
  length: "3 seconds",
  render: (a, noise) => {
    const env = sin((PI * a) / 3) ** 4
    const phase = tau * (31 * a + 13 * a * a)
    return env * (noise() * 0.089 + 0.21 * sin(phase) + 0.13 * sin(phase * 0.985) + 0.04 * sin(phase * 2.5))
  },
})
const play = (sound: Sound.Sound, at: number, gain: number, pan = 0) =>
  Sound.play(sound, { offset: Duration.seconds(at), gain, pan })
const score = Effect.gen(function* () {
  for (const [at, keys] of [
    [0, [28, 40, 47, 55, 66]],
    [3, [24, 40, 47, 52, 59]],
    [6, [21, 40, 47, 48, 55]],
    [9, [23, 35, 42, 54, 59]],
    [12, [28, 40, 47, 55, 66]],
    [15, [24, 36, 43, 59, 64]],
    [18, [28, 40, 47, 54, 64]],
  ] satisfies Array<[number, Array<number>]>) {
    for (const [i, key] of keys.entries()) {
      yield* play(bow({ key }), at, i === 0 ? 0.27 : 0.155, i === 0 ? 0 : i % 2 === 0 ? 0.66 : -0.66)
    }
  }
  for (const [at, key] of [
    [0, 76],
    [0.75, 71],
    [1.5, 66],
    [2.5, 67],
    [4, 59],
    [4.875, 64],
    [5.25, 71],
    [6, 79],
    [6.75, 76],
    [7.5, 72],
    [8.25, 71],
    [8.625, 67],
    [9, 64],
    [10.5, 78],
    [11.25, 71],
    [12.25, 76],
    [12.75, 71],
    [13.5, 67],
    [14.5, 66],
    [16, 52],
    [17, 72],
    [18.5, 67],
    [19.125, 71],
    [19.5, 76],
    [20.25, 83],
    [21.125, 76],
  ] satisfies Array<[number, number]>) {
    const note = crystal({ key })
    yield* play(note, at, 0.218, 0.25 * sin(at * 2))
    yield* play(note, at + 0.375, 0.073, -0.69)
    if (at < 21) yield* play(note, at + 0.75, 0.047, 0.75)
  }
  for (const at of [0, 1.5, 3, 4.5, 6, 6.75, 7.5, 8.25, 9, 9.75, 10.5, 12, 13.5, 15, 16.5, 18.5, 19.5, 21.25]) {
    yield* play(pulse, at, 0.58)
  }
  for (const at of [1.4, 3.4, 4.18]) yield* play(suction, at, 0.14, sin(at * 2) * 0.54)
  for (const at of [4.5, 9, 13.8, 17, 19.75]) {
    yield* play(rush, at, 0.36, -0.57)
    yield* play(rush, at + 0.081, 0.32, 0.59)
  }
  for (const at of [10, 10.56, 12.18, 12.49]) {
    yield* play(snap, at, 0.31, -0.28)
    yield* play(snap, at + 0.049, 0.21, 0.46)
  }
  for (let i = 0; i < 32; i++) {
    yield* play(snap, 6 + i * 0.125, 0.078 + 0.061 * sin((PI * i) / 32), 0.45 * sin(0.33 * i))
  }
})
export default Film.entry(
  Film.make({
    video,
    defaultFont: mark,
    timeline: () =>
      Effect.gen(function* () {
        yield* score
        yield* Film.shot(Mercury, { length: "6 seconds" })
        yield* Film.shot(Oracle, { length: "10 seconds" })
        yield* Film.shot(Eclipse, { length: "8 seconds" })
      }),
  }),
)
