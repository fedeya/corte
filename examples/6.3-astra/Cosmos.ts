import { Pixels, Video } from "corte-video"
import { Schema } from "effect"
import { art, bold, geo, heavy, line, medium, easeOutCubic, pen, smoothStep, size, track } from "./art.ts"
import { glove } from "./Hands.ts"

const starMath = `
  float hash(float2 n) {
    float3 v=fract(n.xyx*float3(.1031,.103,.0973));
    v+=dot(v,v.yzx+33.33);
    return fract((v.x+v.y)*v.z);
  }
  float sparks(float2 v,float t){
    float2 i=floor(v);
    float n=hash(i);
    float2 q=fract(v)-.1-.8*float2(hash(i+2.3),hash(i+7.5));
    float d=dot(q,q);
    float w=.53+.47*sin(n*39.+t*.09);
    return smoothstep(.69,1.,n)*(.12+w)*(.007/(.004+d)+.05*exp(-d*13.));
  }
  float3 shine(float2 a){
    float2 b=abs(a);
    float r=length(a);
    float diffraction=exp(-b.x*810.-b.y*19.)+exp(-b.y*810.-b.x*19.);
    return float3(.51,.79,1.)*(.005/(.001+r)+.82*exp(-r*24.)+.87*diffraction);
  }
  float3 stream(float2 q,float time,float dist,float fade){
    float dust=sparks(q*156.,time)*.89+sparks(q*81.,time)*1.25+sparks(q*37.,time)*1.75;
    float fog=sparks(q*17.,time)*.34+.16;
    float3 icy=mix(float3(.34,.56,1.),float3(1.34,.86,.5),smoothstep(.24,.82,hash(floor(q*86.))));
    return fade*(dust*icy*(2.32*exp(-dist*39.)+.42*exp(-dist*10.))+fog*float3(.54,.76,1.)*exp(-dist*23.));
  }`

const Opening = Pixels.source("Ignition", {
  params: Schema.Struct({ frame: Schema.Finite }),
  inputs: ["field"],
  sksl: `
    uniform float frame;
    uniform float2 canvasSize,fieldSize;
    uniform shader field;
    ${starMath}
    half4 main(float2 xy){
      float2 uv=xy/canvasSize;
      float2 q=uv-.5;
      float2 v=q*float2(1.778,1.);
      float t=frame;
      float2 a=q/(1.+.22*(1.-smoothstep(30.,54.,t))+.00035*abs(t-76.))+.5;
      float3 c=float3(.011,.016,.027)+field.eval((a*.75+float2(.017,.25))*fieldSize).rgb*float3(.84,.76,.68);
      c+=.38*sparks(v*31.,t)+.23*sparks(v*86.,t);
      float2 d=v-float2(.023,0.);
      float ph=clamp((t-93.)/43.,0.,1.);
      float r=.053+.39*ph*ph;
      float2 k=d/(.18+r);
      float dust=sparks(k*24.,t)+sparks(k*53.,t)*.92+sparks(k*11.,t);
      c+=float3(.57,.71,1.)*(dust*4.2+.21)*exp(-dot(d,d)/(r*r))*smoothstep(92.,100.,t)*(1.-smoothstep(111.,139.,t));
      float2 b=q/(1.+.024*sin((t-217.)*.022))+.5;
      float2 z=(b-.5)*float2(1.77778,1.);
      float curve=abs(z.x-.521+7.96*z.y*z.y)/(1.+14.*abs(z.y));
      float3 streak=stream(z+float2(.00049*t,0.),t,curve*1.36,1.);
      float3 knots=stream(z*.61+float2(.00025*t,0.),t,curve*2.4,1.);
      float u=clamp((t-140.)/83.,0.,1.);
      float reach=.279-.78*(1.-pow(1.-u,1.6));
      float mask=smoothstep(reach-.075,reach+.065,q.x-abs(q.y)*.48)*smoothstep(136.,146.,t);
      float envelope=1.-smoothstep(228.,259.,t);
      c+=mask*envelope*(streak*float3(1.59,1.25,.93)+knots*float3(2.49,1.9,1.47));
      float2 flare=z-float2(.521,0.);
      c+=envelope*smoothstep(135.,143.,t)*float3(.71,1.12,1.55)*exp(-abs(flare.y+flare.x*.59)*221.-abs(flare.x)*12.);
      c+=envelope*smoothstep(135.,143.,t)*shine(flare*float2(.67,.48))*1.44;
      float blue=1.-smoothstep(28.,55.,t)+smoothstep(234.,264.,t);
      c+=float3(.115,.216,.456)*blue*(.62+uv.y);
      return half4(c,1.);
    }`,
})

// Coordinates below are in the 480 x 270 tracking grid. Keep the light
// independent of the celestial bodies so it can pass behind either limb.
const Lens = Pixels.source("Orbit", {
  params: Schema.Struct({
    frame: Schema.Finite,
    mx: Schema.Finite,
    my: Schema.Finite,
    mr: Schema.Finite,
    ex: Schema.Finite,
    ey: Schema.Finite,
    er: Schema.Finite,
    stage: Schema.Finite,
  }),
  inputs: ["stars", "moon", "earth", "cities", "clouds", "horizon", "hand"],
  sksl: `
  uniform shader stars,moon,earth,cities,clouds,horizon,hand;
  uniform float2 canvasSize,starsSize,moonSize,earthSize,citiesSize,cloudsSize,horizonSize,handSize;
  uniform float frame,mx,my,mr,ex,ey,er,stage;
  ${starMath}
  float noiseCloud(float2 d,float time){
    float2 q=d*7.+float2(time*.012,0.);
    return .57+.19*sin(q.y*5.+sin(q.x*3.))+.13*sin(q.x*8.+q.y*5.)+.11*hash(floor(q*21.));
  }
  half4 main(float2 xy){
    float2 uv=xy/canvasSize;
    float t=frame;
    float leave=smoothstep(4217.,4246.,t);
    float2 glass=(uv-.5+float2(.012*sin(t*.025),.011*cos(t*.043)))*float2(2.18,2.02)/(1.+.72*leave+.19*(1.-smoothstep(3776.,3804.,t)));
    float ellipse=pow(pow(abs(glass.x),2.38)+pow(abs(glass.y),2.38),1./2.38);
    float visor=smoothstep(2.,3.,stage);
    float2 pt=(uv+(uv-.5)*.089*smoothstep(.72,.971,ellipse)*visor)*float2(480.,270.);
    float2 a=(uv-.5)/1.12+.5;
    a.x+=.034*sin((t-3840.)*.015);
    float3 c=stars.eval((a*.72+float2(.26,.135))*starsSize).rgb*float3(1.35,1.11,1.08)+float3(.053,.054,.075);
    float2 v=(pt-float2(240.,135.))/270.;
    c+=.46*sparks(v*112.+float2(.003*t,0.),t)*float3(.84,.82,1.);
    c+=.62*sparks(v*42.+float2(.006*t,0.),t)*float3(.89,.85,1.);
    c+=.41*sparks(v*16.+float2(.008*t,0.),t)*float3(.88,.87,1.);
    float opening=1.-smoothstep(3788.,3865.,t);
    float2 origin=pt-float2(mx,my);
    float2 drift=origin/float2(108.,106.);
    c*=1.-opening*.86;
    c+=opening*float3(1.11,1.33,1.95)*exp(-dot(drift,drift)*.64);
    c+=opening*opening*float3(1.23,1.1,.82)*exp(-dot(drift,drift)*1.36);
    float2 m=origin/mr;
    float3 mn=normalize(float3(m,sqrt(max(.0001,1.-dot(m,m)))));
    float2 muv=float2(.5+atan(mn.x,mn.z)*.22+.001*(t-3900.),.5+asin(mn.y)*.31);
    float3 stone=moon.eval(fract(muv)*moonSize).rgb;
    float sunlightMoon=smoothstep(-.19,.59,dot(mn,normalize(float3(.68,-.66,-.86))));
    float3 lunar=float3(.036,.054,.091)+stone*(.154+2.06*sunlightMoon)*float3(1.,.967,.90);
    lunar+=float3(.19,.15,.15)*exp(-abs(length(m)-.99)*45.)*sunlightMoon;
    float lit=smoothstep(3830.,3861.,t);
    lunar=mix(float3(.018,.023,.03),lunar,lit);
    c=mix(c,lunar,1.-smoothstep(.97,1.016,length(m)));
    float appear=smoothstep(4134.,4209.,t);
    float height=mix(139.,73.,smoothstep(4160.,4290.,t));
    float scale=mix(.68,1.,smoothstep(4134.,4279.,t));
    float2 h=(pt-float2(242.,height))/scale+float2(242.,77.);
    float3 sky=horizon.eval(h/float2(480.,270.)*horizonSize).rgb;
    c=mix(c,sky,appear);
    float2 d=(pt-float2(ex,ey))/er;
    float radius=length(d);
    float3 n=normalize(float3(d.x,-d.y,sqrt(max(.0001,1.-dot(d,d)))));
    float3 sphere=float3(n.x,.946*n.y+.324*n.z,.946*n.z-.324*n.y);
    float2 globe=fract(float2(.675+.15915*atan(sphere.x,sphere.z)+.00049*(t-4100.),.441-.31831*asin(clamp(sphere.y,-1.,1.))));
    float3 atlas=earth.eval(globe*earthSize).rgb;
    float city=cities.eval(globe*citiesSize).r;
    float cloud=clouds.eval(globe*cloudsSize).r;
    float3 blue=float3(.044,.054,.089)+atlas*float3(.053,.077,.097)+.051*cloud;
    blue=mix(atlas*(.17+.77*n.z),blue,smoothstep(.2,1.,stage));
    city*=smoothstep(.68,1.,stage);
    float haze=0.;
    for(int j=0;j<6;j++){
      float theta=float(j)*1.0472;
      haze+=cities.eval(globe*citiesSize+float2(cos(theta),sin(theta))*3.).r/6.;
    }
    blue+=float3(1.,.606,.309)*(pow(max(0.,city-.068),1.66)*2.38+haze*haze*.94*smoothstep(.68,1.,stage));
    float limb=abs(radius-1.);
    float fresnel=pow(max(0.,radius),4.);
    float sunlight=mix(.5-.49*d.x,.5+.49*d.x,smoothstep(4055.,4134.,t));
    float light=clamp(sunlight-.17,0.,1.)*smoothstep(1.,2.,stage);
    blue+=float3(.086,.139,.274)*min(1.,fresnel)*light;
    blue+=float3(.27,.32,.47)*light*smoothstep(.74,.99,radius)*(.54*noiseCloud(d,t)+1.21*cloud);
    blue+=float3(.20,.29,.39)*smoothstep(.82,1.,radius)*max(0.,-d.y)*light;
    c=mix(c,blue,1.-smoothstep(.996,1.006,radius));
    c+=float3(.48,.63,1.)*light*(.21*exp(-limb*14.)+1.04*exp(-limb*137.));
    float flash=smoothstep(4161.,4172.,t)*(1.-smoothstep(4174.,4205.,t));
    float2 fl=pt-float2(242.,135.);
    float lum=1.8*exp(-length(fl)*.061)+.39*exp(-length(fl)*.017)+.33*exp(-abs(fl.y)*.23-abs(fl.x)*.009);
    c+=flash*lum*float3(1.38,.73,.36)+flash*float3(.57,.19,.08)*exp(-length(fl)*.011);
    half4 glove=hand.eval(uv*handSize);
    float grain=hash(floor(xy)+floor(t*.5));
    c=c*(1.-glove.a)+glove.rgb*(.79+.29*grain);
    float rings=exp(-abs(ellipse-.991)*135.)+.48*exp(-abs(ellipse-1.045)*109.)+.12*exp(-abs(ellipse-.924)*59.);
    float fres=.24+.23*sin(11.*glass.y+glass.x*3.)+.16*cos(9.*glass.x);
    float3 rim=float3(.021,.034,.048)+float3(.13,.18,.24)*exp(-abs(ellipse-1.01)*18.);
    float3 metal=mix(float3(.21,.46,.79),float3(.99,.94,.97),.48+.41*sin(glass.x*8.+glass.y*4.));
    float theta=atan(glass.y,glass.x);
    float seg=fract(theta*1.91+.28);
    float ri=ellipse-1.;
    float grooves=.25*exp(-abs(ri-.066)*103.)+.18*exp(-abs(ri+.033)*159.);
    float gap=smoothstep(.15,.19,seg)*(1.-smoothstep(.89,.92,seg));
    rim+=metal*max(.06,.29+fres)*(.74*rings+grooves)*(.27+.73*gap);
    rim*=.72+.28*grain;
    float tab=length(float2((seg-.079)*.59,(ri-.008)*1.19));
    rim*=smoothstep(.02,.035,tab);
    rim+=metal*(.66+fres)*.39*exp(-abs(tab-.022)*275.);
    rim+=float3(1.,.24,.08)*exp(-tab*174.)*step(.42,glass.y);
    rim+=float3(.58,.78,1.)*exp(-abs(ri+.021)*188.)*smoothstep(.56,.91,glass.y)*gap;
    rim+=float3(.94,.51,.29)*flash*exp(-abs(ri)*36.)*(.49+fres)*(.61+.36*glass.x);
    float seams=pow(.5+.5*cos(48.*theta+.5),17.);
    rim+=metal*(.12+.35*seams)*exp(-abs(ri+.056)*158.);
    float catchlight=pow(.5+.5*cos(theta*19.+1.3),22.);
    c+=visor*(.027+.098*seams+.143*catchlight)*metal*exp(-abs(ellipse-.875)*28.);
    c+=visor*float3(.094,.138,.196)*exp(-abs(ellipse-.89)*24.);
    c+=smoothstep(2.,3.,stage)*float3(.082,.057,.038)*exp(-abs(glass.x+.74-.14*glass.y)*22.);
    c=mix(c,rim,smoothstep(.916,.962,ellipse)*visor);
    c+=visor*float3(.23,.4,.51)*exp(-abs(ellipse-.949)*138.)*(.49+.48*sin(7.*theta));
    float lock=length((glass-float2(-.381,.952))*float2(.68,1.));
    c=mix(c,float3(.033,.041,.055)+.12*exp(-abs(lock-.062)*91.),visor*(1.-smoothstep(.058,.074,lock)));
    c+=.023*(grain-.5);
    return half4(c,1.);
  }`,
})

const Galaxy = Pixels.source("Galaxy", {
  params: Schema.Struct({ frame: Schema.Finite }),
  sksl: `
  uniform float2 canvasSize;
  uniform float frame;
  ${starMath}
  half4 main(float2 xy){
    float2 uv=xy/canvasSize;
    float push=smoothstep(4380.,4415.,frame);
    float2 q=(uv-float2(.504,.28+.22*push))*float2(1.7778,1.);
    float2 v=q/(1.+.00067*(frame-4280.)+push*1.91);
    float h=v.y-.53*v.x*v.x;
    float d=abs(h)*mix(1.,.163,smoothstep(-.027,.035,h));
    float3 col=float3(.003,.017,.026)+float3(.006,.088,.132)*uv.y*uv.y;
    col+=.29*sparks(v*21.,frame);
    float drift=.00031*(frame-4200.);
    col+=stream(v+float2(0.,drift),frame,d,1.-smoothstep(.38,.92,abs(v.x)));
    col+=stream(.51*v-float2(drift,0.),frame,d*1.3,1.-smoothstep(.47,.83,length(v)))*float3(1.35,1.03,.9);
    col+=stream(v*1.72-float2(drift,0.),frame,d,1.-smoothstep(.45,.86,length(v)))*float3(.53,.67,1.);
    col+=stream(v*2.29+drift,frame,d,1.-smoothstep(.31,.76,length(v)))*float3(.78,.67,.58);
    col+=float3(.31,.23,.19)*exp(-abs(h-.018)*18.-abs(v.x)*5.);
    col+=float3(.11,.17,.24)*exp(-abs(h)*28.-abs(v.x)*4.);
    col*=1.-smoothstep(4384.,4407.,frame)*.86;
    for(int j=0;j<6;j++){
      float2 streak=v*(1.+float(j)*.015*push);
      col+=push*.19*stream(streak*1.41,frame,d*1.19,1.);
    }
    col+=shine(q)*1.18;
    return half4(col,1.);
  }`,
})

export function cosmos(h: Video.H, t: number, end?: { readonly post: boolean; readonly stage?: number }) {
  const stage = end?.stage ?? 3
  const { group, box, photo, text, dot } = pen(h)
  const f = Math.round(t * 60)
  if (!end) {
    const zoom = track(f, [
      [28, 0.52],
      [40, 0.85],
      [52, 0.975],
      [65, 1],
      [234, 1],
      [246, 0.86],
      [257, 0.55],
      [268, 0.37],
    ])
    const switcher = smoothStep(f, 91, 100),
      back = smoothStep(f, 108, 119)
    return group()
      .style({ fill: "#010510" })
      .children(
        h.pixels.geometry(size).source(Opening.with({ frame: f }), { field: photo(art.sky) }),
        group()
          .style({
            opacity: smoothStep(f, 26, 30) * (1 - smoothStep(f, 254, 261)),
            transform: { scale: zoom },
            translate: {
              x: 140 * smoothStep(f, 236, 269),
              y: 65 * smoothStep(f, 236, 269) - 72 * (1 - smoothStep(f, 27, 50)),
            },
          })
          .children(
            text("GPT-6", 337, 357, 93, "#fff", bold),
            text(f < 109 ? ".2" : ".3", 607, 357, 93, "#fff", bold).style({
              opacity: 1 - switcher + back,
              blur: 5 * (switcher - back),
            }),
            text("Astra", 713, 357, 93, "#fff", bold),
          ),
        box(0, 0, 1280, 720, line("#bacee7", "#ecf9ff", 720)).style({
          opacity: 0.82 * (1 - smoothStep(f, 21, 35) + smoothStep(f, 251, 268)),
        }),
        f < 31 &&
          text("GPT-6.2 Astra", 640, 298, 48, "#1c2530", medium, true).style({
            opacity: smoothStep(f, 18, 23) * (1 - smoothStep(f, 24, 27)),
          }),
        f >= 260 &&
          text("GPT-6.3 Astra", 777, 422, 36, "#15232e", medium, true).style({
            opacity: smoothStep(f, 260, 263) * (1 - smoothStep(f, 265, 269)),
          }),
      )
  }
  const logo = easeOutCubic(f, 4441, 4468)
  if (f >= 4426) {
    return group()
      .style({ fill: "#020304" })
      .children(
        dot(640, 360, 23, "#fff").style({ opacity: 1 - smoothStep(f, 4441, 4446) }),
        h.image
          .source(art.mark)
          .geometry(geo(546, 266, 188, 188))
          .style({
            opacity: smoothStep(f, 4442, 4447),
            transform: { scale: 0.2 + 0.8 * logo, rotation: -120 * (1 - logo) },
          }),
      )
  }
  const mx = track(f, [
    [3776, 69],
    [3796, 81],
    [3820, 138],
    [3840, 196],
    [3859, 222],
    [3880, 234],
    [3900, 228],
    [3920, 216],
    [3940, 197],
    [3960, 184],
    [4000, 150],
    [4040, 118],
    [4080, 78],
    [4100, 58],
    [4120, 28],
    [4148, -34],
  ])
  const my = track(f, [
    [3776, 135],
    [3824, 122],
    [3860, 127],
    [3924, 134],
    [4000, 133],
    [4100, 117],
    [4148, 94],
  ])
  const mr = track(f, [
    [3776, 2.7],
    [3808, 3.3],
    [3825, 6.6],
    [3840, 13],
    [3860, 31],
    [3880, 48],
    [3900, 58],
    [3920, 60],
    [3940, 53],
    [3960, 46],
    [3980, 40],
    [4000, 35],
    [4040, 28],
    [4100, 26],
    [4148, 24],
  ])
  const ex = track(f, [
    [3940, 639],
    [3960, 596],
    [3980, 550],
    [4000, 504],
    [4020, 460],
    [4040, 416],
    [4060, 367],
    [4080, 323],
    [4100, 280],
    [4120, 230],
    [4140, 170],
    [4160, 120],
    [4180, 75],
    [4200, 29],
    [4220, -15],
    [4240, -69],
    [4265, -126],
    [4290, -196],
  ])
  const ey = track(f, [
    [3940, 223],
    [4000, 202],
    [4040, 175],
    [4100, 140],
    [4140, 117],
    [4180, 101],
    [4250, 61],
  ])
  const er = track(f, [
    [3940, 159],
    [4000, 157],
    [4040, 161],
    [4100, 146],
    [4140, 143],
    [4200, 137],
    [4260, 127],
  ])
  const dx = track(f, [
    [3825, 57],
    [3860, 40],
    [3880, 20],
    [3926, 0],
    [3960, -16],
    [4000, -50],
    [4040, -49],
    [4095, -33],
  ])
  const dy = track(f, [
    [3825, 155],
    [3840, 94],
    [3860, 55],
    [3880, 27],
    [3919, 0],
    [3940, 1],
    [3980, 31],
    [4010, 52],
    [4040, 80],
    [4060, 118],
    [4095, 194],
  ])
  const hand = group((dx * 8) / 3 - 95, (dy * 8) / 3 + 159, 600, 600)
    .style({
      opacity: smoothStep(f, 3823, 3841) * (1 - smoothStep(f, 4060, 4095)),
      transform: { rotation: 24 + 22 * (1 - smoothStep(f, 3850, 3903)) + 4 * Math.sin(f * 0.05) },
    })
    .children(f > 3823 && f < 4096 && glove(h, t, end.post))
  const title = smoothStep(f, 4287, 4308) * (1 - smoothStep(f, 4387, 4402))
  const cluster = h.pixels.geometry(size).source(Galaxy.with({ frame: f }))
  const map = (image: typeof art.sky) => Video.texture({ width: 2048, height: 1024 }, photo(image, 0, 0, 2048, 1024))
  return group()
    .style({ fill: "#020304" })
    .children(
      f < 4270
        ? h.pixels
            .geometry(size)
            .source(Lens.with({ frame: f, mx, my, mr, ex, ey, er, stage }), {
              stars: photo(art.sky),
              hand,
              horizon: cluster,
              moon: map(art.moon),
              earth: map(art.globe),
              cities: map(art.lights),
              clouds: map(art.clouds),
            })
        : group()
            .style({ opacity: 1 - smoothStep(f, 4409, 4426) })
            .children(cluster),
      f < 3820 && box(0, 0, 1280, 720, "#fff").style({ opacity: 1 - smoothStep(f, 3775, 3803) }),
      f < 3808 &&
        dot((mx * 8) / 3, (my * 8) / 3, (mr * 8) / 3, "#0c0d0f").style({ opacity: 1 - smoothStep(f, 3797, 3808) }),
      title > 0 &&
        group()
          .style({ opacity: title })
          .children(
            text("GPT-6.3", 640, 51 - 20 * (1 - title), 62, "#fff", heavy, true),
            text("Astra", 640, 604 + 50 * (1 - title), 196, "#fff", bold, true),
          ),
      f >= 4408 && dot(640, 360, 23 * smoothStep(f, 4408, 4423), "#fff"),
    )
}
