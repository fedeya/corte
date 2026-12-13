// Shadow maps: depth only, from a light, with a texture's holes left out.

struct Cast {
  view_proj: mat4x4<f32>,
}

@group(0) @binding(0) var<uniform> cast_from: Cast;
@group(0) @binding(1) var<storage, read> palette: array<mat4x4<f32>>;
@group(1) @binding(0) var albedo_map: texture_2d<f32>;
@group(1) @binding(1) var albedo_sampler: sampler;

struct Caster {
  @builtin(position) clip: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) vertex_alpha: f32,
  @location(2) local_position: vec3f,
  @location(3) world: vec3f,
  @location(4) normal: vec3f,
  @location(5) tint: vec4f,
  // @film-fields
}

@vertex
fn vs_shadow(vertex: Vertex, instance: Instance) -> Caster {
  var out: Caster;
  let placed = place(vertex, instance);
  // @film-varyings
  out.world = placed.position;
  out.normal = placed.normal;
  out.clip = cast_from.view_proj * vec4<f32>(placed.position, 1.0);
  out.uv = placed.uv;
  out.local_position = placed.local_position;
  out.tint = placed.tint;
  out.vertex_alpha = placed.color.a;
  return out;
}

@fragment
fn fs_shadow(in: Caster) {
  // @film-cutout
  if (alpha_of(textureSample(albedo_map, albedo_sampler, in.uv) * in.vertex_alpha) < own.cutoff) {
    discard;
  }
}
