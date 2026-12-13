// A face of a capture drawn, kept in its cubes: what it sees as the composite left it,
// premultiplied, its alpha how much of the sky that hides; and how far that is from the capture's
// middle, which is the face's eye, or as far as a half float goes where nothing is.

@group(0) @binding(1) var first: texture_2d<f32>;
@group(0) @binding(2) var second: texture_2d<f32>;

@fragment
fn store_color(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  return textureLoad(first, vec2<i32>(position.xy), 0);
}

// `first` the nearest surfaces' normals, whose alpha says whether anything is drawn, and `second`
// their depths along the face's axis.
@fragment
fn store_distance(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  if (textureLoad(first, pixel, 0).w < 0.5) {
    return vec4<f32>(60000.0, 0.0, 0.0, 1.0);
  }
  let z = textureLoad(second, pixel, 0).r;
  return vec4<f32>(min(length(view_at(position.xy, z)), 60000.0), 0.0, 0.0, 1.0);
}
