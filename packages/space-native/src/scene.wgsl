// The world's things: drawn into the shadow map from the light, and lit into the frame's samples.

struct Frame {
  view_proj: mat4x4<f32>,
  // World to view: x right, y up, z forward, in world units.
  view: mat4x4<f32>,
  light_view_proj: mat4x4<f32>,
  // xyz toward the sun; w the ambient share.
  toward: vec4<f32>,
  sun: vec4<f32>,
  sky: vec4<f32>,
  ground: vec4<f32>,
  // x 1 when shadows are on, y world units a texel, z the edge's spread in texels, w the map's size.
  shadow: vec4<f32>,
  // x the light's depth range in world units, for bias.
  shadow_depth: vec4<f32>,
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var shadow_map: texture_depth_2d;
@group(0) @binding(2) var shadow_sampler: sampler_comparison;

@group(1) @binding(0) var albedo_map: texture_2d<f32>;
@group(1) @binding(1) var albedo_sampler: sampler;

struct Vertex {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) color: vec3<f32>,
}

// A thing's placement: three rows of its matrix, three rows of the matrix that turns its
// normals, and its color.
struct Instance {
  @location(4) m0: vec4<f32>,
  @location(5) m1: vec4<f32>,
  @location(6) m2: vec4<f32>,
  @location(7) n0: vec4<f32>,
  @location(8) n1: vec4<f32>,
  @location(9) n2: vec4<f32>,
  @location(10) tint: vec4<f32>,
}

struct Lit {
  @builtin(position) clip: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) color: vec3<f32>,
  @location(4) depth: f32,
}

fn place(position: vec3<f32>, instance: Instance) -> vec3<f32> {
  let p = vec4<f32>(position, 1.0);
  return vec3<f32>(dot(instance.m0, p), dot(instance.m1, p), dot(instance.m2, p));
}

@vertex
fn vs_scene(vertex: Vertex, instance: Instance) -> Lit {
  let world = place(vertex.position, instance);
  var out: Lit;
  out.clip = frame.view_proj * vec4<f32>(world, 1.0);
  out.world = world;
  out.normal = vec3<f32>(dot(instance.n0.xyz, vertex.normal), dot(instance.n1.xyz, vertex.normal), dot(instance.n2.xyz, vertex.normal));
  out.uv = vertex.uv;
  out.color = vertex.color * instance.tint.rgb;
  out.depth = (frame.view * vec4<f32>(world, 1.0)).z;
  return out;
}

// Noise that turns a pattern a different way at each pixel, the same every time.
fn noise(pixel: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(pixel, vec2<f32>(0.06711056, 0.00583715))));
}

const TAPS = array<vec2<f32>, 20>(
  vec2<f32>(0.85, 0.0), vec2<f32>(0.0, 0.85), vec2<f32>(-0.85, 0.0), vec2<f32>(0.0, -0.85),
  vec2<f32>(0.1768, 0.0), vec2<f32>(-0.2266, 0.2071), vec2<f32>(0.0331, -0.3938), vec2<f32>(0.2936, 0.3424),
  vec2<f32>(-0.5108, -0.0880), vec2<f32>(0.4523, -0.3456), vec2<f32>(-0.1300, 0.5976), vec2<f32>(-0.3657, -0.5486),
  vec2<f32>(0.6929, 0.1797), vec2<f32>(-0.6585, 0.3500), vec2<f32>(0.2394, -0.7255), vec2<f32>(0.3528, 0.7370),
  vec2<f32>(-0.7810, -0.3125), vec2<f32>(0.8370, -0.2654), vec2<f32>(-0.3830, 0.8350), vec2<f32>(-0.1915, -0.9479),
);

// The share of sunlight that reaches a point: four taps far apart first, which settle most
// points, then the rest where they disagree, at the edge of a shadow.
fn sunlit(world: vec3<f32>, normal: vec3<f32>, lambert: f32, pixel: vec2<f32>) -> f32 {
  let texel = frame.shadow.y;
  let radius = frame.shadow.z;
  let size = frame.shadow.w;
  let pushed = world + normal * texel * 1.5;
  let clip = frame.light_view_proj * vec4<f32>(pushed, 1.0);
  let uv = vec2<f32>(clip.x * 0.5 + 0.5, 0.5 - clip.y * 0.5);
  if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0))) {
    return 1.0;
  }
  let slope = min(4.0, sqrt(max(0.0, 1.0 - lambert * lambert)) / max(lambert, 0.05));
  let bias = texel * (1.0 + min(radius, 6.0) * slope * 0.5) / frame.shadow_depth.x;
  let reference = clip.z - bias;
  let angle = noise(pixel) * 6.2831853;
  let turn = mat2x2<f32>(cos(angle), sin(angle), -sin(angle), cos(angle));
  var lit = 0.0;
  for (var index = 0; index < 20; index++) {
    let offset = turn * TAPS[index] * radius / size;
    lit += textureSampleCompareLevel(shadow_map, shadow_sampler, uv + offset, reference);
    if (index == 3 && (lit < 0.01 || lit > 3.99)) {
      return lit / 4.0;
    }
  }
  return lit / 20.0;
}

struct Samples {
  @location(0) color: vec4<f32>,
  // The view-space normal, and 1 where something is drawn.
  @location(1) normal: vec4<f32>,
  @location(2) depth: f32,
}

@fragment
fn fs_scene(in: Lit, @builtin(front_facing) front: bool) -> Samples {
  let texel = textureSample(albedo_map, albedo_sampler, in.uv);
  if (texel.a < 0.5) {
    discard;
  }
  // A face seen from behind, drawn on both sides, is lit by its other side.
  var normal = normalize(in.normal);
  if (!front) {
    normal = -normal;
  }
  let lambert = dot(normal, frame.toward.xyz);
  var direct = max(lambert, 0.0);
  if (direct > 0.0 && frame.shadow.x > 0.5) {
    direct *= sunlit(in.world, normal, lambert, in.clip.xy);
  }
  let ambient = frame.toward.w;
  let surround = mix(frame.ground.rgb, frame.sky.rgb, 0.5 + 0.5 * normal.y);
  let light = ambient * surround + (1.0 - ambient) * frame.sun.rgb * direct;
  var out: Samples;
  out.color = vec4<f32>(texel.rgb * in.color * light, 1.0);
  out.normal = vec4<f32>((frame.view * vec4<f32>(normal, 0.0)).xyz, 1.0);
  out.depth = in.depth;
  return out;
}

// The shadow map: depth only, from the light, with a texture's holes left out.

struct Cast {
  @builtin(position) clip: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

@vertex
fn vs_shadow(vertex: Vertex, instance: Instance) -> Cast {
  var out: Cast;
  out.clip = frame.light_view_proj * vec4<f32>(place(vertex.position, instance), 1.0);
  out.uv = vertex.uv;
  return out;
}

@fragment
fn fs_shadow(in: Cast) {
  if (textureSample(albedo_map, albedo_sampler, in.uv).a < 0.5) {
    discard;
  }
}
