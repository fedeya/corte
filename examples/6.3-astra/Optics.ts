import { Space } from "corte-video"
import { Schema } from "effect"

export const road = Space.layer("Pavement")

// The road is the only surface that can ripple. Reject displaced samples
// landing on a tire or a barrier, even when they share the same screen row.
const asphaltInput = Space.input.layer("asphalt")
export const wetRoad = Space.post("WetRoad", {
  params: Schema.Struct({ frame: Schema.Finite, tunnel: Schema.Finite }),
  wgsl: Space.wgsl`
    let uv=input.screenUV;
    if(${asphaltInput.sample}(uv)>.5){
      let z=depthAt(uv);
      if(z.hit){
        let p=uv*vec2f(44.,162.)-vec2f(.15,1.69)*params.frame;
        var r=0.;
        for(var j=0;j<3;j++){
          let q=p*pow(2.21,f32(j));
          let t=smoothstep(vec2f(0.),vec2f(1.),fract(q));
          let k=dot(floor(q),vec2f(19.17,67.31));
          let h=fract(sin(k+vec4f(0.,19.17,67.31,86.48))*4539.47)-.5;
          r+=mix(mix(h.x,h.y,t.x),mix(h.z,h.w,t.x),t.y)*pow(.64,f32(j));
        }
        let offset=vec2f(.004,.017)*r*(1.-smoothstep(6.,31.,z.distance));
        let ray=(uv-vec2f(.5,.46))*.009;
        var c=pixel.rgb;
        var w=1.;
        for(var i=-2;i<=2;i++){
          let q=uv+offset+ray*f32(i);
          let keep=${asphaltInput.sample}(q);
          c+=colorAt(q).rgb*keep;
          w+=keep;
        }
        c=c/w*(1.06+r*.36)+mix(vec3f(.012,.018,.024),vec3f(.072,.052,.042),params.tunnel)*(.88+r*.6);
        pixel=vec4f(c,pixel.a);
      }
    }`,
})

// Bright pin lights scatter horizontally through water on the lens.
// The camera still holds linear highlights here, before bloom and tone mapping.
export const wetLens = Space.post("WetLens", {
  params: Schema.Struct({ strength: Schema.Finite }),
  wgsl: Space.wgsl`
    let uv=input.screenUV;
    var spread=vec3f(0.);
    for(var i=1;i<=7;i++){
      let k=f32(i);
      let d=vec2f(.00141*k*k,.00041*sin(k));
      let a=colorAt(uv+d).rgb;
      let b=colorAt(uv-d).rgb;
      spread+=(max(a-vec3f(.68),vec3f(0.))+max(b-vec3f(.68),vec3f(0.)))/(4.+k*k);
    }
    let c=pixel.rgb;
    let contrast=vec3f(1.06,1.,.97);
    let rim=smoothstep(.36,.72,length(uv-.5));
    pixel=vec4f((c*contrast+params.strength*spread)*(1.-.21*rim),pixel.a);`,
})

// Soften distant contrast while keeping the gripper in focus.
export const workshopCamera = Space.post("WorkshopCamera", {
  params: Schema.Struct({ distance: Schema.Finite, day: Schema.Finite }),
  wgsl: Space.wgsl`
    let uv=input.screenUV;
    let z=depthAt(uv);
    let n=normalAt(uv);
    let side=length((uv-.5)*vec2f(1.08,.91));
    let back=select(0.,smoothstep(.6,3.7,z.distance-params.distance),z.hit);
    let reflection=pow(1.-abs(clamp(n.z,-1.,1.)),3.);
    let grain=fract(52.982*fract(dot(uv*input.screenSize,vec2f(.06711,.00584))))-.5;
    var c=pixel.rgb;
    c=mix(c,vec3f(dot(c,vec3f(.2126,.7152,.0722))),.15);
    c*=mix(vec3f(.94,.98,1.),vec3f(.89,.92,.94),params.day);
    c*=1.-.32*smoothstep(.22,.74,side);
    c+=vec3f(.004,.006,.009)*(.66+reflection)+vec3f(.029,.031,.032)*back;
    c+=grain*(.004+.049*c);
    pixel=vec4f(max(c,vec3f(0.)),pixel.a);`,
})

// Add a fine weave and cool rim light to the rendered glove.
export const suitFabric = Space.post("SuitFabric", {
  wgsl: Space.wgsl`
    let uv=input.screenUV;
    let n=normalAt(uv);
    let facing=clamp(n.z,0.,1.);
    let weave=sin(uv.x*1150.+uv.y*622.)*sin(uv.y*986.-uv.x*643.);
    let edge=pow(1.-facing,2.8);
    let c=pixel.rgb*(.58+.37*facing+.082*weave)+vec3f(.083,.127,.192)*edge*max(0.,n.x);
    pixel=vec4f(c,pixel.a);`,
})
