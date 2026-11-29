// Outlines: a line where depth jumps or the surface turns sharply, or where things end.

@group(0) @binding(1) var image_map: texture_2d<f32>;
@group(0) @binding(2) var depth_map: texture_2d<f32>;
@group(0) @binding(3) var normal_map: texture_2d<f32>;

@fragment
fn fs_outline(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let image = textureLoad(image_map, pixel, 0);
  let here = textureLoad(normal_map, pixel, 0);
  let z = textureLoad(depth_map, pixel, 0).r;
  let width = frame.outline.w;
  var edge = 0.0;
  let reach = i32(ceil(width));
  for (var k = 0; k < 4; k++) {
    let directions = array<vec2<i32>, 4>(vec2<i32>(1, 0), vec2<i32>(-1, 0), vec2<i32>(0, 1), vec2<i32>(0, -1));
    let at = clamp(pixel + directions[k] * reach, vec2<i32>(0), vec2<i32>(frame.size.xy) - vec2<i32>(1));
    let there = textureLoad(normal_map, at, 0);
    let there_z = textureLoad(depth_map, at, 0).r;
    if ((here.w > 0.5) != (there.w > 0.5)) {
      // Where a thing ends, the line belongs to the thing.
      edge = max(edge, select(0.0, 1.0, here.w > 0.5));
      continue;
    }
    if (here.w < 0.5) {
      continue;
    }
    let jump = abs(there_z - z) / max(z, 1e-4);
    edge = max(edge, smoothstep(frame.outline_edges.x, frame.outline_edges.x * 2.0, jump));
    edge = max(edge, smoothstep(frame.outline_edges.y, frame.outline_edges.y + 0.2, 1.0 - dot(normalize(here.xyz), normalize(there.xyz))));
  }
  return vec4<f32>(mix(image.rgb, frame.outline.rgb * image.a, edge), image.a);
}
