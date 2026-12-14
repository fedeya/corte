// Depth of field: each sample spread over a disc as wide as it's out of focus, gathered back. A
// sharp thing in front keeps its edge; a blurred one in front spreads over what's behind it.

@group(0) @binding(1) var image_map: texture_2d<f32>;
@group(0) @binding(2) var depth_map: texture_2d<f32>;
@group(0) @binding(3) var normal_map: texture_2d<f32>;
@group(0) @binding(4) var reach_map: texture_2d<f32>;

@fragment
fn fs_focus(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let radius = min(textureLoad(reach_map, pixel / 16, 0).r, 64.0);
  let own_color = textureLoad(image_map, pixel, 0);
  if (radius < 0.5) {
    return own_color;
  }
  let covered = textureLoad(normal_map, pixel, 0).w > 0.5;
  let z = select(1e30, textureLoad(depth_map, pixel, 0).r, covered);
  let own = disc(z, covered);
  // The taps this exposure gathers of a spiral the shutter's exposures gather together.
  let taps = exposure_share(select(64, select(32, 16, radius < 3.0), radius < 10.0), 8);
  let angle = noise(position.xy) * 6.2831853;
  var sum = own_color;
  var weight = 1.0;
  for (var tap = 0; tap < taps.x; tap++) {
    let index = exposure_index(tap);
    let k = sqrt((f32(index) + 0.5) / f32(taps.y));
    let around = f32(index) * 2.39996 + angle;
    let offset = vec2<f32>(cos(around), sin(around)) * k * radius;
    let at = clamp(pixel + vec2<i32>(round(offset)), vec2<i32>(0), vec2<i32>(frame.size) - vec2<i32>(1));
    let apart = k * radius;
    let there_covered = textureLoad(normal_map, at, 0).w > 0.5;
    let there_z = select(1e30, textureLoad(depth_map, at, 0).r, there_covered);
    // It reaches this sample if its own disc is that wide; behind this sample, only as far as this one's is.
    var reaches = disc(there_z, there_covered) - apart + 0.5;
    if (there_z > z) {
      reaches = min(reaches, own - apart + 0.5);
    }
    reaches = clamp(reaches, 0.0, 1.0);
    sum += textureLoad(image_map, at, 0) * reaches;
    weight += reaches;
  }
  return sum / weight;
}
