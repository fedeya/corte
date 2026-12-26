// One level of the solid depths from the one before it: the nearest of the texels it stands for.
@group(0) @binding(0) var finer: texture_2d<f32>;

@vertex
fn vs_full(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let x = f32((index << 1u) & 2u);
  let y = f32(index & 2u);
  return vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
}

@fragment
fn fs_nearest(@builtin(position) position: vec4f) -> @location(0) f32 {
  let size = textureDimensions(finer);
  let texel = vec2u(position.xy);
  let low = texel * 2u;
  // Levels halve rounding down: the last texel of an odd side stands for three, so none is left out.
  let high = select(min(low + 1u, size - 1u), size - 1u, texel + 1u >= max(size / 2u, vec2u(1u)));
  var nearest = bitcast<f32>(0x7f7fffffu);
  for (var y = low.y; y <= high.y; y++) {
    for (var x = low.x; x <= high.x; x++) {
      nearest = min(nearest, textureLoad(finer, vec2u(x, y), 0).r);
    }
  }
  return nearest;
}
