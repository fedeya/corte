// Rectangle lights on surfaces: a lit face of a size, as a softbox, a panel or a window is, each
// point of it as bright as its color times its intensity. What a surface gets from one is the light
// of every point of the face it sees, added up exactly over the rectangle as linearly transformed
// cosines integrate a polygon (Heitz, Dupuy, Hill and Neubelt, 2016): its matte light by Lambert's
// formula, its glossy light through a table fitted to Space's own GGX (scripts/ltc.ts), so a
// bigger or nearer face lights more and shines in a wider highlight, shaped as the face is.

// A rectangle light, as `AreaUniform` in layout.rs lays it out.
struct AreaLight {
  // Its middle, and how much of its light a fog that scatters shows.
  center: vec3f,
  scatter: f32,
  // Half its width, along its right edge, and half its height, along its top edge: its face is
  // toward right × top.
  right: vec3f,
  shadow: f32,
  top: vec3f,
  // First depth view in lamp_matrices, or -1 if all its blockers can be traced.
  first_view: f32,
  // The light its face sends: its color times its intensity, in linear light.
  color: vec3f,
  layer: f32,
  // Two ranges of caster boxes in lamp_matrices. A mapped panel with no
  // map boxes has a GPU pose that can move outside its uploaded bounds.
  first_ray: f32,
  ray_count: f32,
  first_map: f32,
  map_count: f32,
}

// Share one fragment storage slot so portable visibility, refracted contacts
// and two film buffers fit together. Each panel occupies five full vectors.
@group(0) @binding(5) var<storage, read> lamp_data: array<vec4f>;
const AREA_STRIDE = 5u;

fn area_light(index: u32) -> AreaLight {
  let at = index * AREA_STRIDE;
  let center = lamp_data[at];
  let right = lamp_data[at + 1u];
  let top = lamp_data[at + 2u];
  let color = lamp_data[at + 3u];
  let ranges = lamp_data[at + 4u];
  return AreaLight(center.xyz, center.w, right.xyz, right.w, top.xyz, top.w,
    color.xyz, color.w, ranges.x, ranges.y, ranges.z, ranges.w);
}

fn lamp_matrix(index: u32) -> mat4x4f {
  let at = u32(frame.area_lights) * AREA_STRIDE + index * 4u;
  return mat4x4f(lamp_data[at], lamp_data[at+1u], lamp_data[at+2u], lamp_data[at+3u]);
}

// The table area/mod.rs uploads from ltc.bin: AREA_TABLE cells a side, by roughness along a row
// and by the square root of one minus the cosine to the eye down a column, two vec4 a cell: the
// inverse transform's corners, then how much the lobe reflects and Schlick's share of it.
@group(0) @binding(17) var<storage, read> area_table: array<vec4f>;

const AREA_TABLE: u32 = 64u;
// Whether any panel's shadow is traced. A pipeline made without it holds no ray query.
override PANEL_RAYS: bool = true;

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
  blocked: vec3f,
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
fn area_lighting(pixel: vec2f, receives: bool, at: vec3f, receiver: vec3f, normal: vec3f, surface: vec3f, eye: vec3f, roughness: f32, f0: vec3f, shiny: bool, coat: f32, coat_roughness: f32, bands: f32, response: Response) -> AreaLit {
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
    let lamp = area_light(index);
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
    var visibility = vec3f(1.0);
    let lacquer = coat_lobe.inverse * coat_axes;
    var specular_share = 0.0;
    var coat_share = 0.0;
    if (shiny) { specular_share = area_covered_by(gloss, a, b, c, d); }
    if (coat > 0.0) { coat_share = area_covered_by(lacquer, a, b, c, d); }
    if (receives && lamp.shadow > 0.0 && matte + specular_share + coat_share > 0.0) {
      // Scale the bias with the segment. Only coordinate roundoff projected
      // onto the normal can require a larger step at a distant receiver.
      // A translation along a floor must not lift the ray above a close flag.
      let roundoff = dot(abs(receiver), abs(surface)) * 0x1p-23;
      let origin = receiver + surface * max(0.000005 * length(middle), roundoff);
      // Keep the adaptive ray samples wherever the raster casters cannot
      // intervene. Else both sets must test the same fixed panel positions.
      let rays = PANEL_RAYS && lamp.ray_count > 0.0 && !panel_open(lamp, origin, u32(lamp.first_ray), u32(lamp.ray_count));
      let maps = lamp.first_view >= 0.0 && (lamp.map_count == 0.0 || !panel_open(lamp, origin, u32(lamp.first_map), u32(lamp.map_count)));
      if (rays || maps) {
        // Split map transmission into a share common to every view and
        // the remainder. The common share is independent of direction:
        // trace it exactly as if the cutout weren't there. Only the
        // remainder needs the rigid test at each fixed map position.
        var range = vec2f(1.0);
        if (maps) { range = panel_range(lamp, origin, surface); }
        visibility = vec3f(0.0);
        if (range.x > 0.0) {
          var open = vec3f(1.0);
          if (rays) {
            open = panel_visibility(pixel, lamp, at, origin, surface, axes, gloss, lacquer, specular_share, coat_share, true, false, 0.0);
          }
          visibility = open * range.x;
        }
        if (range.y > range.x) {
          visibility += panel_visibility(pixel, lamp, at, origin, surface, axes, gloss, lacquer, specular_share, coat_share, rays, true, range.x);
        }
      }
    }
    out.blocked += lamp.color * matte * (1.0 - visibility.x);
    out.light += lamp.color * banded(matte * visibility.x, bands);
    if (shiny) {
      out.glint += lamp.color * visibility.y * reflects * specular_share;
    }
    if (sheening) {
      out.sheen += response.sheen * sheen_lobe(normal, eye, normalize(middle), response.sheen_roughness) * lamp.color * visibility.x * matte * 3.14159265;
    }
    if (coat > 0.0) {
      out.coat_glint += lamp.color * visibility.z * coat_reflects * coat_share;
    }
  }
  return out;
}

// In the transformed cosine's space, projected solid angle per unit area
// is proportional to z / |p|^4. The face's plane distance and the change
// of area are constant across it, so they cancel in each visibility ratio.
fn panel_weight(p: vec3f) -> f32 {
  let r2 = dot(p,p);
  return max(p.z, 0.0) / max(r2 * r2, 1e-30);
}

// The row of each column's sample, 32 a side: one a column and one a row, in the order that gives a
// straight gap or bar across the panel, at any slant, nearest its own share of them. A regular
// lattice leaves whole bands empty.
const PANEL_ROWS = array<u32,32>(26,5,17,0,12,21,27,6,16,11,30,24,1,7,18,14,23,4,29,9,20,15,2,28,10,25,19,3,13,8,22,31);
// The same for a set of 16.
const SMALL_ROWS = array<u32,16>(3,8,12,1,6,11,15,4,9,0,13,5,10,2,7,14);
// Fixed views cannot follow a pixel's reflection. Cover the square more densely
// and include the perimeter for slivers above the horizon. See ROWS in area/mod.rs.
const VIEW_ROWS = array<u32,48>(20,40,5,28,9,21,34,47,15,41,0,27,7,36,19,29,43,13,22,1,35,8,44,26,17,32,11,2,37,24,46,6,30,14,39,18,33,4,25,45,12,38,3,16,31,23,42,10);
const PANEL_VIEWS: u32 = 60u;

// Both sets, over a square from 0 to 1. A pixel's `shift` moves them all alike, round the square's
// edges, so that over a few pixels every point of the panel is looked at.
fn panel_spot(i: u32, shift: vec2f) -> vec2f {
  return fract((vec2f(f32(i), f32(PANEL_ROWS[i])) + 0.5) / 32.0 + shift);
}
fn small_spot(i: u32, shift: vec2f) -> vec2f {
  return fract((vec2f(f32(i), f32(SMALL_ROWS[i])) + 0.5) / 16.0 + shift);
}
// Where a view of the depth maps stands, in halves of the panel's sides from its middle.
fn view_spot(i: u32) -> vec2f {
  if (i < 48u) {
    return (vec2f(f32(i),f32(VIEW_ROWS[i])) + 0.5) / 24.0 - 1.0;
  }
  let signs = vec2f(f32(i%2u), f32((i/2u)%2u)) * 2.0 - 1.0;
  if (i < 52u) { return signs; }
  return signs * select(vec2f(0.5,1.0),vec2f(1.0,0.5),i < 56u);
}
fn panel_point(lamp: AreaLight, uv: vec2f) -> vec3f {
  return lamp.center + lamp.right * uv.x + lamp.top * uv.y;
}

// Transmission extrema over the entire map quadrature. Only the two
// absolute limits together can end the search before the last view.
fn panel_range(lamp: AreaLight, origin: vec3f, surface: vec3f) -> vec2f {
  var low = 1.0;
  var high = 0.0;
  for (var i = 0u; i < PANEL_VIEWS; i++) {
    let value = panel_coverage(lamp, i, panel_point(lamp, view_spot(i)), origin, surface);
    low = min(low, value);
    high = max(high, value);
    if (low == 0.0 && high == 1.0) { break; }
  }
  return vec2f(low, high);
}

// A map can cancel a sample outright. Otherwise a rigid triangle
// blocking the very same segment cancels whatever is left.
fn panel_visible(lamp: AreaLight, i: u32, point: vec3f, origin: vec3f, surface: vec3f, rays: bool, maps: bool, shared_part: f32) -> f32 {
  var coverage = 1.0;
  if (maps) {
    coverage = panel_coverage(lamp, i, point, origin, surface) - shared_part;
    if (coverage <= 0.0) { return 0.0; }
  }
  if (PANEL_RAYS && rays && !visible_segment(origin, point-origin)) { return 0.0; }
  return coverage;
}

fn panel_coverage(lamp: AreaLight, i: u32, point: vec3f, origin: vec3f, surface: vec3f) -> f32 {
  let side = 256u;
  let dim = textureDimensions(lamp_maps).x;
  let columns = dim / side;
  let pushed = origin + surface * (2.0 * length(point-origin) / f32(side));
  let face = 6u*i + lamp_face(pushed-point);
  let tile = u32(lamp.layer) + face;
  let clip = lamp_matrix(u32(lamp.first_view)+face) * vec4f(pushed,1.0);
  if (clip.z <= 0.0) { return 1.0; }
  let ndc = clip.xyz / clip.w;
  let xy = vec2f(f32(tile%columns), f32((tile/columns)%columns)) * f32(side);
  let pixel = xy + clamp((ndc.xy * vec2f(0.5,-0.5)+0.5)*f32(side),vec2f(0.5),vec2f(f32(side)-0.5));
  return textureSampleCompareLevel(lamp_maps,shadow_sampler,pixel/f32(dim),i32(tile/(columns*columns)),ndc.z-0.002*(1.0-ndc.z));
}

// Whether nothing in a set stands between `origin` and any point of the panel: no caster's box touches
// the pyramid from the point to the panel. It says so only where a plane parts them, one of the
// pyramid's faces or one of the box's. The rays decide the rest.
fn panel_open(lamp: AreaLight, origin: vec3f, first: u32, count: u32) -> bool {
  let middle = lamp.center - origin;
  let a = middle - lamp.right - lamp.top;
  let b = middle + lamp.right - lamp.top;
  let c = middle + lamp.right + lamp.top;
  let d = middle - lamp.right + lamp.top;
  // Its faces' normals, each facing out: the panel's, then its four sides'. Seen edge on, a side has
  // no direction, and parts nothing.
  let face = -normalize(cross(lamp.right, lamp.top));
  let out = -sign(dot(cross(a, b), middle));
  let sides = transpose(mat4x3f(outward(a, b, out), outward(b, c, out), outward(c, d, out), outward(d, a, out)));
  let front = dot(face, middle);
  for (var i = first; i < first + count; i++) {
    let m = lamp_matrix(i);
    let at = m[3].xyz - origin;
    // How far it is past each face, against the ball round the box, then the box itself.
    let past = sides * at;
    let ahead = dot(face, at) - front;
    if (ahead > m[3].w || any(past > vec4f(m[3].w))) { continue; }
    let half = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
    let reach = abs(sides * half[0]) + abs(sides * half[1]) + abs(sides * half[2]);
    if (ahead > dot(abs(face * half), vec3f(1.0)) || any(past > reach)
      || box_parts(half[0], cross(half[1], half[2]), at, a, b, c, d)
      || box_parts(half[1], cross(half[2], half[0]), at, a, b, c, d)
      || box_parts(half[2], cross(half[0], half[1]), at, a, b, c, d)) {
      continue;
    }
    return false;
  }
  return true;
}

// The normal of the side of a pyramid from the origin through `a` and `b`, turned by `out`.
fn outward(a: vec3f, b: vec3f, out: f32) -> vec3f {
  let n = cross(a, b);
  return n * (out / max(length(n), 1e-30));
}

// Whether the pyramid from the origin to `a`, `b`, `c` and `d` is all past one of the two faces of
// a box round `at` that face along `n`, `side` from its middle.
fn box_parts(side: vec3f, n: vec3f, at: vec3f, a: vec3f, b: vec3f, c: vec3f, d: vec3f) -> bool {
  let far = vec4f(dot(n, a), dot(n, b), dot(n, c), dot(n, d));
  let low = min(0.0, min(min(far.x, far.y), min(far.z, far.w)));
  let high = max(0.0, max(max(far.x, far.y), max(far.z, far.w)));
  let middle = dot(n, at);
  let reach = abs(dot(n, side));
  return low > middle + reach || high < middle - reach;
}

// A shift for each pixel breaks up bands at a moving edge. It depends
// only on pixel coordinates, including on a direct seek.
fn panel_shift(pixel: vec2f) -> vec2f {
  return fract(52.9829189 * fract(mat2x2f(0.06711056,0.00583715,0.00583715,0.06711056)*floor(pixel)));
}

// How much of the panel's light each of three lobes gets: the matte, the glossy and the coat's.
// The first samples stand evenly over the panel, for the matte light and the tails of the
// others. A reflection narrower than the panel gets more, spread as its own light is. Each sample
// counts by how often any set would take it, so where one set misses, another still tells,
// and nothing switches from one to another at a line across the picture.
fn panel_visibility(pixel: vec2f, lamp: AreaLight, at: vec3f, origin: vec3f, surface: vec3f, matte: mat3x3f, gloss: mat3x3f, coat: mat3x3f, gloss_share: f32, coat_share: f32, rays: bool, maps: bool, shared_part: f32) -> vec3f {
  var total = vec3f(0.0);
  var seen = vec3f(0.0);
  let traced = PANEL_RAYS && !maps;
  var shift = vec2f(0.0);
  var cut: PanelCut;
  var gloss_aim: PanelAim;
  var coat_aim: PanelAim;
  var count = PANEL_VIEWS;
  if (traced) {
    shift = panel_shift(pixel);
    cut = panel_cut(lamp,at,vec3f(matte[0].z,matte[1].z,matte[2].z));
    if (gloss_share > 0.0) { gloss_aim = panel_aim(lamp,at,gloss); }
    if (coat_share > 0.0) { coat_aim = panel_aim(lamp,at,coat); }
    count = select(32u,48u,cut.part > 0.0);
  }
  // Every sample counts. A few that agree say nothing of what lies between them, where a strip
  // can open or block a fifth of the panel, or all that a narrow lobe reflects.
  for (var i = 0u; i < count; i++) {
    var uv: vec2f;
    var part = 1.0;
    if (!traced) {
      uv = view_spot(i);
      // An edge has half a cell inside, a corner a quarter.
      if (i >= 48u) { part = select(0.5,0.25,i < 52u); }
    } else if (i < 32u) {
      uv = panel_spot(i,shift)*2.0-1.0;
    } else {
      uv = mix(cut.low,cut.high,small_spot(i-32u,shift));
      part = cut.part;
    }
    let point = panel_point(lamp,uv);
    let d = point-at;
    var weight = vec3f(panel_weight(matte*d), 0.0, 0.0);
    if (gloss_share > 0.0) { weight.y = panel_weight(gloss*d); }
    if (coat_share > 0.0) { weight.z = panel_weight(coat*d); }
    // The views are few and fixed: one under the floor can stand nearest a narrow lobe's middle and
    // outweigh all that see it. They only compare what's above, and `above_share` takes off the rest.
    if (!traced) {
      if (weight.x <= 0.0) { weight.y = 0.0; }
      if (dot(surface,d) <= 0.0) { weight.z = 0.0; }
    }
    if (all(weight <= vec3f(0.0))) { continue; }
    if (traced) {
      let round = 1.0+cut_round(cut,uv);
      weight *= part/(round+vec3f(0.0,aim_round(gloss_aim,uv),aim_round(coat_aim,uv)));
    } else {
      weight *= part;
    }
    total += weight;
    seen += weight * panel_visible(lamp,i,point,origin,surface,rays,maps,shared_part);
  }
  if (gloss_aim.part > 0.0) {
    let more = aimed_visibility(lamp,gloss_aim,cut,at,origin,gloss,shift);
    seen.y += more.x;
    total.y += more.y;
  }
  if (coat_aim.part > 0.0) {
    let more = aimed_visibility(lamp,coat_aim,cut,at,origin,coat,shift);
    seen.z += more.x;
    total.z += more.y;
  }
  var part = seen / max(total, vec3f(1e-30));
  if (!traced) {
    // A lobe none of the views above is in goes by the matte light's.
    part = select(part,vec3f(part.x),total <= vec3f(0.0));
    if (gloss_share > 0.0) { part.y *= above_share(lamp,at,vec3f(matte[0].z,matte[1].z,matte[2].z),gloss,gloss_share); }
    if (coat_share > 0.0) { part.z *= above_share(lamp,at,surface,coat,coat_share); }
  }
  return part;
}

// How much of the `share` a panel covers of a glossy lobe is above the surface's horizon. A fitted
// lobe reaches a little under it, where the surface itself is in the way.
fn above_share(lamp: AreaLight, at: vec3f, normal: vec3f, transform: mat3x3f, share: f32) -> f32 {
  let cut = panel_cut(lamp,at,normal);
  if (all(cut.high-cut.low >= vec2f(2.0))) { return 1.0; }
  let a = panel_point(lamp,cut.low);
  let b = panel_point(lamp,vec2f(cut.high.x,cut.low.y));
  let c = panel_point(lamp,cut.high);
  let d = panel_point(lamp,vec2f(cut.low.x,cut.high.y));
  return clamp(area_covered_by(transform,a-at,b-at,c-at,d-at)/share,0.0,1.0);
}

// The part of a panel above the surface's own horizon, where the horizon cuts it. A floor that
// runs up to a panel sees a sliver of it, which the samples over the whole panel can all miss.
struct PanelCut {
  // The box round that part, in halves of the panel's sides from its middle.
  low: vec2f,
  high: vec2f,
  // How much its 16 samples count, more the less of the panel is left: none where half of it is
  // above, or nothing is.
  part: f32,
}

fn panel_cut(lamp: AreaLight, at: vec3f, normal: vec3f) -> PanelCut {
  var cut = PanelCut(vec2f(-1.0),vec2f(1.0),0.0);
  // How high its middle is, and how much higher half a side reaches.
  let middle = dot(normal,lamp.center-at);
  let side = vec2f(dot(normal,lamp.right),dot(normal,lamp.top));
  let reach = abs(side);
  if (middle+reach.x+reach.y <= 0.0 || middle-reach.x-reach.y >= 0.0) { return cut; }
  // The highest point of each column, or of each row, says which to leave out.
  let edge = clamp((middle+reach.yx)/max(reach,vec2f(1e-20)),vec2f(-1.0),vec2f(1.0));
  cut.low = select(vec2f(-1.0),-edge,side > vec2f(0.0));
  cut.high = select(vec2f(1.0),edge,side < vec2f(0.0));
  // With half of it above, enough of the samples over the whole panel are there too.
  let size = cut.high-cut.low;
  cut.part = max(1.0-size.x*size.y/2.0,0.0);
  return cut;
}

// How many of the cut's samples stand round a point, against the 32 over the whole panel.
fn cut_round(cut: PanelCut, uv: vec2f) -> f32 {
  if (cut.part <= 0.0 || any(uv < cut.low) || any(uv > cut.high)) { return 0.0; }
  let size = cut.high-cut.low;
  return cut.part*2.0/max(size.x*size.y,1e-20);
}

// Where on a panel a glossy lobe shines, seen where the lobe is round. On the panel's plane its
// light falls off as 1 / (distance² + across²)² from the point nearest the origin. All of a column
// adds up to a power of its own distance, which says how often to take that column, and up it the
// light falls off from a middle that a slanted panel moves.
struct PanelAim {
  // The nearest point, in halves of the panel's sides from its middle.
  center: vec2f,
  // How far off the light falls along each.
  scale: vec2f,
  // The panel's left and right edges, packed by `lobe_pack`.
  columns: vec2f,
  slant: f32,
  // How much its samples count. None for a lobe that gets none of its own.
  part: f32,
}

fn panel_aim(lamp: AreaLight, at: vec3f, transform: mat3x3f) -> PanelAim {
  var aim: PanelAim;
  let middle = lamp.center-at;
  let right = lamp.right;
  let top = lamp.top;
  let a = transform * middle;
  let u = transform * right;
  let v = transform * top;
  let n = cross(u,v);
  let nn = dot(n,n);
  if (nn < 1e-30) { return aim; }
  let vv = dot(v,v);
  aim.scale = max(abs(dot(a,n))/sqrt(nn),1e-20)*sqrt(vec2f(vv/nn,1.0/vv));
  aim.center = vec2f(dot(cross(v,a),n),dot(cross(a,u),n))/nn;
  aim.columns = lobe_pack((vec2f(-1.0,1.0)-aim.center.x)/aim.scale.x);
  aim.slant = dot(u,v)/vv;
  // The samples over the whole panel are enough for a wide lobe, and for one so far to a side that
  // a float can't tell its columns apart. Its own fade out toward either, or a line would show.
  aim.part = clamp((0.8-min(aim.scale.x,aim.scale.y))/0.3,0.0,1.0)*clamp((aim.columns.y-aim.columns.x)*1000.0-0.1,0.0,1.0);
  return aim;
}

// Packs a line into -1 to 1 so that light falling off as (1 + t²)^-1.5 along it is even, and back.
fn lobe_pack(t: vec2f) -> vec2f {
  return t/sqrt(1.0+t*t);
}
fn lobe_unpack(s: f32) -> f32 {
  return s/sqrt(max(1.0-s*s,1e-12));
}

// How many of a lobe's samples stand round a point, against the 32 over the whole panel.
fn aim_round(aim: PanelAim, uv: vec2f) -> f32 {
  if (aim.part <= 0.0) { return 0.0; }
  let across = (uv.x-aim.center.x)/aim.scale.x;
  let wide = 1.0+across*across;
  let middle = aim.center.y-aim.slant*(uv.x-aim.center.x);
  let tall = aim.scale.y*sqrt(wide);
  let along = (uv.y-middle)/tall;
  let high = 1.0+along*along;
  let rows = lobe_pack((vec2f(-1.0,1.0)-middle)/tall);
  let covers = aim.scale.x*wide*sqrt(wide)*(aim.columns.y-aim.columns.x)*tall*high*sqrt(high)*(rows.y-rows.x);
  return aim.part*4.0/max(covers,1e-20);
}

// The light the lobe's own samples see, and all they stand for.
fn aimed_visibility(lamp: AreaLight, aim: PanelAim, cut: PanelCut, at: vec3f, origin: vec3f, transform: mat3x3f, shift: vec2f) -> vec2f {
  var sum = vec2f(0.0);
  for (var i = 0u; i < 32u; i++) {
    // Moved only within their own cells: farther, a bright edge would show grain.
    let fraction = panel_spot(i,(shift-0.5)/32.0);
    let across = lobe_unpack(mix(aim.columns.x,aim.columns.y,fraction.x));
    let middle = aim.center.y-aim.slant*aim.scale.x*across;
    let tall = aim.scale.y*sqrt(1.0+across*across);
    let rows = lobe_pack((vec2f(-1.0,1.0)-middle)/tall);
    let along = lobe_unpack(mix(rows.x,rows.y,fraction.y));
    let uv = clamp(vec2f(aim.center.x+aim.scale.x*across,middle+tall*along),vec2f(-1.0),vec2f(1.0));
    let point = panel_point(lamp,uv);
    let d = point-at;
    let weight = panel_weight(transform*d)*aim.part/(1.0+cut_round(cut,uv)+aim_round(aim,uv));
    if (weight <= 0.0) { continue; }
    sum += weight*vec2f(select(0.0,1.0,visible_segment(origin,point-origin)),1.0);
  }
  return sum;
}
