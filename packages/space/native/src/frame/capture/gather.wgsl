// What a capture sees, gathered into patches for the things of its group to be lit by: each face
// cut into CELLS by CELLS cells, each cell one patch, the light the surfaces in it send toward the
// capture's middle as if from one small surface. A patch holds that light times its area, in red,
// green and blue, and its area; the middle of what it covers, weighted by how bright each part is;
// and which way it faces, averaged over its area, shorter the less its parts agree. scene.wgsl's
// `bounced` adds them up, as Keller's instant radiosity adds the lamps it scatters, here placed
// where the capture saw each surface: what it hid from the capture's middle is hidden from them.

struct Gather {
  // The capture's middle, and the first row of the palette its patches are written to.
  center: vec3f,
  first: u32,
  // The capture's first layer in the array, the texels on a side of the level of its colors
  // read, and how many texels of its distances that is apart.
  layer: u32,
  side: u32,
  stride: u32,
  _pad: u32,
}

@group(0) @binding(0) var<uniform> gather: Gather;
@group(0) @binding(1) var colors: texture_2d_array<f32>;
@group(0) @binding(2) var distances: texture_2d_array<f32>;
@group(0) @binding(3) var<storage, read_write> patches: array<vec4f>;

// The direction through a point of a face, `s` across it and `t` down it, each from -1 to 1, as
// a cube's faces are laid out (blur.wgsl's `toward`).
fn toward(face: u32, s: f32, t: f32) -> vec3f {
  switch face {
    case 0u: { return vec3f(1.0, -t, -s); }
    case 1u: { return vec3f(-1.0, -t, s); }
    case 2u: { return vec3f(s, 1.0, t); }
    case 3u: { return vec3f(s, -1.0, -t); }
    case 4u: { return vec3f(s, -t, 1.0); }
    default: { return vec3f(-s, -t, -1.0); }
  }
}

// A direction folded onto a square by store.wgsl's `folded`, unfolded.
fn unfolded(square: vec2f) -> vec3f {
  var n = vec3f(square, 1.0 - abs(square.x) - abs(square.y));
  let t = max(-n.z, 0.0);
  n.x += select(t, -t, n.x >= 0.0);
  n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}

@compute @workgroup_size(CELLS, CELLS, 1)
fn gather_patches(@builtin(global_invocation_id) id: vec3u) {
  let face = id.z;
  let per = gather.side / CELLS;
  let texel = 2.0 / f32(gather.side);
  var flux = vec3f(0.0);
  var area = 0.0;
  var weighted = 0.0;
  var middle = vec3f(0.0);
  var facing = vec3f(0.0);
  for (var j = 0u; j < per; j++) {
    for (var i = 0u; i < per; i++) {
      let x = id.x * per + i;
      let y = id.y * per + j;
      let color = textureLoad(colors, vec2u(x, y), gather.layer + face, 0);
      let seen = textureLoad(distances, vec2u(x, y) * gather.stride, gather.layer + 6u + face, 0);
      if (color.a <= 0.0 || seen.g < 0.5) {
        continue;
      }
      let s = (f32(x) + 0.5) * texel - 1.0;
      let t = (f32(y) + 0.5) * texel - 1.0;
      let ray = toward(face, s, t);
      let stretch = dot(ray, ray);
      let direction = ray * inverseSqrt(stretch);
      // The solid angle of the texel, and the area of surface it shows: larger the more the
      // surface turns from the middle, up to five times as large.
      let angle = texel * texel / (stretch * sqrt(stretch));
      let normal = unfolded(seen.ba);
      let turned = max(dot(normal, -direction), 0.2);
      let piece = color.a * seen.r * seen.r * angle / turned;
      flux += color.rgb / max(color.a, 1e-6) * piece;
      area += piece;
      facing += normal * piece;
      // The patch stands where its light comes from, or in the middle of its surfaces if it's dark.
      let weight = piece * (dot(color.rgb, vec3f(0.2126, 0.7152, 0.0722)) + 1e-4);
      middle += (gather.center + direction * seen.r) * weight;
      weighted += weight;
    }
  }
  let row = (gather.first + face * CELLS * CELLS + id.y * CELLS + id.x) * 4u;
  patches[row] = vec4f(flux, area);
  patches[row + 1u] = vec4f(middle / max(weighted, 1e-20), 0.0);
  patches[row + 2u] = vec4f(facing / max(area, 1e-20), 0.0);
  patches[row + 3u] = vec4f(0.0);
}
