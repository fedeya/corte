// A tile's reach: the widest blur in it and the tiles round it.

@group(0) @binding(1) var tiles_map: texture_2d<f32>;

@fragment
fn fs_dilate(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let tile = vec2<i32>(position.xy);
  let size = vec2<i32>(textureDimensions(tiles_map));
  var widest = vec2f(0.0);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let at = tile + vec2<i32>(dx, dy);
      if (at.x >= 0 && at.y >= 0 && at.x < size.x && at.y < size.y) {
        widest = max(widest, textureLoad(tiles_map, at, 0).rg);
      }
    }
  }
  // The spiral keeps the radius of the immediate neighbourhood. Its outer
  // taps can land farther away, so include those tiles in the near bound too.
  let span = i32(ceil(min(widest.x, 64.0) / 16.0));
  if (span > 1) {
    let low = max(tile - span, vec2i(0));
    let high = min(tile + span, size - 1);
    for (var y = low.y; y <= high.y; y++) {
      for (var x = low.x; x <= high.x; x++) {
        widest.y = max(widest.y, textureLoad(tiles_map, vec2i(x, y), 0).g);
      }
    }
  }
  return vec4f(widest, 0.0, 0.0);
}
