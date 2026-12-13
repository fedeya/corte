// A vertex and the thing it belongs to, and where it lands in the world: bent by its joints
// when the thing has a skin, then placed. Each module that uses it declares `palette`. And what
// the mesh's surface says of its own, which the scene and the shadow maps cut it out by.

// As `SurfaceUniform` in layout.rs lays it out.
struct Surface {
  // The color it glows in, linear, times its glow map, and 1 when it glows in that rather than in
  // its own color.
  glow: vec3<f32>,
  glows: f32,
  // The alpha below which its picture cuts it out; 0 reads no alpha.
  cutoff: f32,
  // 1 when its picture's alpha is how much light it lets through, which a cutoff only cuts its
  // shadow by; 0 when what the cutoff keeps is whole.
  blends: f32,
}

// What the mesh's surface says of its own.
@group(2) @binding(5) var<uniform> own: Surface;

// The alpha its picture is read with: none at all, as if opaque, where its surface reads none.
fn alpha_of(texel: vec4<f32>) -> f32 {
  return select(texel.a, 1.0, own.cutoff <= 0.0);
}

// How much of it shows when it's drawn with what's behind it: its picture's alpha where it blends,
// and else all of it where its alpha reaches the cutoff and none where it doesn't, as when opaque.
fn clear_alpha_of(texel: vec4<f32>) -> f32 {
  let alpha = alpha_of(texel);
  return select(select(0.0, 1.0, alpha >= own.cutoff), alpha, own.blends > 0.5);
}

struct Vertex {
  // Where it is, and in w its index in the mesh it was cut from: what a morph's, a field's or a
  // cloud's rows are found by.
  @location(0) position: vec4<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  // Its linear color, and its alpha, which its surface's alpha reads.
  @location(3) color: vec4<f32>,
  @location(4) joints: vec4<f32>,
  @location(5) weights: vec4<f32>,
  // The way its texture's `u` grows, and in w which side its `v` goes: what a normal map tilts by.
  @location(15) tangent: vec4<f32>,
}

// A thing: three rows of its matrix, three of the one that turns its normals (n0.w how much
// clear coat it has, n1.w the coat's roughness), its color and opacity, its material, and its skin.
struct Instance {
  @location(6) m0: vec4<f32>,
  @location(7) m1: vec4<f32>,
  @location(8) m2: vec4<f32>,
  @location(9) n0: vec4<f32>,
  @location(10) n1: vec4<f32>,
  @location(11) n2: vec4<f32>,
  @location(12) tint: vec4<f32>,
  // Roughness, metalness, emission, toon bands.
  @location(13) material: vec4<f32>,
  // x where its skin's joints start in the palette, or -1 without a skin; y how much its normal
  // map tilts its normals, 0 without one; z dielectric index when shiny, -1 when matte, -2 minus the optical palette index for glass; w four times the layer plus one when unlit and two when ignoring shadows.
  @location(14) extra: vec4<f32>,
}

struct Placed {
  tint: vec4f,
  local_position: vec3f,
  uv: vec2<f32>,
  color: vec4<f32>,
  position: vec3<f32>,
  normal: vec3<f32>,
  // Its tangent in the world, w flipped where the thing is mirrored.
  tangent: vec4<f32>,
}

// A vertex in the world: bent by its joints when the thing has a skin, then placed.
fn place(vertex: Vertex, instance: Instance) -> Placed {
  var p = vec4<f32>(vertex.position.xyz, 1.0);
  var n = vertex.normal;
  var t = vertex.tangent.xyz;
  var skin = instance.extra.x;
  var out: Placed;
  out.uv = vertex.uv;
  out.tint = instance.tint;
  out.color = vertex.color;
  // -2 - offset selects a block of rest-space samples. Each carries the
  // derivative, the new position and the joint offset for the next step.
  if (skin < -1.5) {
    let index = u32(vertex.position.w);
    var sample = palette[u32(-skin - 2.0) + index];
    // Morph rows hold a posed position, normal, tangent delta, UV and linear
    // color. Alpha plus one distinguishes them from field derivatives. The
    // next offset selects a field on that shape, its joints, or neither.
    if (sample[0].w >= 1.0) {
      p = vec4<f32>(sample[0].xyz, 1.0);
      n = sample[1].xyz;
      t += sample[2].xyz;
      out.uv = vec2<f32>(sample[1].w, sample[2].w);
      out.color = vec4<f32>(sample[3].xyz, sample[0].w - 1.0);
      skin = sample[3].w;
      if (skin < -1.5) {
        sample = palette[u32(-skin - 2.0) + index];
      }
    }
    if (skin < -1.5) {
      let x = sample[0].xyz;
      let y = sample[1].xyz;
      let z = sample[2].xyz;
      p = vec4<f32>(sample[3].xyz, 1.0);
      n = mat3x3<f32>(cross(y,z), cross(z,x), cross(x,y)) * n;
      t = mat3x3<f32>(x,y,z) * t;
      skin = sample[3].w;
    }
  }
  // A vertex its skin doesn't weigh, such as a part of the model no bone moves, stays put.
  let weighed = vertex.weights.x + vertex.weights.y + vertex.weights.z + vertex.weights.w;
  if (skin >= 0.0 && weighed > 1e-4) {
    let base = u32(skin);
    var skinned = vec4<f32>(0.0);
    var turned = vec3<f32>(0.0);
    var along = vec3<f32>(0.0);
    for (var k = 0u; k < 4u; k++) {
      let weight = vertex.weights[k];
      if (weight > 0.0) {
        let joint = palette[base + u32(vertex.joints[k])];
        let linear = mat3x3<f32>(joint[0].xyz, joint[1].xyz, joint[2].xyz);
        skinned += weight * (joint * p);
        turned += weight * (linear * n);
        along += weight * (linear * t);
      }
    }
    p = vec4<f32>(skinned.xyz / weighed, 1.0);
    n = turned;
    t = along;
  }
  // @film-vertex
  out.local_position = p.xyz;
  out.position = vec3<f32>(dot(instance.m0, p), dot(instance.m1, p), dot(instance.m2, p));
  out.normal = vec3<f32>(dot(instance.n0.xyz, n), dot(instance.n1.xyz, n), dot(instance.n2.xyz, n));
  // A tangent lies along the surface: it turns as the surface's points do, not as its normals.
  // Mirrored, the side the picture's `v` goes is the other one.
  let mirror = sign(determinant(mat3x3<f32>(instance.m0.xyz, instance.m1.xyz, instance.m2.xyz)));
  out.tangent = vec4<f32>(dot(instance.m0.xyz, t), dot(instance.m1.xyz, t), dot(instance.m2.xyz, t), vertex.tangent.w * mirror);
  return out;
}
