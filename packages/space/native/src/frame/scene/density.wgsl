// Only specialize the pipeline for a pane with a grid. Homogeneous volumes
// keep their original palette, boundary allocation and closed-form lengths.
override SAMPLED_DENSITY: bool = false;

struct DensityRay {
  origin: vec3f,
  velocity: vec3f,
  cells: vec3u,
  offset: u32,
  next: vec3f,
  stride: vec3f,
  cell: vec3i,
  direction: vec3i,
  start: f32,
  end: f32,
}

// Clip each occupied span separately. Keep the parameter in world lengths
// even when the inverse placement stretches the direction unequally.
fn density_ray(in: Lit, ray: vec3f, entry: f32, span: f32) -> DensityRay {
  let row = u32(-in.extra.z - 2.0);
  let block = palette[row + 1u];
  let inverse = palette[row + 2u];
  let low = block[2].xyz;
  let high = block[3].xyz;
  let size = inverse[3].xyz;
  let scale = (size - 1.0) / (high - low);
  let m = transpose(mat3x4f(inverse[0], inverse[1], inverse[2]));
  var d: DensityRay;
  d.origin = (m * vec4f(in.world + entry * ray, 1.0) - low) * scale;
  d.velocity = (m * vec4f(ray, 0.0)) * scale;
  d.cells = vec3u(size);
  d.offset = 4u * u32(boundary[0].x) + 3u * u32(boundary[0].y);
  d.end = span;
  for (var i = 0; i < 3; i++) {
    let v = d.velocity[i];
    let x = d.origin[i];
    if (abs(v) < 1e-30) {
      if (x < 0.0 || x > size[i] - 1.0) { d.end = 0.0; }
      d.next[i] = NO_HIT;
    } else {
      let a = -x / v;
      let b = (size[i] - 1.0 - x) / v;
      d.start = max(d.start, min(a, b));
      d.end = min(d.end, max(a, b));
      d.direction[i] = i32(sign(v));
      d.stride[i] = abs(1.0 / v);
    }
  }
  d.cell = vec3i(clamp(floor(d.origin + d.start * d.velocity), vec3f(0.0), size - 2.0));
  for (var i = 0; i < 3; i++) {
    if (d.direction[i] != 0) {
      let plane = d.cell[i] + max(0, d.direction[i]);
      d.next[i] = (f32(plane) - d.origin[i]) / d.velocity[i];
    }
  }
  return d;
}

fn density_corner(offset: u32, index: u32) -> f32 {
  return boundary[offset + index / 4u][index % 4u];
}

struct Corners {
  a: vec4f,
  b: vec4f,
}

fn density_face(offset: u32, index: u32, width: u32) -> vec4f {
  return vec4f(density_corner(offset, index), density_corner(offset, index + 1u),
               density_corner(offset, index + width), density_corner(offset, index + width + 1u));
}

fn corners_of(d: DensityRay) -> Corners {
  let p = vec3u(d.cell);
  let i = p.x + d.cells.x * (p.y + d.cells.y * p.z);
  return Corners(density_face(d.offset, i, d.cells.x), density_face(d.offset, i + d.cells.x * d.cells.y, d.cells.x));
}

fn density_at(c: Corners, position: vec3f) -> f32 {
  let p = saturate(position);
  let xy = mix(c.a, c.b, p.z);
  let x = mix(xy.xy, xy.zw, p.y);
  return mix(x.x, x.y, p.x);
}

// Trilinear interpolation restricted to a line is cubic. Two-point Gauss
// quadrature integrates it exactly, even for a sliver of a corner cell.
fn cell_mass(c: Corners, start: vec3f, velocity: vec3f, length: f32) -> f32 {
  let step = velocity * length;
  return length * (0.5 * density_at(c, start + 0.2113248654 * step)
                 + 0.5 * density_at(c, start + 0.7886751346 * step));
}

// Walk to the next optical sample, or the end to measure total optical
// length. Keep the cursor for the next scattering sample, skipping vacuum.
fn advance_density(cursor: ptr<function, DensityRay>, wanted: f32, locate: bool) -> f32 {
  var d = *cursor;
  var total = 0.0;
  while (d.start < d.end) {
    let plane = min(d.next.x, min(d.next.y, d.next.z));
    let stop = min(plane, d.end);
    if (stop > d.start) {
      let c = corners_of(d);
      let p = d.origin + d.velocity * d.start - vec3f(d.cell);
      let width = stop - d.start;
      let mass = cell_mass(c, p, d.velocity, width);
      if (locate && mass > 0.0 && total + mass >= wanted) {
        let goal = wanted - total;
        var a = 0.0;
        var b = width;
        var t = width * (goal / mass);
        for (var j = 0; j < 10; j++) {
          let here = cell_mass(c, p, d.velocity, t);
          if (abs(here - goal) <= 1e-5 * goal) { break; }
          if (here < goal) { a = t; } else { b = t; }
          t = (a + b) * 0.5;
        }
        d.start += t;
        *cursor = d;
        return d.start;
      }
      total += mass;
      d.start = stop;
    }
    if (stop >= d.end) { break; }
    let crossed = d.next <= vec3f(plane);
    d.cell += select(vec3i(0), d.direction, crossed);
    if (any(d.cell < vec3i(0)) || any(d.cell >= vec3i(d.cells) - 1)) { break; }
    d.next += select(vec3f(0.0), d.stride, crossed);
  }
  return select(total, d.end, locate);
}
