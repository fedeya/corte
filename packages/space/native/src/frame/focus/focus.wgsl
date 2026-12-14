// Depth of field: each sample spread over a disc as wide as it's out of focus, gathered back. A
// sharp thing in front keeps its edge; a blurred one in front spreads over what's behind it.

@group(0) @binding(1) var image_map: texture_2d<f32>;
@group(0) @binding(2) var depth_map: texture_2d<f32>;
@group(0) @binding(3) var reach_map: texture_2d<f32>;

@fragment
fn fs_focus(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let reach = textureLoad(reach_map, pixel / 16, 0).rg;
  let radius = min(reach.x, 64.0);
  let own_color = textureLoad(image_map, pixel, 0);
  if (radius < 0.5) {
    return own_color;
  }
  let z = textureLoad(depth_map, pixel, 0).r;
  let own = disc(z);
  // A tap behind this pixel is capped by its own disc. A closer tap can
  // exceed that only on the near side of the focal plane. Allow for the
  // tile's half-float rounding (one unit at 64 pixels is 1/16 pixel).
  let limit = max(own, reach.y + 0.0625) + 0.5;
  // The taps this exposure gathers of a spiral the shutter's exposures gather together.
  let taps = exposure_share(select(64, select(32, 16, radius < 3.0), radius < 10.0), 8);
  let angle = noise(position.xy) * 6.2831853;
  var sum = own_color;
  var weight = 1.0;
  for (var tap = 0; tap < taps.x; tap++) {
    let index = exposure_index(tap);
    let k = sqrt((f32(index) + 0.5) / f32(taps.y));
    let apart = k * radius;
    // The spiral only grows. Keep its spacing even when the tail contributes nothing.
    if (apart > limit) { break; }
    let around = f32(index) * 2.39996 + angle;
    let offset = vec2<f32>(cos(around), sin(around)) * k * radius;
    let at = clamp(pixel + vec2<i32>(round(offset)), vec2<i32>(0), vec2<i32>(frame.size) - vec2<i32>(1));
    let there_z = textureLoad(depth_map, at, 0).r;
    // It reaches this sample if its own disc is that wide; behind this sample, only as far as this one's is.
    var reaches = disc(there_z) - apart + 0.5;
    if (there_z > z) {
      reaches = min(reaches, own - apart + 0.5);
    }
    reaches = clamp(reaches, 0.0, 1.0);
    sum += textureLoad(image_map, at, 0) * reaches;
    weight += reaches;
  }
  return sum / weight;
}
