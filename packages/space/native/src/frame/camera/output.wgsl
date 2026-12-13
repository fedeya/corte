// The view is assembled in premultiplied linear light. Shader maps use straight color.
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var normals: texture_2d<f32>;
@group(0) @binding(3) var depths: texture_2d<f32>;

@fragment
fn read_color(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let c = textureLoad(image, vec2i(p.xy), 0);
  return vec4f(c.rgb / max(c.a, 1e-8), c.a);
}

@fragment
fn read_depth(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(p.xy);
  let valid = textureLoad(normals, pixel, 0).w > 0.5;
  return vec4f(select(0.0, textureLoad(depths, pixel, 0).r, valid), select(0.0, 1.0, valid), 0.0, 0.0);
}

@fragment
fn read_normal(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let n = textureLoad(normals, vec2i(p.xy), 0);
  return vec4f(n.xyz, min(n.w, 1.0));
}

@fragment
fn read_mask(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let mode = textureLoad(normals, vec2i(p.xy), 0).w;
  return vec4f(select(0.0, 1.0, floor((mode - 1.0) * 0.5) == frame.mask_layer));
}
