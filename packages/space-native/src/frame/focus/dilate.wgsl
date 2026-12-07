// A tile's reach: the widest blur in it and the tiles round it.

@group(0) @binding(1) var tiles_map: texture_2d<f32>;

@fragment
fn fs_dilate(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let tile = vec2<i32>(position.xy);
  let size = vec2<i32>(textureDimensions(tiles_map));
  var widest = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let at = tile + vec2<i32>(dx, dy);
      if (at.x >= 0 && at.y >= 0 && at.x < size.x && at.y < size.y) {
        widest = max(widest, textureLoad(tiles_map, at, 0).r);
      }
    }
  }
  return vec4<f32>(widest);
}
