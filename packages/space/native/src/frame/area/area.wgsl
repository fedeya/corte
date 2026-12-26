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
  // Mapped, the first of its shadow maps' views in `lamp_matrices`. Traced, the first of the
  // boxes round what casts, `layer` of them.
  first_view: f32,
  // The light its face sends: its color times its intensity, in linear light.
  color: vec3f,
  layer: f32,
}

@group(0) @binding(16) var<storage, read> area_lights: array<AreaLight>;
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
    var visibility = vec3f(1.0);
    let lacquer = coat_lobe.inverse * coat_axes;
    var specular_share = 0.0;
    var coat_share = 0.0;
    if (shiny) { specular_share = area_covered_by(gloss, a, b, c, d); }
    if (coat > 0.0) { coat_share = area_covered_by(lacquer, a, b, c, d); }
    if (receives && lamp.shadow > 0.0 && matte + specular_share + coat_share > 0.0) {
      let origin = receiver + surface * (0.000005 * max(length(receiver), length(middle)));
      if (!panel_open(lamp, origin)) {
        visibility = panel_visibility(pixel, lamp, at, origin, surface, axes, gloss, lacquer);
        // When the lobe is narrower than the panel, uniform samples can all
        // miss its peak. Concentrate a second set on just that reflection.
        if (PANEL_RAYS && lamp.shadow < 1.5) {
          if (specular_share > 0.1) {
            visibility.y = focused_visibility(lamp.center, lamp.right, lamp.top, at, origin, gloss, visibility.y);
          }
          if (coat_share > 0.1) {
            visibility.z = focused_visibility(lamp.center, lamp.right, lamp.top, at, origin, lacquer, visibility.z);
          }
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

// The raster fallback uses exactly the same lattice in area/mod.rs.
fn panel_sample(lamp: AreaLight, i: u32, jitter: vec2f) -> vec3f {
  let uv = (vec2f(f32(i), f32((i*13u)%32u)) + jitter) / 16.0 - 1.0;
  return lamp.center + lamp.right * uv.x + lamp.top * uv.y;
}

fn panel_visible(lamp: AreaLight, i: u32, point: vec3f, origin: vec3f, surface: vec3f) -> f32 {
  if (lamp.shadow < 1.5) {
    return select(0.0, 1.0, !PANEL_RAYS || visible_segment(origin, point-origin));
  }
  let side = 256u;
  let dim = textureDimensions(lamp_maps).x;
  let columns = dim / side;
  let pushed = origin + surface * (2.0 * length(point-origin) / f32(side));
  let face = 6u*i + lamp_face(pushed-point);
  let tile = u32(lamp.layer) + face;
  let clip = lamp_matrices[u32(lamp.first_view)+face] * vec4f(pushed,1.0);
  if (clip.z <= 0.0) { return 1.0; }
  let ndc = clip.xyz / clip.w;
  let xy = vec2f(f32(tile%columns), f32((tile/columns)%columns)) * f32(side);
  let pixel = xy + clamp((ndc.xy * vec2f(0.5,-0.5)+0.5)*f32(side),vec2f(0.5),vec2f(f32(side)-0.5));
  return textureSampleCompareLevel(lamp_maps,shadow_sampler,pixel/f32(dim),i32(tile/(columns*columns)),ndc.z-0.002*(1.0-ndc.z));
}

// Whether nothing stands between `origin` and any point of a traced panel: no caster's box touches
// the pyramid from the point to the panel. It says so only where a plane parts them, one of the
// pyramid's faces or one of the box's. The rays decide the rest.
fn panel_open(lamp: AreaLight, origin: vec3f) -> bool {
  if (!PANEL_RAYS || lamp.shadow > 1.5) { return false; }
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
  let first = u32(lamp.first_view);
  for (var i = first; i < first + u32(lamp.layer); i++) {
    let m = lamp_matrices[i];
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

// A stable sub-stratum shift breaks up bands at a moving edge. It depends
// only on pixel coordinates, including on a direct seek.
fn panel_jitter(pixel: vec2f) -> vec2f {
  return fract(52.9829189 * fract(mat2x2f(0.06711056,0.00583715,0.00583715,0.06711056)*floor(pixel)));
}

fn panel_visibility(pixel: vec2f, lamp: AreaLight, at: vec3f, origin: vec3f, surface: vec3f, matte: mat3x3f, gloss: mat3x3f, coat: mat3x3f) -> vec3f {
  var total = vec3f(0.0);
  var seen = vec3f(0.0);
  // Visit the strata at both extremes of each axis and across the
  // interior first. Refine mixed visibility with the rest of the lattice.
  const order = array<u32,32>(0,2,9,13,16,20,27,31, 1,3,4,5,6,7,8,10,11,12,14,15,17,18,19,21,22,23,24,25,26,28,29,30);
  var count = 0.0;
  let jitter = select(panel_jitter(pixel),vec2f(0.5),lamp.shadow > 1.5);
  for (var j = 0u; j < 32u; j++) {
    let i = order[j];
    let point = panel_sample(lamp, i, jitter);
    let d = point-at;
    let weight = vec3f(panel_weight(matte*d), panel_weight(gloss*d), panel_weight(coat*d));
    total += weight;
    let visible = panel_visible(lamp,i,point,origin,surface);
    seen += weight * visible;
    count += visible;
    if (j == 7u && (count == 0.0 || count == 8.0)) {
      return vec3f(count / 8.0);
    }
  }
  return seen / max(total, vec3f(1e-30));
}

// On the plane in transformed space the lobe peaks near the projection
// of the origin. Sample a truncated Cauchy along each panel axis about
// that point. The tangent Jacobian corrects for the change of variables.
fn focused_visibility(light_center: vec3f, right: vec3f, top: vec3f, at: vec3f, origin: vec3f, transform: mat3x3f, fallback: f32) -> f32 {
  let a = transform * (light_center-at);
  let u = transform * right;
  let v = transform * top;
  let n = cross(u,v);
  let nn = dot(n,n);
  if (nn < 1e-30) { return fallback; }
  let center = vec2f(dot(cross(v,a),n),dot(cross(a,u),n))/nn;
  let distance = length(a+center.x*u+center.y*v);
  let scale = max(vec2f(0.00001),distance / vec2f(length(u),length(v)));
  if (all(scale > vec2f(0.8)) || any(abs(center) > 1.0+scale)) { return fallback; }
  let low = atan((-1.0-center)/scale);
  let high = atan((1.0-center)/scale);
  var seen = 0.0;
  var sum = 0.0;
  for (var i = 0u; i < 16u; i++) {
    // Permute stratum centers, not their indices. This pairs each
    // sample with its opposite and avoids sampling both tails together.
    let fraction = (vec2f(f32(i),f32((i*7u+3u)%16u))+0.5)/16.0;
    let t = tan(mix(low,high,fraction));
    let uv = clamp(center+scale*t,vec2f(-1.0),vec2f(1.0));
    let jac = 1.0+t*t;
    let weight = jac.x*jac.y*panel_weight(a+u*uv.x+v*uv.y);
    sum += weight;
    let point = light_center+right*uv.x+top*uv.y;
    if (visible_segment(origin,point-origin)) { seen += weight; }
  }
  return select(fallback,seen/max(sum,1e-30),sum>0.0);
}
