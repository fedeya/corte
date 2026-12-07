// The widest blur in each tile of 16 by 16 samples, which bounds how far the focus gathers from.

@group(0) @binding(1) var depth_map: texture_2d<f32>;
@group(0) @binding(2) var normal_map: texture_2d<f32>;

@fragment
fn fs_tiles(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let origin = vec2<i32>(position.xy) * 16;
  var widest = 0.0;
  for (var dy = 0; dy < 16; dy++) {
    for (var dx = 0; dx < 16; dx++) {
      let at = origin + vec2<i32>(dx, dy);
      if (at.x >= i32(frame.size.x) || at.y >= i32(frame.size.y)) {
        continue;
      }
      let covered = textureLoad(normal_map, at, 0).w > 0.5;
      widest = max(widest, disc(textureLoad(depth_map, at, 0).r, covered));
    }
  }
  return vec4<f32>(widest);
}
