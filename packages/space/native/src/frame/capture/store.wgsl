// A face of a capture drawn, kept in its cubes: what it sees as the composite left it,
// premultiplied, its alpha how much of the sky that hides; and how far that is from the capture's
// middle, which is the face's eye. The second channel holds the sampling weight.

@group(0) @binding(1) var first: texture_2d<f32>;

@fragment
fn store_color(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  return textureLoad(first, vec2<i32>(position.xy), 0);
}

// The depth target starts at f32::MAX on empty rays.
@fragment
fn store_distance(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let z = textureLoad(first, vec2<i32>(position.xy), 0).r;
  if (z > 1e30) { return vec4f(0.0); }
  return vec4<f32>(min(length(view_at(position.xy, z)), 60000.0), 1.0, 0.0, 1.0);
}
