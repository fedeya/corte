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
}

@vertex
fn vs_shadow(vertex: Vertex, instance: Instance) -> Caster {
  var out: Caster;
  out.clip = cast_from.view_proj * vec4<f32>(place(vertex, instance).position, 1.0);
  out.uv = vertex.uv;
  return out;
}

@fragment
fn fs_shadow(in: Caster) {
  if (alpha_of(textureSample(albedo_map, albedo_sampler, in.uv)) < own.cutoff) {
    discard;
  }
}
