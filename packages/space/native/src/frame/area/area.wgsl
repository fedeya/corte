// Rectangle lights on surfaces: a lit face of a size, as a softbox, a panel or a window is, each
// point of it as bright as its color times its intensity. What a surface gets from one is the light
// of every point of the face it sees, added up exactly over the rectangle as linearly transformed
// cosines integrate a polygon (Heitz, Dupuy, Hill and Neubelt, 2016): its matte light by Lambert's
// formula, its glossy light through a table fitted to Space's own GGX (scripts/ltc.ts), so a
// bigger or nearer face lights more and shines in a wider highlight, shaped as the face is.
// Nothing blocks it: a rectangle light casts no shadow.

// A rectangle light, as `AreaUniform` in layout.rs lays it out.
struct AreaLight {
  // Its middle, and how much of its light a fog that scatters shows.
  center: vec3f,
  scatter: f32,
  // Half its width, along its right edge, and half its height, along its top edge: its face is
  // toward right × top.
  right: vec3f,
  top: vec3f,
  // The light its face sends: its color times its intensity, in linear light.
  color: vec3f,
}

@group(0) @binding(16) var<storage, read> area_lights: array<AreaLight>;
// The table area/mod.rs uploads from ltc.bin: AREA_TABLE cells a side, by roughness along a row
// and by the square root of one minus the cosine to the eye down a column, two vec4 a cell: the
// inverse transform's corners, then how much the lobe reflects and Schlick's share of it.
@group(0) @binding(17) var<storage, read> area_table: array<vec4f>;

const AREA_TABLE: u32 = 64u;

// A lobe of the table: the transform into its cosine's space, how much it reflects with a white
// Fresnel, and the share of that its glancing term weighs.
struct AreaLobe {
  inverse: mat3x3f,
  norm: f32,
  fresnel: f32,
}

fn area_cell(column: u32, row: u32, part: u32) -> vec4f {
  return area_table[(row * AREA_TABLE + column) * 2u + part];
}

// Part `part` of the four cells from `low` on, weighed by how far `f` is past it.
fn area_blend(low: vec2u, f: vec2f, part: u32) -> vec4f {
  let near = mix(area_cell(low.x, low.y, part), area_cell(low.x + 1u, low.y, part), f.x);
  let far = mix(area_cell(low.x, low.y + 1u, part), area_cell(low.x + 1u, low.y + 1u, part), f.x);
  return mix(near, far, f.y);
}

// The lobe for `roughness` seen at `facing_eye`, the cosine between the normal and the eye, read
// between the four nearest cells.
fn area_lobe(roughness: f32, facing_eye: f32) -> AreaLobe {
  let last = f32(AREA_TABLE - 1u);
  let at = vec2f(clamp(roughness, 0.0, 1.0), sqrt(1.0 - clamp(facing_eye, 0.0, 1.0))) * last;
  let low = min(vec2u(floor(at)), vec2u(AREA_TABLE - 2u));
  let f = at - vec2f(low);
  let m = area_blend(low, f, 0u);
  let magnitude = area_blend(low, f, 1u);
  var lobe: AreaLobe;
  lobe.inverse = mat3x3f(vec3f(m.x, 0.0, m.z), vec3f(0.0, 1.0, 0.0), vec3f(m.y, 0.0, m.w));
  lobe.norm = magnitude.x;
  lobe.fresnel = magnitude.y;
  return lobe;
}

// From the world into a surface's own axes: x toward the eye along the surface, z its normal.
fn area_axes(normal: vec3f, eye: vec3f) -> mat3x3f {
  var along = eye - normal * dot(eye, normal);
  if (dot(along, along) < 1e-10) {
    // Seen square on, any direction along it does: the lobe is round.
    along = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(normal.x) > 0.9);
    along -= normal * dot(along, normal);
  }
  let x = normalize(along);
  return transpose(mat3x3f(x, cross(normal, x), normal));
}

// What an edge from `a` to `b`, unit vectors, adds to a polygon's form factor: the angle between
// them times their plane's normal's z, over 2π, as Lambert's formula sums it. θ / (2π sin θ) by
// Hill's rational fit where the edge is short, its exact form where it's long.
fn area_edge(a: vec3f, b: vec3f) -> f32 {
  let x = dot(a, b);
  let y = abs(x);
  let fit = (0.8543985 + (0.4965155 + 0.0145206 * y) * y) / (3.4175940 + (4.1616724 + y) * y);
  let ratio = select(0.5 * inverseSqrt(max(1.0 - x * x, 1e-7)) - fit, fit, x > 0.0);
  return cross(a, b).z * ratio;
}

// Where the edge from `a` to `b` crosses the horizon, one end above it and one below.
fn area_crossing(a: vec3f, b: vec3f) -> vec3f {
  return mix(a, b, a.z / (a.z - b.z));
}

// The part of the edge from `a` to `b` above the horizon, as it adds to the form factor.
fn area_side(a: vec3f, b: vec3f) -> f32 {
  if (a.z > 0.0 && b.z > 0.0) {
    return area_edge(normalize(a), normalize(b));
  }
  if (a.z > 0.0) {
    return area_edge(normalize(a), normalize(area_crossing(a, b)));
  }
  if (b.z > 0.0) {
    return area_edge(normalize(area_crossing(a, b)), normalize(b));
  }
  return 0.0;
}

// The share of a cosine round +z that the quad `a`, `b`, `c`, `d` covers, from 0 to 1: the quad cut
// at the horizon, then Lambert's formula round what's above it. A quad the horizon cuts leaves it
// along one edge and comes back along another; the horizon between closes what's above. Each corner
// is its own value, never an array indexed at run time, which GPUs keep out of registers.
fn area_covered(a: vec3f, b: vec3f, c: vec3f, d: vec3f) -> f32 {
  let above = vec4<bool>(a.z > 0.0, b.z > 0.0, c.z > 0.0, d.z > 0.0);
  if (!any(above)) {
    return 0.0;
  }
  if (all(above)) {
    let na = normalize(a);
    let nb = normalize(b);
    let nc = normalize(c);
    let nd = normalize(d);
    return abs(area_edge(na, nb) + area_edge(nb, nc) + area_edge(nc, nd) + area_edge(nd, na));
  }
  var leaves = vec3f(0.0);
  var enters = vec3f(0.0);
  if (above.x != above.y) {
    leaves = select(leaves, area_crossing(a, b), above.x);
    enters = select(area_crossing(a, b), enters, above.x);
  }
  if (above.y != above.z) {
    leaves = select(leaves, area_crossing(b, c), above.y);
    enters = select(area_crossing(b, c), enters, above.y);
  }
  if (above.z != above.w) {
    leaves = select(leaves, area_crossing(c, d), above.z);
    enters = select(area_crossing(c, d), enters, above.z);
  }
  if (above.w != above.x) {
    leaves = select(leaves, area_crossing(d, a), above.w);
    enters = select(area_crossing(d, a), enters, above.w);
  }
  let sum = area_side(a, b) + area_side(b, c) + area_side(c, d) + area_side(d, a) + area_edge(normalize(leaves), normalize(enters));
  return abs(sum);
}

// The quad `a`, `b`, `c`, `d` moved by `m`, and how much of the cosine round +z it then covers.
fn area_covered_by(m: mat3x3f, a: vec3f, b: vec3f, c: vec3f, d: vec3f) -> f32 {
  return area_covered(m * a, m * b, m * c, m * d);
}

// What a surface gets from the rectangle lights: `light`, its matte light as `illuminate` counts
// a lamp's, banded for toon; `incident`, the same unbanded; `glint` off its base, and `coat_glint`
// off its coat, both as radiance.
struct AreaLit {
  light: vec3f,
  incident: vec3f,
  glint: vec3f,
  coat_glint: vec3f,
  // The sheen's fibres' light, as radiance, which `illuminate` adds to the lamps'.
  sheen: vec3f,
}

// The inverse of stretching directions along `t`, a unit vector, `wider` times: what turns a
// lobe that much wider along `t` back into the round one.
fn area_unstretch(t: vec3f, wider: f32) -> mat3x3f {
  let shrink = 1.0 - 1.0 / wider;
  return mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0)) - mat3x3f(t * t.x, t * t.y, t * t.z) * shrink;
}

// The light of every rectangle light on a point `at` whose shading normal is `normal` and whose
// coat lies along `surface`, seen from `eye`, a unit vector toward it, through the layers its
// material has (layers.wgsl), as a lamp's light goes through them. Stretched highlights are GGX's
// round lobe stretched along the surface (anisotropy.wgsl), so the face, shrunk back the same way,
// covers of the round lobe what it covers of the stretched one. A film colors what the lobe
// reflects as it colors the reflections of what's round it, and the sheen's fibres send the light
// of the face's middle, as much as the face covers.
fn area_lighting(at: vec3f, normal: vec3f, surface: vec3f, eye: vec3f, roughness: f32, f0: vec3f, shiny: bool, coat: f32, coat_roughness: f32, bands: f32, response: Response) -> AreaLit {
  var out: AreaLit;
  let count = u32(frame.area_lights);
  if (count == 0u) {
    return out;
  }
  let axes = area_axes(normal, eye);
  let lobe = area_lobe(roughness, dot(normal, eye));
  var gloss = lobe.inverse * axes;
  let along = response.along - normal * dot(response.along, normal);
  if (response.anisotropy > 0.0 && dot(along, along) > 1e-12) {
    let alpha_b = max(roughness * roughness, 0.002);
    let alpha_t = mix(alpha_b, 1.0, response.anisotropy * response.anisotropy);
    gloss = gloss * area_unstretch(normalize(along), alpha_t / alpha_b);
  }
  var reflects = f0 * (lobe.norm - lobe.fresnel) + lobe.fresnel;
  if (response.iridescence > 0.0) {
    reflects = mix(reflects, response.environment_film * lobe.norm, response.iridescence);
  }
  let sheening = any(response.sheen > vec3f(0.0));
  let coat_axes = area_axes(surface, eye);
  let coat_lobe = area_lobe(coat_roughness, dot(surface, eye));
  let coat_reflects = coat * (0.04 * (coat_lobe.norm - coat_lobe.fresnel) + coat_lobe.fresnel);
  for (var index = 0u; index < count; index++) {
    let lamp = area_lights[index];
    // Its face shines one way: a point behind it gets nothing.
    if (dot(at - lamp.center, cross(lamp.right, lamp.top)) <= 0.0) {
      continue;
    }
    let middle = lamp.center - at;
    // Round its face the same way from wherever it's seen in front.
    let a = middle - lamp.right - lamp.top;
    let b = middle + lamp.right - lamp.top;
    let c = middle + lamp.right + lamp.top;
    let d = middle - lamp.right + lamp.top;
    let la = axes * a;
    let lb = axes * b;
    let lc = axes * c;
    let ld = axes * d;
    let matte = area_covered(la, lb, lc, ld);
    out.incident += lamp.color * matte;
    out.light += lamp.color * banded(matte, bands);
    if (shiny) {
      out.glint += lamp.color * reflects * area_covered_by(gloss, a, b, c, d);
    }
    if (sheening) {
      out.sheen += response.sheen * sheen_lobe(normal, eye, normalize(middle), response.sheen_roughness) * lamp.color * matte * 3.14159265;
    }
    if (coat > 0.0) {
      out.coat_glint += lamp.color * coat_reflects * area_covered_by(coat_lobe.inverse * coat_axes, a, b, c, d);
    }
  }
  return out;
}
