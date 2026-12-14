// A level of what a capture sees, from the level before it, a face at a time: each texel the
// average of the nine directions round its own, a texel of this level apart, read from the twice
// as sharp level before it across the faces' seams, so each level is as blurred again as its
// texels are wide, the roughest a cube of one texel a face.

struct Level {
  // The face, as cubes number them: +x, -x, +y, -y, +z, -z; and this level's texels a side.
  face: u32,
  size: f32,
}

@group(0) @binding(0) var<uniform> level: Level;
@group(0) @binding(1) var before: texture_cube<f32>;
@group(0) @binding(2) var blur_sampler: sampler;

@vertex
fn vs_full(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
  let x = f32((index << 1u) & 2u);
  let y = f32(index & 2u);
  return vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
}

// The direction through a point of the face, `s` across it and `t` down it, each from -1 to 1, as
// a cube's faces are laid out.
fn toward(face: u32, s: f32, t: f32) -> vec3<f32> {
  switch face {
    case 0u: { return vec3<f32>(1.0, -t, -s); }
    case 1u: { return vec3<f32>(-1.0, -t, s); }
    case 2u: { return vec3<f32>(s, 1.0, t); }
    case 3u: { return vec3<f32>(s, -1.0, -t); }
    case 4u: { return vec3<f32>(s, -t, 1.0); }
    default: { return vec3<f32>(-s, -t, -1.0); }
  }
}

@fragment
fn fs_blur(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let texel = 2.0 / level.size;
  let center = position.xy * texel - 1.0;
  var sum = vec4<f32>(0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let weight = f32((2 - abs(x)) * (2 - abs(y)));
      let at = center + vec2<f32>(f32(x), f32(y)) * texel;
      sum += weight * textureSampleLevel(before, blur_sampler, toward(level.face, at.x, at.y), 0.0);
    }
  }
  return sum / 16.0;
}
