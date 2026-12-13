// A face of a capture drawn, kept in its cubes: what it sees as the composite left it,
// premultiplied, its alpha how much of the sky that hides; and how far that is from the capture's
// middle, which is the face's eye. The second channel holds the sampling weight.

@group(0) @binding(1) var first: texture_2d<f32>;
@group(0) @binding(2) var second: texture_2d<f32>;

@fragment
fn store_color(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  return textureLoad(first, vec2<i32>(position.xy), 0);
}

// `first` the nearest depth along the face's axis, glass included, which starts at f32::MAX on
// empty rays; `second` the nearest solid surface's normal, seen from the face. How far what's there
// is, in red; in green the weight the reflections filter by, 1 where something is; and in blue and
// alpha which way it faces in the world, folded onto a square as octahedral normals are, for the
// gather's patches.
@fragment
fn store_distance(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let z = textureLoad(first, pixel, 0).r;
  if (z > 1e30) { return vec4f(0.0); }
  let seen = textureLoad(second, pixel, 0).xyz;
  let facing = frame.right * seen.x + frame.up * seen.y + frame.forward * seen.z;
  return vec4<f32>(min(length(view_at(position.xy, z)), 60000.0), 1.0, folded(facing));
}

// A direction folded onto a square from -1 to 1, as Cigolle et al.'s octahedral encoding has it.
fn folded(direction: vec3f) -> vec2f {
  let n = direction / max(abs(direction.x) + abs(direction.y) + abs(direction.z), 1e-12);
  if (n.z >= 0.0) {
    return n.xy;
  }
  return (1.0 - abs(n.yx)) * select(vec2f(-1.0), vec2f(1.0), n.xy >= vec2f(0.0));
}
