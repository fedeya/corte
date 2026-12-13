// Apagón. Run from the workspace root:
// bun run corte render examples/apagon/Apagon.ts --loudness -16 --output out/apagon.mp4

import { Animation, Assets, Film, Pixels, Sound, Video } from "corte-video"
import { Effect, Schema } from "effect"

const video = { width: 1920, height: 1080, fps: 30 }
const mono = Assets.font("JetBrains Mono", new URL("../cuadro/assets/fonts/JetBrainsMono-Medium.ttf", import.meta.url))
const floors = 25
const offices = 40
const commandKeys = [7, 10, 13, 17, 21, 23, 27].map((frame) => frame / video.fps)
const run = 1.2
const select = 8.2
const keys = [264, 268, 273, 280, 284, 290].map((frame) => frame / video.fps)
const cut = 10.6
const length = 15
const result = cut + 1.3
const seconds = (t: number): `${number} seconds` => `${t} seconds`
const ramp = (x: number) => Math.min(1, Math.max(0, x))
const ease = (x: number) => ramp(x) ** 2 * (3 - 2 * ramp(x))

// The console and the building share a 30-unit line pitch. Draw at twice the facade's
// resolution so the letters can fill the screen at the start of the pullback.
const Terminal = (h: Video.H, t: number) => {
  const line = (y: number, size: number, fill: string, x = 0) =>
    h.label
      .geometry({ at: { x: 1200 + 2 * x, y: 2 * y }, anchor: { x: x === 0 ? "center" : "start", y: "center" } })
      .style({ fontSize: 2 * size, fill })
  const warm = "#ff8a51"
  const paper = "#fff0c9"
  const ice = "#a5dfde"
  const errors = Math.round(floors * offices * ramp((t - run - 0.15) / 1.95) ** 2)
  const command = commandKeys.filter((at) => t >= at).length
  const scroll = ease((t - 1.12) / 0.29)
  const typing = keys.filter((at) => t >= at).length
  const code = t >= 7
  const fixed = t >= cut
  const cursor = Math.cos(t * Math.PI * 2.6) > -0.15
  return Video.texture(
    { width: 2400, height: 2160 },
    h.group(
      t < 5 &&
        line(405 - 180 * scroll, 46 - 21 * scroll, paper, -205 - 151 * scroll).children(
          h.span.style({ fill: ice }).children("$ "),
          "tsc ",
          "--watch".slice(0, command),
          t < run ? "█" : "",
        ),
      t < 5 &&
        Array.from({ length: Math.min(8, errors) }, (_, i) => {
          const n = Math.max(0, errors - 8) + i
          const file = String(floors - Math.floor(n / offices)).padStart(2, "0")
          return line(255 + 30 * i, 17.5, warm, -356).children(
            h.span.style({ fill: "#b6cacc" }).children(`piso-${file}.ts:${String(10 + (n % offices))}   `),
            "error TS2322",
            h.span.style({ fill: "#ffbe88" }).children("  'number' no se puede asignar a 'string'"),
          )
        }),
      !fixed &&
        errors > 0 &&
        line(565 + 55 * ease((t - 6.4) / 0.6), 47 - 16 * ease((t - 6.4) / 0.6), warm).children(
          `${errors} ${errors === 1 ? "error" : "errores"}`,
        ),
      code &&
        !fixed &&
        line(554, 62, paper).children(
          h.span.style({ fill: ice }).children("type "),
          "Piso = ",
          h.span
            .style({ fill: typing ? ice : warm, box: { fill: t >= select && !typing ? "#873321" : "transparent" } })
            .children(typing ? "number".slice(0, typing) : "string"),
          typing && typing < 6 ? "█" + " ".repeat(5 - typing) : "",
        ),
      t >= result &&
        line(578, 60, "#aff5db").children(
          "0 errores",
          h.span.style({ fill: cursor ? "#c1ffe9" : "transparent" }).children(" █"),
        ),
    ),
  )
}

const Night = Pixels.source("Turno noche", {
  params: Schema.Struct({
    t: Schema.Finite,
    zoom: Schema.Finite,
    focus: Schema.Finite,
    power: Schema.Finite,
    reveal: Schema.Finite,
    fade: Schema.Finite,
  }),
  inputs: ["terminal"],
  sksl: `
uniform shader terminal;
uniform float2 canvasSize;
uniform float t, zoom, focus, power, reveal, fade;

float hash(float2 p) {
  float3 v = fract(p.xyx * float3(.1031,.1030,.0973));
  v += dot(v,v.yzx+33.33);
  return fract((v.x+v.y)*v.z);
}
float noise2(float2 p) {
  float2 g=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(g),hash(g+float2(1,0)),f.x),
             mix(hash(g+float2(0,1)),hash(g+1.),f.x),f.y);
}
float edge(float d) { return 1.-smoothstep(-.55,.55,d); }
float box(float2 p,float w,float h) { return edge(max(abs(p.x)-w,abs(p.y)-h)); }
float disc(float2 p,float r) { return edge(length(p)-r); }
float glow(float2 p,float r) { return 1./(1.+dot(p,p)/(r*r)); }
const float3 ink=float3(.016,.033,.052);
const float3 ember=float3(1.,.29,.075);

float3 beacon(float2 p) {
  float pulse = smoothstep(.35,.98,cos(3.55*t));
  return float3(1.,.1,.025)*pulse*(disc(p,1.8)+glow(p,5.)*.9+glow(p*float2(.3,1.),8.)*.18);
}

// Successive banks of buildings seen through sea mist. Distant windows stay on.
float3 district(float3 sky,float2 p,float spacing,float roof,float depth) {
  float id=floor(p.x/spacing);
  float seed=hash(float2(id,spacing));
  float x=(fract(p.x/spacing)-.5)*spacing;
  float y=p.y-roof-260.*seed;
  float w=spacing*(.27+.21*hash(float2(id,roof)));
  float mask=max(box(float2(x,y-455.),w,455.),box(float2(x-w*.35,y),.45*w,13.));
  mask=max(mask,box(float2(x+w*.3,y),1.,63.*seed));
  float3 shade=mix(float3(.18,.35,.405),ink,depth);
  shade+=.028*seed + .025*step(w*.55,x);
  float2 pane=float2(x,y)/(spacing*.097);
  float lit=hash(floor(pane)+id);
  float lamps=step(.81,lit)*step(0.,y)*box(fract(pane)-.5,.24,.13)*step(abs(x),w-4.);
  shade+=mix(float3(.45,.8,.85),float3(1.,.6,.29),step(.91,lit))*lamps*(.14+depth*.46);
  float3 c=mix(sky,shade,mask);
  if (seed>.73) c+=beacon(float2(x+w*.3,y+63.*seed))*.46;
  return c;
}

float3 city(float2 p) {
  float2 air=p*float2(.004,.016)+float2(.022*t,0);
  float haze=.53*noise2(air)+.29*noise2(air*2.3)+.18*noise2(air*5.4);
  float3 sky=mix(float3(.026,.073,.139),float3(.16,.45,.54),smoothstep(-70.,700.,p.y+180.*haze));
  sky+=float3(.41,.19,.08)*smoothstep(370.,840.,p.y+120.*haze);
  float2 moon=p-float2(698,230);
  sky+=float3(.55,.82,.85)*(.2*glow(moon,105.)+.83*disc(moon,42.)*(1.-disc(moon-float2(-14,-10),39.)));
  sky*=.76+.42*haze;
  sky=district(sky,p+float2(23,0),67.,470.,.18);
  sky=district(sky,p,108.,371.,.46);
  sky=mix(sky,float3(.31,.53,.55),.32*smoothstep(425.,835.,p.y));
  sky=district(sky,p+float2(80,0),178.,535.,.83);
  sky+=float3(.065,.14,.17)*smoothstep(585.,960.,p.y);
  return sky;
}

// A single bay. One light per diagnostic. Shade, blinds, computer and people
// vary independently, but the breaker feeds every floor at once.
float3 office(float2 q,float2 id,float on) {
  float seed=hash(id), row=hash(float2(id.y,12.));
  float2 u=q-float2(13,15);
  float glass=box(u,11.95,11.5);
  float3 dark=ink+float3(.027,.061,.085)*(.25+.5*seed+.25*row);
  float3 c=ink+float3(.035,.045,.048)*box(u-float2(0,13),13.,.6);
  float3 lamp=mix(float3(1.,.35,.09),float3(1.,.86,.54),.58*seed+.42*row);
  float3 room=lamp*(.78-.016*u.y);
  room+=float3(.21,.32,.27)*box(u+float2(0,8),8.,.92);
  room*=1.-.33*box(u-float2(7.-seed*14.,0),1.5,14.);
  float blind=step(q.y,4.+15.*hash(id+21.))*step(.54,seed);
  room*=1.-blind*(.29+.19*cos(q.y*3.));
  float x=seed*9.-4.;
  float stuff=box(u-float2(0,9),11.,.85);
  stuff=max(stuff,box(u-float2(x,4.5),3.7,2.7));
  stuff=max(stuff,box(u-float2(x,7.),.65,2.));
  if (hash(id+11.)>.51) {
    float2 person=u-float2(x>0.?-6.:6.,3.);
    person.x+=.6*sin(2.*t+seed*64.);
    stuff=max(stuff,disc(person+float2(0,2),2.25));
    stuff=max(stuff,disc(person*float2(1,.52)-float2(0,3.),3.65));
  }
  room*=1.-.87*stuff;
  room*=.45+.55*smoothstep(.08,.45,seed);
  room+=lamp*glow(u+float2(0,7),7.)*.25;
  c=mix(c,mix(dark,room,on),glass);
  c+=on*lamp*(.115+.12*seed)*glow(u,15.);
  return c;
}

float3 tower(float2 p) {
  float3 c=ink;
  float2 pos=float2(p.x+520.,p.y-144.);
  if(pos.y>=510.) pos.y-=150.;
  float2 bay=float2(1040./${offices}.,30.);
  float2 id=floor(pos/bay);
  float2 q=pos-id*bay;
  bool sign=p.y>=504. && p.y<654.;
  float start=3.42+.055*abs(id.x-19.5)+.084*abs(id.y-8.)+.42*hash(id);
  float on=power*smoothstep(start,start+.24,t);
  if(!sign && abs(p.x)<520. && id.y>=0. && id.y<${floors}.) {
    c=mix(ink,office(q,id,on),reveal);
    c*=1.-.48*box(float2(fract(pos.x/130.)*130.,0.),1.6,1.);
  }
  if(id.y>=${floors}.) {
    c+=float3(.038,.055,.067)*box(float2(0,pos.y-${floors}.*bay.y-2.),535.,1.);
    c+=float3(.011,.019,.023)*step(.32,fract(pos.x/13.));
  }
  if(sign) {
    c+=float3(.012,.024,.033)*reveal;
    c+=power*ember*.135*exp(-min(p.y-504.,654.-p.y)*.074)*reveal;
    c+=float3(.014)*reveal*step(.75,fract(p.y/4.));
  }
  c+=float3(.09,.115,.125)*box(float2(0,p.y-134.),540.,1.);
  c+=float3(.04,.057,.066)*box(float2(abs(p.x)-525.,0),1.1,2000.);
  float2 uv=(p+float2(600.,0))*2.;
  float3 text=float3(terminal.eval(uv).rgb);
  float3 spill=float3(terminal.eval(uv+float2(4,0)).rgb+terminal.eval(uv-float2(4,0)).rgb+
                      terminal.eval(uv+float2(0,4)).rgb+terminal.eval(uv-float2(0,4)).rgb);
  float streak=smoothstep(3.28,3.88,t)*(1.-smoothstep(3.88,4.64,t));
  if(!sign && t<5.) {
    for(int j=-5;j<=5;j++) text+=streak*.19*float3(terminal.eval(uv+float2(float(j)*9.,0.)).rgb);
  }
  c+=(text+.073*spill)*(sign ? 1. : 1.-smoothstep(start-.16,start+.29,t));
  return c;
}

half4 main(float2 xy) {
  float2 v=xy/canvasSize-.5;
  float2 p=v*float2(1920.,1080.)/zoom+float2(0,focus);
  float3 c;
  if(abs(p.x)<532. && p.y>=131.) {
    c=tower(p);
  } else {
    c=city(p);
    float roof=box(p-float2(-298,125),134.,20.);
    roof=max(roof,box(p-float2(177,126),95.,13.));
    roof=max(roof,box(p-float2(-345,84),1.8,46.));
    roof=max(roof,box(p-float2(-326,100),1.,32.));
    roof=max(roof,box(p-float2(416,102),1.25,32.));
    roof=max(roof,box(p-float2(-345,63),12.,1.));
    c=mix(c,ink,roof);
    c+=beacon(p-float2(-345,38))+beacon(p-float2(416,70));
    c+=power*ember*.19*exp(-max(abs(p.x)-532.,0.)*.018)*smoothstep(156.,320.,p.y);
  }
  // Power and telephone lines, closer than the building.
  float2 f=(p-float2(0,540.))*.8+float2(0,540.);
  float wire=f.y-883.+.000426*(f.x-230.)*(f.x-230.);
  float pole=box(f-float2(-614,826),8.,266.);
  pole=max(pole,box(f-float2(-614,594),58.,5.));
  for(int i=-1;i<=1;i++) pole=max(pole,box(f-float2(-614.+45.*float(i),585.),4.,13.));
  pole=max(pole,edge(abs(wire)-1.9));
  pole=max(pole,edge(abs(wire-23.-f.x*.015)-.85));
  pole=max(pole,edge(abs(wire+4.-f.x*.043)-1.2));
  pole=max(pole,edge(abs(f.y-943.+.00015*(f.x+350.)*(f.x+350.))-3.));
  pole=max(pole,box(f-float2(716,923),105.,66.));
  c=mix(c,ink*.53,pole*reveal);
  // Fine rain catches the light.
  float2 streaks=float2(p.x+.25*p.y+t*24.,p.y-t*510.);
  float2 cell=floor(streaks/float2(22,61));
  float2 rain=fract(streaks/float2(22,61))-float2(hash(cell),hash(cell+12.));
  c+=reveal*.13*box(rain*float2(22,61),.28,6.)*step(.8,hash(cell+7.));
  float grain=hash(floor(xy)+floor(t*30.)*17.)-.5;
  float crt=1.-smoothstep(3.4,5.8,t);
  c*=1.-crt*.107*(1.+cos(xy.y*2.0944));
  c*=1.-dot(v,v)*(.83+.44*crt);
  c+=grain*.036;
  return half4(half3(c*fade),1.);
}`,
})

const Apagon = Video.view({
  name: "Apagon",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const pull = ease((t - 2.85) / 4.05)
    return h.pixels
      .source(
        Night.with({
          t,
          zoom: 2.32 - 1.32 * pull,
          focus: 405 + 135 * pull,
          reveal: ease((t - 3.3) / 0.95),
          power: t < cut ? 1 : 0.13 * Math.exp(-25 * (t - cut)),
          fade: ease((length - t) / 0.52),
        }),
        { terminal: Terminal(h, t) },
      )
      .geometry({ width: "fill", height: "fill" })
  },
})

// A key bottoms out, then its spring returns. The same sound at different speeds
// becomes the bank of relays as the terminal recedes.
const wave = (cycles: number) => Math.sin(2 * Math.PI * cycles)
const key = Sound.synth("Switch", {
  length: "180 millis",
  render: (t, noise) => {
    const hit = (s: number) =>
      s < 0
        ? 0
        : 0.23 * noise() * Math.exp(-310 * s) +
          (0.13 * wave(860 * s) + 0.07 * wave(2350 * s)) * Math.exp(-164 * s) +
          0.12 * wave(406 * s) * Math.exp(-78 * s)
    return hit(t) + 0.42 * hit(t - 0.041)
  },
})

// The 50 Hz mains and a slightly detuned motor beat against one another.
// The fluorescent whine and the harmonics build as the windows come on.
const grid = Sound.synth("Balastos", {
  length: seconds(cut),
  role: "ambience",
  render: (t, noise) => {
    const load = ease((t - 1.2) / 4.9)
    const tension = ease((t - 7.2) / (cut - 7.2))
    const motor = wave(50 * t) + 0.55 * wave(49.5 * t) + 0.4 * wave(100 * t + 0.04 * wave(2 * t))
    const ballast = 0.024 * wave(150 * t) + 0.018 * wave(200.4 * t) + 0.013 * wave(300 * t) + 0.005 * wave(650 * t)
    const high = (0.018 * wave(396 * t) + 0.019 * wave(400 * t) + 0.007 * wave(804 * t)) * (0.72 + 0.28 * wave(10 * t))
    return (
      (0.018 + 0.089 * load + 0.038 * tension) * motor +
      (0.25 + load) * ballast +
      tension * (high + 0.052 * wave(74.5 * t)) +
      noise() * (0.002 + load * 0.009) * (1 + 0.4 * wave(100 * t))
    )
  },
})

const breaker = Sound.synth("Disyuntor", {
  length: "1 second",
  render: (t, noise) => {
    const cone = wave(40 * t + 2.7 * (1 - Math.exp(-42 * t)))
    const steel = wave(163 * t) + 0.62 * wave(429 * t) + 0.36 * wave(743 * t)
    const snap = 0.28 * noise() * Math.exp(-200 * t) + 0.16 * steel * Math.exp(-57 * t)
    const kick = 0.4 * cone * Math.exp(-10 * t) + 0.19 * wave(77 * t) * Math.exp(-14 * t)
    const drop = 0.075 * wave(24 * (1 - Math.exp(-9 * t))) * Math.exp(-9 * t)
    return Math.tanh(1.6 * (kick + snap + drop)) * 0.74
  },
})

const air = Sound.synth("Calle", {
  role: "ambience",
  length: seconds(length),
  render: (t, noise) =>
    0.003 * noise() + 0.012 * wave(61 * t + 0.22 * wave(0.6 * t)) + 0.007 * wave(93 * t) + 0.005 * wave(122 * t),
})

const clear = Sound.synth("Libre", {
  length: "2.8 seconds",
  render: (t) =>
    (0.053 * wave(392 * t) + 0.035 * wave(587.33 * t) + 0.013 * wave(1175.5 * t) * Math.exp(-4 * t)) *
    Math.exp(-2.35 * t) *
    ramp(t * 120),
})

const timeline = () =>
  Effect.gen(function* () {
    yield* Sound.play(air, {
      gain: [
        ["start", 0.32],
        ["6 seconds", 1],
        [seconds(cut), 0.85],
        [seconds(cut + 0.1), 0],
        [seconds(result), 0],
        ["13 seconds", 0.46],
        ["end", 0],
      ],
    })
    yield* Sound.play(grid, { fadeIn: "140 millis", fadeOut: "3 millis" })
    for (const [i, at] of [...commandKeys, run, 7, select, ...keys].entries()) {
      yield* Sound.play(key, {
        offset: seconds(at),
        rate: at === run ? 0.65 : 0.89 + 0.24 * Animation.random(8, i),
        pan: 0.15 * wave(i * 0.35),
      })
    }
    for (let i = 0; i < 106; i++) {
      const pan = 2 * Animation.random(12, i) - 1
      const at = i < 50 ? 1.4 + 1.9 * Math.sqrt(i / 50) : 3.47 + 1.05 * Math.abs(pan) + 1.45 * Animation.random(6, i)
      yield* Sound.play(key, {
        offset: seconds(at),
        rate: (i < 50 ? 1.3 : 0.55) + 0.35 * Animation.random(7, i),
        gain: i < 50 ? 0.18 : 0.24,
        pan: pan * 0.8,
      })
    }
    yield* Sound.play(breaker, { offset: seconds(cut) })
    yield* Sound.play(key, { offset: seconds(cut + 0.042), rate: 0.48, gain: 0.68, pan: 0.28 })
    yield* Sound.play(clear, { offset: seconds(result) })
    yield* Film.shot(Apagon, { length: seconds(length) })
  })

export default Film.make({ video, defaultFont: mono, timeline }).pipe(Film.entry)
