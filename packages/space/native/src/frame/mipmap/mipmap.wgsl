// Fullscreen triangle for mipmap generation and Skia premultiplied-to-straight conversion.

@group(0) @binding(0) var source_map: texture_2d<f32>;

@vertex
fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
  let x = f32((index << 1u) & 2u) * 2.0 - 1.0;
  let y = 1.0 - f32(index & 2u) * 2.0;
  return vec4<f32>(x, y, 0.0, 1.0);
}

// Skia renders into premultiplied RGBA8 (sRGB bytes multiplied by alpha). Unpremultiply into
// straight bytes so Space samples colors as sRGB and alpha without dark translucent fringes.
@fragment
fn fs_unpremul(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let color = textureLoad(source_map, vec2<i32>(position.xy), 0);
  if (color.a <= 0.0) {
    return vec4<f32>(0.0);
  }
  return vec4<f32>(clamp(color.rgb / color.a, vec3<f32>(0.0), vec3<f32>(1.0)), color.a);
}

// Box-filter a 2x2 texel block from the previous mip level. When both views are Rgba8UnormSrgb,
// hardware decode/encode averages RGB in linear light and alpha linearly; when Rgba8Unorm, all
// channels average linearly.
@fragment
fn fs_downsample(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let limit = vec2<i32>(textureDimensions(source_map, 0)) - vec2<i32>(1, 1);
  let base = vec2<i32>(position.xy) * 2;
  let c00 = textureLoad(source_map, min(base + vec2<i32>(0, 0), limit), 0);
  let c10 = textureLoad(source_map, min(base + vec2<i32>(1, 0), limit), 0);
  let c01 = textureLoad(source_map, min(base + vec2<i32>(0, 1), limit), 0);
  let c11 = textureLoad(source_map, min(base + vec2<i32>(1, 1), limit), 0);
  return (c00 + c10 + c01 + c11) * 0.25;
}
