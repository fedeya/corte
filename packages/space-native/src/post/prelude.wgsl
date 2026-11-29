// What every pass after the scene shares: the frame's settings, and a triangle over the frame.

struct Post {
  // The samples' width and height, samples a side, and 1 over the exposures.
  size: vec4<f32>,
  // How view space projects: x and y scale, and 1 for perspective, 0 for orthographic.
  projection: vec4<f32>,
  // Occlusion: radius, strength, 1 when on.
  occlusion: vec4<f32>,
  // Fog: color, 1 when on.
  fog: vec4<f32>,
  // Fog: near, far.
  fog_range: vec4<f32>,
  // Background: color, 1 when painted.
  background: vec4<f32>,
  // Focus: distance, blur of what's infinitely far in samples, the widest blur, 1 when on.
  focus: vec4<f32>,
}

@group(0) @binding(0) var<uniform> post: Post;

@vertex
fn vs_full(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
  let x = f32((index << 1u) & 2u);
  let y = f32(index & 2u);
  return vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
}

fn noise(pixel: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(pixel, vec2<f32>(0.06711056, 0.00583715))));
}

// A sample's point in view space, from its pixel and depth.
fn view_at(pixel: vec2<f32>, z: f32) -> vec3<f32> {
  let ndc = vec2<f32>(pixel.x / post.size.x * 2.0 - 1.0, 1.0 - pixel.y / post.size.y * 2.0);
  let scale = select(1.0, z, post.projection.z > 0.5);
  return vec3<f32>(ndc.x * scale / post.projection.x, ndc.y * scale / post.projection.y, z);
}

// Where a point of view space lands, in pixels.
fn pixel_of(point: vec3<f32>) -> vec2<f32> {
  let scale = select(1.0, point.z, post.projection.z > 0.5);
  let ndc = vec2<f32>(point.x * post.projection.x / scale, point.y * post.projection.y / scale);
  return vec2<f32>((ndc.x * 0.5 + 0.5) * post.size.x, (0.5 - ndc.y * 0.5) * post.size.y);
}

// How wide, in samples, the blur of what's at depth `z` is; what nothing covers is infinitely far.
fn disc(z: f32, covered: bool) -> f32 {
  if (!covered) {
    return post.focus.y;
  }
  return min(post.focus.z, post.focus.y * abs(1.0 - post.focus.x / max(z, 1e-6)));
}
