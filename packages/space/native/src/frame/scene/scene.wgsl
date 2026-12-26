// The world's things: drawn into shadow maps from the lights, lit into the frame's samples, and,
// those that let light through, blended over them back to front.

@group(0) @binding(1) var sun_map: texture_depth_2d;
@group(0) @binding(2) var shadow_sampler: sampler_comparison;

// A lamp, as `LampUniform` in layout.rs lays it out.
struct Light {
  // Where it is, and 1 for a spot, 0 for a point.
  position: vec3<f32>,
  spot: f32,
  // Which way a spot points, and the cosine of its cone's edge.
  direction: vec3<f32>,
  cos_outer: f32,
  // Its color times its intensity, and how far it reaches.
  color: vec3<f32>,
  range: f32,
  // The cosine inside which a spot is full, and its shadow map's layer, or -1.
  cos_inner: f32,
  layer: f32,
  directional: f32,
  photometric: f32,
  // How much of its light a fog that scatters shows.
  scatter: f32,
  first_view: f32,
  shadow_size: f32,
  shadow_columns: f32,
  shadow_intensity: f32,
  shadow_softness: f32,
  shadow_bias: f32,
  shadow_normal_bias: f32,
}

@group(0) @binding(3) var<storage, read> lights: array<Light>;

// Toward a lamp from `point`, and how much of its light gets there by distance and by its cone,
// before anything blocks it: what surfaces and the fog that scatters both receive.
fn lamp_light(lamp: Light, point: vec3<f32>) -> vec4<f32> {
  let apart = lamp.position - point;
  let distance = length(apart);
  var l = apart / max(distance, 1e-5);
  var strength = 1.0;
  if (lamp.directional > 0.5) {
    l = -lamp.direction;
  } else if (lamp.photometric > 0.5) {
    // KHR_lights_punctual uses inverse square falloff. A zero range is unbounded.
    strength = 1.0 / max(distance * distance, 1e-8);
    if (lamp.range > 0.0) {
      let ratio = distance / lamp.range;
      strength *= max(1.0 - ratio * ratio * ratio * ratio, 0.0);
    }
  } else {
    let reach = clamp(1.0 - distance / lamp.range, 0.0, 1.0);
    strength = reach * reach;
  }
  if (lamp.spot > 0.5) {
    let angle = dot(-l, lamp.direction);
    if (lamp.photometric > 0.5) {
      let cone = clamp((angle - lamp.cos_outer) / max(lamp.cos_inner - lamp.cos_outer, 1e-7), 0.0, 1.0);
      strength *= cone * cone;
    } else {
      strength *= smoothstep(lamp.cos_outer, lamp.cos_inner, angle);
    }
  }
  return vec4<f32>(l, strength);
}
@group(0) @binding(4) var lamp_maps: texture_depth_2d_array;
@group(0) @binding(6) var<storage, read> palette: array<mat4x4<f32>>;

@group(1) @binding(0) var albedo_map: texture_2d<f32>;
@group(1) @binding(1) var albedo_sampler: sampler;
// The mesh's surface, pixel by pixel: its finish and the colors it glows in, white where it has
// none, and its layer maps, in layers.wgsl. What it says of its glow and its alpha is in skin.wgsl.
@group(2) @binding(0) var finish_map: texture_2d<f32>;
@group(2) @binding(1) var surface_sampler: sampler;
@group(2) @binding(2) var glow_map: texture_2d<f32>;
// A cloud's points, two vec4 a point: its position and diameter, then its linear color and
// opacity. A mesh that draws no points binds one of zeros.
@group(2) @binding(6) var<storage, read> cloud_points: array<vec4f>;
@group(3) @binding(0) var normal_map: texture_2d<f32>;
@group(3) @binding(1) var normal_sampler: sampler;

// The camera layer and unlit bit survive in the normal target. Receiving
// shadows is local to lighting and must not change masks or occlusion.
fn layer_code(mode: f32) -> f32 {
  let bits = u32(mode);
  return 1.0 + f32((bits >> 2u) * 2u + (bits & 1u));
}

struct Lit {
  // The same in every pipeline: a volume's color is drawn where its depth equals the one drawn first.
  @invariant @builtin(position) clip: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  // Alpha already travels in tint.a. Pack view depth here to leave
  // locations 11–14 for film attributes and room for front_facing.
  @location(3) color_depth: vec4f,
  // On an MSAA edge the center can be outside this triangle, behind its
  // neighbor on a concave surface. Only the ray needs a covered point.
  @location(4) @interpolate(perspective, centroid) receiver: vec3f,
  @location(5) material: vec4<f32>,
  // Finish map flags, relief, optics, layer and unlit mode are constant across the triangle.
  @location(6) @interpolate(flat) extra: vec4f,
  // Coat strength and roughness, vertex coverage and a circular sprite mask.
  @location(7) coat: vec4f,
  @location(8) tangent: vec4f,
  @location(9) local_position: vec3f,
  @location(10) tint: vec4f,
  // @film-fields
}

// A row of a cloud draws its points from `extra.x` on, one card each, at the point placed as
// the thing is, as wide as the point's diameter times `n0.x` and the thing's scale.
fn cloud_card(vertex: Vertex, instance: Instance, facing: mat3x3f) -> Placed {
  var card = place(vertex, instance);
  let index = u32(instance.extra.x) + u32(vertex.position.w) / 4u;
  if (index >= arrayLength(&cloud_points) / 2u) {
    // Past the cloud's last point: four corners at one place cover nothing.
    card.position = vec3f(instance.m0.w, instance.m1.w, instance.m2.w);
    card.color.a = 0.0;
    return card;
  }
  let point = cloud_points[index * 2u];
  let paint = cloud_points[index * 2u + 1u];
  let at = vec4f(point.xyz, 1.0);
  let linear = transpose(mat3x3f(instance.m0.xyz, instance.m1.xyz, instance.m2.xyz));
  let scale = vec3f(length(linear[0]), length(linear[1]), length(linear[2]));
  let center = vec3f(dot(instance.m0, at), dot(instance.m1, at), dot(instance.m2, at));
  card.position = center + facing * (card.local_position * scale * (point.w * instance.n0.x));
  card.normal = facing[2];
  card.tangent = vec4f(facing[0], 1.0);
  card.color = vec4f(card.color.rgb * paint.rgb, paint.a);
  return card;
}

// Each view expands the same center or path. Keep the object origin in
// world coordinates while the camera supplies right, up and toward the lens.
fn face_camera(vertex: Vertex, instance: Instance) -> Placed {
  let axes = transpose(mat3x3f(frame.view[0].xyz, frame.view[1].xyz, frame.view[2].xyz));
  // Derive right from forward and up to keep reflected views mirrored.
  let facing = mat3x3f(cross(axes[2], axes[1]), axes[1], -axes[2]);
  if (vertex.joints.w <= -4.0) {
    return cloud_card(vertex, instance, facing);
  }
  let linear = transpose(mat3x3f(instance.m0.xyz, instance.m1.xyz, instance.m2.xyz));
  if (vertex.joints.w != -3.0) {
    var card = place(vertex, instance);
    let center = vec3f(instance.m0.w, instance.m1.w, instance.m2.w);
    var basis = facing;
    var offset = linear * card.local_position;
    if (instance.extra.x >= 0.0) {
      // Project travel onto this camera's image plane at the center depth.
      // In perspective the component along the viewing ray has no image motion.
      let slot = u32(instance.extra.x);
      let travel = palette[slot / 4u][slot % 4u].xyz;
      var projected = travel;
      let ray = center - frame.eye;
      let depth = dot(ray, axes[2]);
      if (frame.projection.z > 0.5 && abs(depth) > 1e-6) {
        projected -= ray * (dot(travel, axes[2]) / depth);
      }
      let delta = vec2f(dot(projected, facing[0]), dot(projected, facing[1]));
      let span = length(delta);
      if (span > 1e-6) {
        let unit = delta / span;
        let along = facing[0] * unit.x + facing[1] * unit.y;
        basis = mat3x3f(along, cross(facing[2], along), facing[2]);
        // The basis already points along travel. Stretch its X axis after
        // roll, using the rotated silhouette's full width along that axis.
        let axes_x = abs(vec2f(linear[0].x, linear[1].x));
        let width = select(axes_x.x + axes_x.y, length(axes_x), vertex.joints.w == -2.0);
        if (width > 0.0) {
          let stretch = 1.0 + span / width;
          offset.x *= stretch;
          card.tangent.x *= stretch;
          card.normal.x /= stretch;
        }
      }
    }
    card.position = center + basis * offset;
    card.normal = basis * card.normal;
    card.tangent = vec4f(basis * card.tangent.xyz, card.tangent.w);
    return card;
  }

  // Two edges per sample, in the same order as the two columns of a plane.
  // Width is in local units. Its support along the projected side follows
  // the full linear transform, including nonuniform scale.
  let row = palette[u32(instance.extra.x) + u32(vertex.position.w) / 2u];
  var point = vertex;
  point.position = vec4f(row[0].xyz, vertex.position.w);
  point.uv.y = row[1].w;
  point.color = vec4f(row[3].rgb, 1.0);
  var strip = place(point, instance);
  let ray = frame.eye - strip.position;
  var normal = facing[2];
  if (frame.projection.z > 0.5 && dot(ray,ray) > 1e-12) { normal = normalize(ray); }
  let before = cross(normal, linear * (point.position.xyz - row[1].xyz));
  let after = cross(normal, linear * (row[2].xyz - point.position.xyz));
  // A zero-length or end-on segment borrows the other direction. Cap
  // the miter at twice the half-width, including a reversal at a cusp.
  let a = before / max(length(before), 1e-8);
  let b = after / max(length(after), 1e-8);
  var side = facing[0];
  if (length(a + b) > 1e-5) { side = normalize(a + b); }
  else if (length(a) > 0.5) { side = a; }
  let miter = 1.0 / max(0.5, max(dot(a,side),dot(b,side)));
  let radius = row[0].w * length(transpose(linear) * side);
  strip.position += side * ((2.0 * vertex.uv.x - 1.0) * radius * miter);
  strip.normal = normal;
  strip.tangent = vec4f(side, -1.0);
  strip.color.a = row[3].a;
  return strip;
}

// What the groups that reflect what's round them see, two cubes a group: what it sees,
// premultiplied, its alpha how much of the sky that hides, a mipmap a roughness; and how far that
// is from the group's middle, in red. frame/capture draws them before the views that read them.
@group(0) @binding(15) var captures: texture_cube_array<f32>;

// The capture of the group a thing is part of, which leaves it out of what it sees, from its
// row's toon lane, or -1 for none.
fn capture_of(packed: f32) -> i32 {
  return i32(floor(packed / 16.0)) % 32 - 1;
}

// The capture whose reflections a thing shows: its group's, unless a group inside that one says
// it reflects the sky; or -1 for none.
fn reflecting(packed: f32) -> i32 {
  return select(capture_of(packed), -1, (u32(packed) & 512u) != 0u);
}

// The capture whose patches light a thing: its group's, when that group or one round it says its
// things are lit by what's round them; or -1 for none.
fn bouncing(packed: f32) -> i32 {
  return select(-1, capture_of(packed), (u32(packed) & 1024u) != 0u);
}

// A thing's toon bands, from the same lane.
fn bands_of(packed: f32) -> f32 {
  return packed - 16.0 * floor(packed / 16.0);
}

fn placed_vertex(vertex: Vertex, instance: Instance) -> Placed {
  if (vertex.joints.w < 0.0) { return face_camera(vertex, instance); }
  return place(vertex, instance);
}

@vertex
fn vs_scene(vertex: Vertex, instance: Instance) -> Lit {
  return lit_vertex(vertex, instance);
}

fn lit_vertex(vertex: Vertex, instance: Instance) -> Lit {
  let placed = placed_vertex(vertex, instance);
  var out: Lit;
  out.clip = frame.view_proj * vec4<f32>(placed.position, 1.0);
  // A capture leaves out the things of its group, and those of the groups inside it: past the
  // picture's edge, every corner of their triangles is drawn nowhere.
  let capture = f32(capture_of(instance.material.w));
  if (capture >= frame.capture_hidden.x && capture <= frame.capture_hidden.y) {
    out.clip = vec4f(2.0, 2.0, 0.5, 1.0);
  }
  out.world = placed.position;
  out.receiver = placed.position;
  out.normal = placed.normal;
  out.uv = placed.uv;
  out.local_position = placed.local_position;
  out.tint = placed.tint;
  let depth = (frame.view * vec4f(placed.position, 1.0)).z;
  out.color_depth = vec4f(placed.color.xyz * placed.tint.rgb, depth);
  out.material = instance.material;
  out.extra = vec4f(instance.n2.w, instance.extra.yzw);
  // @film-varyings
  let round = vertex.joints.w == -2.0 || vertex.joints.w == -5.0;
  out.coat = vec4f(instance.n0.w, instance.n1.w, placed.color.a, select(0.0, 1.0, round));
  out.tangent = placed.tangent;
  return out;
}

const TAPS = array<vec2<f32>, 20>(
  vec2<f32>(0.85, 0.0), vec2<f32>(0.0, 0.85), vec2<f32>(-0.85, 0.0), vec2<f32>(0.0, -0.85),
  vec2<f32>(0.1768, 0.0), vec2<f32>(-0.2266, 0.2071), vec2<f32>(0.0331, -0.3938), vec2<f32>(0.2936, 0.3424),
  vec2<f32>(-0.5108, -0.0880), vec2<f32>(0.4523, -0.3456), vec2<f32>(-0.1300, 0.5976), vec2<f32>(-0.3657, -0.5486),
  vec2<f32>(0.6929, 0.1797), vec2<f32>(-0.6585, 0.3500), vec2<f32>(0.2394, -0.7255), vec2<f32>(0.3528, 0.7370),
  vec2<f32>(-0.7810, -0.3125), vec2<f32>(0.8370, -0.2654), vec2<f32>(-0.3830, 0.8350), vec2<f32>(-0.1915, -0.9479),
);

// The largest shutter sample sets the allocation. Each sample draws and reads its own viewport.
fn sun_compare(uv: vec2f, reference: f32) -> f32 {
  let dim = f32(textureDimensions(sun_map).x);
  let at = clamp(uv * frame.shadow_size, vec2f(0.5), vec2f(frame.shadow_size - 0.5));
  return textureSampleCompareLevel(sun_map, shadow_sampler, at / dim, reference);
}

// The share of the sun that reaches a point: four taps far apart first, which settle most
// points, then the rest where they disagree, at the edge of a shadow.
fn sunlit(world: vec3<f32>, normal: vec3<f32>, lambert: f32, pixel: vec2<f32>) -> f32 {
  let texel = frame.shadow_texel;
  let radius = frame.shadow_radius;
  let size = frame.shadow_size;
  let pushed = world + normal * frame.shadow_normal_bias;
  let clip = frame.sun_view_proj * vec4<f32>(pushed, 1.0);
  let uv = vec2<f32>(clip.x * 0.5 + 0.5, 0.5 - clip.y * 0.5);
  if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0))) {
    return 1.0;
  }
  let slope = min(4.0, sqrt(max(0.0, 1.0 - lambert * lambert)) / max(lambert, 0.05));
  let bias = texel * (1.0 + min(radius, 6.0) * slope * 0.5) / frame.shadow_depth;
  // With a wide filter a single comparison depth lets the near side of
  // a tilted plane shadow its far side. Project the receiver normal onto
  // the sun's right and down axes and follow that plane at each tap.
  let span = size * texel;
  let projected = (frame.sun_view_proj * vec4f(normal, 0.0)).xy * (0.5 * span);
  let gradient = projected * vec2f(1.0, -1.0) * span / (max(lambert, 0.01) * frame.shadow_depth);
  let reference = clip.z - bias + frame.shadow_bias;
  let angle = noise(pixel) * 6.2831853;
  let turn = mat2x2<f32>(cos(angle), sin(angle), -sin(angle), cos(angle));
  var lit = 0.0;
  for (var index = 0; index < 20; index++) {
    let offset = turn * TAPS[index] * radius / size;
    let at = min(reference + dot(gradient, offset), 1.0);
    lit += sun_compare(uv + offset, at);
    // A wide ring can miss a small caster in its centre.
    if (index == 3 && radius <= 4.0 && (lit < 0.01 || lit > 3.99)) {
      return lit / 4.0;
    }
  }
  return lit / 20.0;
}

// The dominant axis selects one of the point light's six views, ordered as pointFaces.
fn lamp_face(ray: vec3f) -> u32 {
  let a = abs(ray);
  if (a.x >= max(a.y, a.z)) { return select(1u, 0u, ray.x >= 0.0); }
  if (a.y >= a.z) { return select(3u, 2u, ray.y >= 0.0); }
  return select(5u, 4u, ray.z >= 0.0);
}

// Surface and fog taps use the same face, viewport and depth comparison.
// Pixel coordinates keep the filter inside its tile even in a mixed-resolution array.
fn lamp_shadow(lamp: Light, world: vec3f) -> vec4f {
  let point = lamp.spot < 0.5;
  let face = select(0u, lamp_face(world - lamp.position), point);
  let projection = lamp_matrix(u32(lamp.first_view) + face);
  let clip = projection * vec4f(world, 1.0);
  if (clip.w <= 0.0) { return vec4f(-1.0); }
  let ndc = clip.xyz / clip.w;
  let uv = ndc.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || ndc.z < 0.0) { return vec4f(-1.0); }
  let columns = u32(lamp.shadow_columns);
  let tile = vec2f(f32(face % columns), f32((face / columns) % columns));
  let layer = lamp.layer + f32(face / (columns * columns));
  var bias = 0.0004;
  if (point) {
    // On an axis-aligned face the depth coefficient is +/- far / (far - near).
    bias = 0.002 * (abs(projection[face / 2u].z) - ndc.z);
  }
  let pixel = tile * lamp.shadow_size + clamp(uv * lamp.shadow_size, vec2f(0.5), vec2f(lamp.shadow_size - 0.5));
  return vec4f(pixel, min(1.0, ndc.z - bias + lamp.shadow_bias), layer);
}

fn lamp_compare(lamp: Light, at: vec4f, tap: vec2f) -> f32 {
  if (at.w < 0.0) { return 1.0; }
  let low = floor(at.xy / lamp.shadow_size) * lamp.shadow_size;
  let pixel = clamp(at.xy + tap, low + 0.5, low + lamp.shadow_size - 0.5);
  let uv = pixel / f32(textureDimensions(lamp_maps).x);
  return textureSampleCompareLevel(lamp_maps, shadow_sampler, uv, i32(at.w), at.z);
}

fn shadow_plane(normal: vec3f) -> mat2x3f {
  let axis = select(vec3f(1,0,0), vec3f(0,1,0), abs(normal.x) > 0.9);
  let tangent = normalize(cross(axis, normal));
  return mat2x3f(tangent, cross(normal, tangent));
}

fn lamp_visibility(lamp: Light, world: vec3f, normal: vec3f, pixel: vec2f) -> f32 {
  let automatic = select(4.0 * length(world - lamp.position) / lamp.shadow_size, 0.02, lamp.spot > 0.5);
  let offset = select(automatic, lamp.shadow_normal_bias, lamp.shadow_normal_bias >= 0.0);
  let center = world + normal * offset;
  let at = lamp_shadow(lamp, center);
  if (lamp.shadow_softness == 0.0) { return lamp_compare(lamp, at, vec2f(0.0)); }
  let angle = noise(pixel) * 6.2831853;
  let turn = mat2x2f(vec2f(cos(angle), sin(angle)), vec2f(-sin(angle), cos(angle)));
  var lit = 0.0;
  if (lamp.shadow_softness < 0.0) {
    // The automatic filter spans a few texels at any distance.
    for (var i = 0; i < 12; i++) {
      lit += lamp_compare(lamp, at, turn * TAPS[i + 4] * 1.5);
    }
    return lit / 12.0;
  }
  // A world-space radius can cross a face boundary. Reproject each sample
  // on the receiver plane so its depth and face both follow the surface.
  let plane = shadow_plane(normal);
  for (var i = 0; i < 16; i++) {
    let sample = center + plane * (turn * TAPS[i + 4] * lamp.shadow_softness);
    lit += lamp_compare(lamp, lamp_shadow(lamp, sample), vec2f(0.0));
  }
  return lit / 16.0;
}

// Schlick's term, how much more a surface reflects the more glancing the angle whose cosine is
// `cosine`. Clamped: a dot product of unit vectors can round past 1, where `pow` is undefined.
fn glancing(cosine: f32) -> f32 {
  return pow(1.0 - clamp(cosine, 0.0, 1.0), 5.0);
}

// Specular light, as microfacets reflect it: how much of `light` coming from `l` bounces to the eye.
// None when the light comes from right behind, opposite the eye, where there's no halfway direction.
fn specular(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, roughness: f32, f0: vec3<f32>) -> vec3<f32> {
  let halfway = l + v;
  if (dot(halfway, halfway) < 1e-8) {
    return vec3<f32>(0.0);
  }
  let h = normalize(halfway);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-4);
  let nh = max(dot(n, h), 0.0);
  let alpha = max(roughness * roughness, 0.002);
  let a2 = alpha * alpha;
  let denominator = nh * nh * (a2 - 1.0) + 1.0;
  let distribution = a2 / (3.14159265 * denominator * denominator);
  let k = (roughness + 1.0) * (roughness + 1.0) / 8.0;
  let geometry = (nv / (nv * (1.0 - k) + k)) * (nl / (nl * (1.0 - k) + k));
  let fresnel = f0 + (vec3<f32>(1.0) - f0) * glancing(dot(h, v));
  return distribution * geometry * fresnel / (4.0 * nv) ;
}

// Toon bands: light in steps, softened a little at each.
fn banded(amount: f32, bands: f32) -> f32 {
  if (bands < 1.0) {
    return amount;
  }
  let scaled = amount * bands;
  let step = floor(scaled);
  return (step + smoothstep(0.45, 0.55, scaled - step)) / bands;
}

struct Shaded {
  // Fraction of diffuse illumination blocked by shadow casters, before the
  // material absorbs light. Only a film composite reads this result.
  shadow: f32,
  color: vec3<f32>,
  // Light that crosses the dielectric base and its coat.
  through: f32,
  tint: vec3f,
  ray: vec3f,
  // The way `ray` goes, whatever its length; a volume bends the view as far as it measures.
  filled: bool,
  ray_way: vec3f,
  facing: vec3f,
  blur: f32,
  normal: vec3<f32>,
  // Where it splits the view through it into colors: the ways red and blue bend, `ray` green's.
  dispersed: bool,
  ray_red: vec3f,
  ray_blue: vec3f,
  ray_red_way: vec3f,
  ray_blue_way: vec3f,
}

// Neighboring lanes of a secondary ray can meet unrelated triangles,
// or have no ray at all. Their UV differences are not texture gradients.
var<private> tracing: bool;

fn surface_sample(map: texture_2d<f32>, filtering: sampler, uv: vec2f) -> vec4f {
  if (tracing) { return textureSampleLevel(map, filtering, uv, 0.0); }
  return textureSample(map, filtering, uv);
}

fn layer_sample(uv: vec2f, layer: i32) -> vec4f {
  if (tracing) { return textureSampleLevel(layer_maps, surface_sampler, uv, layer, 0.0); }
  return textureSample(layer_maps, surface_sampler, uv, layer);
}

// The normal a normal map gives a point: its red tilts the surface's normal along the tangent,
// toward where the texture's `u` grows, its green toward the top of the picture, each by
// `relief`, as glTF's `normalTexture` and its `scale` say. Unchanged without a map or a tangent.
fn relieved(in: Lit, normal: vec3<f32>) -> vec3<f32> {
  let read = surface_sample(normal_map, normal_sampler, in.uv).xyz * 2.0 - 1.0;
  let along = in.tangent.xyz - normal * dot(normal, in.tangent.xyz);
  if (in.extra.y == 0.0 || dot(along, along) < 1e-12) {
    return normal;
  }
  let tangent = normalize(along);
  let bitangent = cross(normal, tangent) * select(1.0, -1.0, in.tangent.w < 0.0);
  let tilted = tangent * read.x * in.extra.y + bitangent * read.y * in.extra.y + normal * read.z;
  if (dot(tilted, tilted) < 1e-12) {
    return normal;
  }
  return normalize(tilted);
}

// Whether what's drawn can be cut away, set as a pipeline is made. The GPU lights only what ends up
// in sight if no shader can throw a pixel away, so what's whole is drawn by one that can't.
override CUTS: bool = true;

// What a thing cuts away from itself, wherever it's drawn: beyond the clip plane, outside a
// sprite's circle, and what a film's cutout throws away.
fn cut(in: Lit) {
  if (CUTS && !kept(in)) { discard; }
}

fn kept(in: Lit) -> bool {
  if (dot(frame.clip, vec4f(in.world, 1.0)) < 0.0) { return false; }
  if (in.coat.w > 0.5 && distance(in.uv, vec2f(0.5)) > 0.5) { return false; }
  rejected = false;
  // @film-cutout
  return !rejected;
}

// How much of the light from all round reaches a sample of a solid thing at `pixel`: what the
// occlusion pass found its neighbours leave open, or all of it without occlusion.
@group(0) @binding(14) var ambient_map: texture_2d<f32>;

fn ambient_open(pixel: vec2f) -> f32 {
  if (frame.occlusion_on < 0.5) {
    return 1.0;
  }
  return textureLoad(ambient_map, vec2i(pixel), 0).r;
}

// How far, from its group's middle, the nearest thing capture `index` sees is in `direction`.
fn seen_from(index: i32, direction: vec3f) -> f32 {
  if (dot(direction, direction) < 1e-16) { return 60000.0; }
  // Normalize by the weight of occupied texels. Filtering a distance together with
  // an empty texel must not invent a far-away surface at a silhouette.
  let hit = textureSampleLevel(captures, sky_sampler, direction, index * 2 + 1, 0.0).rg;
  return select(60000.0, hit.x / max(hit.y, 1e-6), hit.y > 0.001);
}

// What a point `at` of a group that reflects what's round it sees in `direction`, as rough as
// `roughness`: premultiplied, its alpha how much of the sky it hides. The ray is followed out
// through what the capture saw from the group's middle, to where it first goes behind something,
// as Szirmay-Kalos's distance impostors find it, so a near thing is seen where it is from `at`,
// not where it is from the middle. A ray that leaves before meeting anything sees what's far that
// way.
fn surroundings(index: i32, at: vec3f, direction: vec3f, roughness: f32) -> vec4f {
  let record = palette[u32(frame.capture_base) + u32(index)];
  let start = at - record[0].xyz;
  let reach = max(length(start), 1e-8);
  // The first steps cover nearby geometry. Finish the remaining angular span in
  // texel-sized steps in inverse distance, down to the cube's angular resolution.
  // The center ray alone can miss small distant objects beside it.
  let tail = max(1, i32(textureDimensions(captures).x) / 32);
  var near = 0.0;
  var near_gap = seen_from(index, start) - length(start);
  var far = -1.0;
  var far_gap = 0.0;
  for (var step = 1; step <= 16 + tail; step++) {
    let remaining = f32(17 + tail - step);
    let t = reach * select(f32(step) / max(1.0, 17.0 - f32(step)),
                           16.0 * f32(tail + 1) / remaining, step > 16);
    let point = start + direction * t;
    let gap = seen_from(index, point) - length(point);
    if (gap <= 0.0) {
      far = t;
      far_gap = gap;
      break;
    }
    near = t;
    near_gap = gap;
  }
  var seen = direction;
  if (far < 0.0) {
    // Beyond the march, estimate the remaining travel from the distant sample.
    // A nearby object visible only from the cube center is a miss, not a hit.
    let distance = seen_from(index, direction);
    let travel = distance - dot(start, direction);
    if (travel <= near) { return vec4f(0.0); }
    seen = start + direction * travel;
  } else {
    // Between the last point in front of what it sees and the first behind, by secants.
    for (var refine = 0; refine < 4; refine++) {
      let fraction = clamp(near_gap / max(near_gap - far_gap, 1e-6), 0.1, 0.9);
      let t = mix(near, far, fraction);
      let point = start + direction * t;
      let gap = seen_from(index, point) - length(point);
      if (gap > 0.0) {
        near = t;
        near_gap = gap;
      } else {
        far = t;
        far_gap = gap;
      }
    }
    seen = start + direction * far;
    // Crossing a silhouette can jump from empty space to well behind a card.
    // Reject the discontinuity instead of stretching the card over the receiver.
    let tolerance = max(far - near, 2.0 * length(seen) / f32(textureDimensions(captures).x));
    if (-far_gap > tolerance) { return vec4f(0.0); }
  }
  return textureSampleLevel(captures, sky_sampler, seen, index * 2, roughness * record[0].w);
}

// What a surface at `at` facing `normal`, as rough as `roughness`, reflects in `direction`: what's
// round its group where the group reflects it and something's there, and the sky through the rest.
fn reflected_around(capture: i32, at: vec3f, direction: vec3f, normal: vec3f, roughness: f32) -> vec3f {
  let sky = reflected_light(direction, normal, roughness);
  // @film-reflection
  if (capture < 0 || frame.capture_read < 0.5) {
    return sky;
  }
  let near = surroundings(capture, at, direction, roughness);
  return near.rgb + (1.0 - near.a) * sky;
}

// The light the things round a point `at` facing `normal` send it, in red, green and blue, and
// the share of what's round it they cover, cosine-weighted, in alpha: as capture `index` saw them
// from its middle and gathered them into patches (capture/gather.wgsl). Each patch lights it as a
// small surface its size, facing its way, would: by the cosines at both ends over the distance
// squared, its own area added to keep what touches it finite, as a disc's light is.
fn bounced(index: i32, at: vec3f, normal: vec3f) -> vec4f {
  if (index < 0 || frame.capture_read < 0.5) {
    return vec4f(0.0);
  }
  let first = palette[u32(frame.capture_base) + u32(index)][1].x;
  if (first < 0.0) {
    return vec4f(0.0);
  }
  var light = vec3f(0.0);
  var covered = 0.0;
  for (var k = 0u; k < PATCHES; k++) {
    let sender = palette[u32(first) + k];
    let area = sender[0].w;
    if (area <= 0.0) {
      continue;
    }
    let apart = at - sender[1].xyz;
    let far = dot(apart, apart);
    let toward = apart * inverseSqrt(max(far, 1e-12));
    let received = -dot(normal, toward);
    let sent = dot(sender[2].xyz, toward);
    if (received <= 0.0 || sent <= 0.0) {
      continue;
    }
    let share = received * sent / (3.14159265 * far + area);
    light += sender[0].rgb * share;
    covered += area * share;
  }
  // Patches that overlap as seen from here cover no more than all round.
  let over = max(covered, 1.0);
  return vec4f(light / over, covered / over);
}

// How much of what's all round a surface still reflects off it, `open` of the light from all round
// reaching it: less in a crevice, the less the rougher, as Lagarde and de Rousiers approximate it.
fn reflection_open(open: f32, facing_eye: f32, roughness: f32) -> f32 {
  return clamp(pow(max(facing_eye, 0.0) + open, exp2(-16.0 * roughness - 1.0)) - 1.0 + open, 0.0, 1.0);
}

// A surface lit, `open` the share of the light from all round that reaches it: only that light, the
// fill and the sky it reflects, is hidden; the sun, the lamps and its glow reach it as they do.
fn illuminate(in: Lit, front: bool, open: f32) -> Shaded {
  cut(in);
  return lighting(in, front, open, select(-frame.forward, normalize(frame.eye - in.world), frame.projection.z > 0.5));
}

fn lighting(in: Lit, front: bool, open: f32, toward_eye: vec3f) -> Shaded {
  let texel = surface_sample(albedo_map, albedo_sampler, in.uv);
  // The surface's pictures, each read where its flag says, white where it has none.
  let finish = surface_sample(finish_map, surface_sampler, in.uv);
  let glowing = surface_sample(glow_map, surface_sampler, in.uv).rgb;
  let coat_read = layer_sample(in.uv, 0).rg;
  var surface = normalize(in.normal);
  // The normal map tilts the normal it was made against, the front's; a face seen from behind,
  // drawn on both sides, is lit by its other side, tilted alike.
  var normal = relieved(in, surface);
  if (!front) {
    surface = -surface;
    normal = -normal;
  }
  var albedo = texel.rgb * in.color_depth.rgb;
  // What it glows in, as much as its emission says: its own color, or the one its surface glows
  // in, pixel by pixel, as a glTF's emissive factor and texture say.
  var glow = select(albedo, own.glow * glowing, own.glows > 0.5) * in.material.z;
  // Pictures read pixel by pixel scale what the material says, as a glTF's textures do: the
  // finish's green the roughness and blue the metalness, the coat's red how much coat, and the
  // coat roughness's green the coat's, each where its flag says it's read.
  let reads = u32(in.extra.x + 0.5);
  var roughness = clamp(in.material.x * select(1.0, finish.g, (reads & FINISH_ROUGHNESS) != 0u), 0.02, 1.0);
  var metalness = in.material.y * select(1.0, finish.b, (reads & FINISH_METALNESS) != 0u);
  let bands = bands_of(in.material.w);
  let capture = reflecting(in.material.w);
  let glass = in.extra.z < -1.5;
  var shiny = in.extra.z > 0.5 || glass;
  var ior = select(1.5, in.extra.z, in.extra.z > 0.5);
  var transmission = 0.0;
  var optics: mat4x4f;
  // Whether a film's shader that changes its roughness or metalness makes it shine: not if matte.
  var paintable = in.extra.z >= 0.0;
  var layers: Layers;
  if (glass) {
    // Its optics block: what it lets through, whether it shines, and whether its layers follow.
    let row = u32(-in.extra.z - 2.0);
    optics = palette[row];
    transmission = optics[3].x;
    ior = optics[3].y;
    let says = u32(optics[3].w + 0.5);
    shiny = (says & OPTICS_SHINY) != 0u;
    paintable = (says & OPTICS_MATTE) == 0u;
    if ((says & OPTICS_LAYERS) != 0u) {
      layers = layers_at(u32(optics[1].w + 0.5), in.uv);
      // A film on an otherwise diffuse base adds the default shiny finish only where present.
      if (!shiny && layers.iridescence > 0.0) {
        roughness = 0.5;
      }
      // As much as its volume map lets through here, and as thick.
      transmission *= layers.transmission;
      optics[3].z *= layers.thickness;
    }
  }
  // @film-surface
  if ((u32(in.extra.w) & 1u) != 0u) {
    // As it is, whatever the light, and glowing on top if it glows.
    var flat: Shaded;
    flat.normal = surface;
    flat.color = albedo + glow;
    return flat;
  }
  var diffuse = albedo * (1.0 - metalness) * (1.0 - transmission);
  let ratio = (ior - 1.0) / (ior + 1.0);
  let dielectric = ratio * ratio;
  let f0 = mix(vec3f(dielectric), albedo, metalness);
  // What its layers do with light here; nothing at all without them.
  let response = respond(layers, in, normal, front, toward_eye, dielectric, albedo, metalness);
  // A film has its own reflecting interfaces even when the base matches air.
  shiny = (shiny && (ior > 1.0 || metalness > 0.0)) || response.iridescence > 0.0;
  var film_share = 0.0;
  if (response.iridescence > 0.0) {
    // Both diffuse and transmitted light use one share for all three channels.
    let film = response.environment_film;
    film_share = min(1.0, max(film.r, max(film.g, film.b)));
    diffuse *= 1.0 - response.iridescence * film_share;
  }
  let glancing_eye = glancing(dot(normal, toward_eye)) * select(metalness, 1.0, ior > 1.0);
  // A clear coat on top, as lacquer: a layer of its own, as shiny as its roughness whatever is
  // under it, which reflects more at a glancing angle and lets through what it doesn't reflect.
  // It lies smooth over the relief a normal map draws, as varnish over wood grain, as glTF's
  // clearcoat, three.js and Blender have it: it's shaded by the surface as it is.
  let coat = in.coat.x * select(1.0, coat_read.r, (reads & FINISH_COAT) != 0u);
  let coated = coat > 0.0;
  let coat_roughness = clamp(in.coat.y * select(1.0, coat_read.g, (reads & FINISH_COAT_ROUGHNESS) != 0u), 0.02, 1.0);
  let coat_glancing = glancing(dot(surface, toward_eye));
  let coat_fresnel = coat * (0.04 + 0.96 * coat_glancing);
  let under_coat = 1.0 - coat_fresnel;
  // The base reflects and transmits through the same sheen and clear coat.
  let under_layers = response.sheen_under * under_coat;
  let ambient = frame.ambient;
  let lambert = dot(normal, frame.toward);
  let surface_lambert = dot(surface, frame.toward);
  // Shadows fall on the surface as it is: a map's tilt shades it, but doesn't move its shadows.
  let receives = (u32(in.extra.w) & 2u) == 0u;
  var shadowed = 1.0;
  if ((lambert > 0.0 || (coated && surface_lambert > 0.0)) && receives && frame.sun_shadows > 0.5) {
    shadowed = mix(1.0, sunlit(in.world, surface, surface_lambert, in.clip.xy), frame.shadow_intensity);
  }
  // The light from all round: the sky's, and with a group lit by what's round it, the light the
  // things round it send, which hide that much of the sky. A crevice the occlusion finds hides the
  // sky's light as much as the things round it do, whichever hides more: both see the same
  // neighbours. What those things send is their own light, which no neighbour of theirs hides.
  let round = bounced(bouncing(in.material.w), in.world, normal);
  let fill = ambient_light(normal) * min(open, 1.0 - round.a) + round.rgb;
  let sunlight = (1.0 - ambient) * frame.sun * max(lambert, 0.0);
  var incident = fill + sunlight;
  var blocked = sunlight * (1.0 - shadowed);
  let sunshine = banded(max(lambert, 0.0) * shadowed, bands);
  let coat_sunshine = banded(max(surface_lambert, 0.0) * shadowed, bands);
  var light = fill + (1.0 - ambient) * frame.sun * sunshine;
  var glint = vec3<f32>(0.0);
  var coat_glint = vec3<f32>(0.0);
  let sun_glinting = frame.sun * (1.0 - ambient) * 3.14159265;
  if (shiny) {
    var sun_glint = specular(normal, toward_eye, frame.toward, roughness, f0) * sunshine;
    if (response.on) {
      sun_glint = layered_specular(response, normal, toward_eye, frame.toward, roughness, f0) * sunshine;
    }
    if (bands >= 1.0) {
      sun_glint = vec3<f32>(step(0.5, max(sun_glint.r, max(sun_glint.g, sun_glint.b))));
    }
    glint += sun_glint * sun_glinting;
  }
  if (coated) {
    var sun_coat = specular(surface, toward_eye, frame.toward, coat_roughness, vec3<f32>(0.04)).r * coat_sunshine;
    if (bands >= 1.0) {
      sun_coat = step(0.5, sun_coat);
    }
    coat_glint += sun_coat * coat * sun_glinting;
  }
  // The sheen's light, sent by fibres whatever the surface under them does, as the base's is.
  var sheen_light = vec3f(0.0);
  let sheening = any(response.sheen > vec3f(0.0));
  if (sheening) {
    sheen_light += response.sheen * sheen_lobe(normal, toward_eye, frame.toward, response.sheen_roughness) * sunshine * sun_glinting;
  }
  for (var index = 0u; index < u32(frame.lights); index++) {
    let lamp = lights[index];
    let reaching = lamp_light(lamp, in.world);
    let l = reaching.xyz;
    var strength = reaching.w;
    let facing = max(dot(normal, l), 0.0);
    let coat_facing = select(0.0, max(dot(surface, l), 0.0), coated);
    if (strength <= 0.0 || (facing <= 0.0 && coat_facing <= 0.0)) {
      continue;
    }
    incident += lamp.color * facing * strength;
    if (receives && lamp.layer >= 0.0) {
      let visibility = mix(1.0, lamp_visibility(lamp, in.world, surface, in.clip.xy), lamp.shadow_intensity);
      blocked += lamp.color * facing * strength * (1.0 - visibility);
      strength *= visibility;
    }
    light += lamp.color * banded(facing * strength, bands);
    let lit = facing * strength * lamp.color * 3.14159265;
    if (shiny) {
      if (response.on) {
        glint += layered_specular(response, normal, toward_eye, l, roughness, f0) * lit;
      } else {
        glint += specular(normal, toward_eye, l, roughness, f0) * lit;
      }
    }
    if (sheening) {
      sheen_light += response.sheen * sheen_lobe(normal, toward_eye, l, response.sheen_roughness) * lit;
    }
    if (coated) {
      let coat_lit = coat_facing * strength * lamp.color * 3.14159265;
      coat_glint += specular(surface, toward_eye, l, coat_roughness, vec3<f32>(0.04)).r * coat * coat_lit;
    }
  }
  // The rectangle lights (area/area.wgsl).
  let area = area_lighting(in.clip.xy, receives, in.world, in.receiver, normal, surface, toward_eye, roughness, f0, shiny, coat, coat_roughness, bands, response);
  incident += area.incident;
  blocked += area.blocked;
  light += area.light;
  glint += area.glint;
  coat_glint += area.coat_glint;
  sheen_light += area.sheen;
  var out: Shaded;
  // Compare linear luminance with and without the blockers. Other lamps
  // and ambient fill dilute a shadow. A dark scene alone never makes one.
  let luma = vec3f(0.2126, 0.7152, 0.0722);
  out.shadow = dot(blocked, luma) / max(dot(incident, luma), 1e-12);
  // Darker corners and outlines follow the surface's shape, not every bump its map draws.
  out.normal = surface;
  var reflected = vec3f(0.0);
  // What's around, reflected: sharp off something smooth, the sky's average off something rough;
  // off the coat as smooth as the coat is, and off what's under it through the rest.
  var reflection = reflect(-toward_eye, normal);
  if (shiny) {
    if (response.anisotropy > 0.0) {
      // Drawn out the way its highlights stretch.
      reflection = reflect(-toward_eye, anisotropic_normal(normal, toward_eye, response.across, roughness, response.anisotropy));
    }
    let around = reflected_around(capture, in.world, reflection, normal, roughness) * reflection_open(open, dot(normal, toward_eye), roughness);
    var fresnel = f0 + (max(vec3<f32>(1.0 - roughness), f0) - f0) * glancing_eye;
    if (response.iridescence > 0.0) {
      fresnel = mix(fresnel, response.environment_film, response.iridescence);
    }
    reflected = around * fresnel * mix(1.0, 0.5, roughness) * under_layers;
  }
  if (coated) {
    let coat_reflection = reflect(-toward_eye, surface);
    let coat_around = reflected_around(capture, in.world, coat_reflection, surface, coat_roughness) * reflection_open(open, dot(surface, toward_eye), coat_roughness);
    reflected += coat_around * coat_fresnel * mix(1.0, 0.5, coat_roughness);
  }
  if (transmission > 0.0) {
    let base = dielectric + (max(1.0 - roughness, dielectric) - dielectric) * glancing_eye;
    // Leave coverage for the reflection even when the view behind the film is clear.
    let fresnel = mix(base, film_share, response.iridescence);
    out.through = transmission * (1.0 - metalness) * (1.0 - fresnel) * under_layers;
    out.tint = albedo;
    // Snell's law. A mesh-local ray of given length travels farther under
    // scale. Project its endpoint through this camera, including ortho views.
    let ray = refract(-toward_eye, faceForward(normal, -toward_eye, normal), 1.0 / ior);
    let local = mat3x3f(optics[0].xyz, optics[1].xyz, optics[2].xyz) * ray;
    out.ray = ray * (optics[3].z / max(length(local), 1e-20));
    out.ray_way = ray;
    out.facing = faceForward(normal, -toward_eye, normal);
    out.blur = max(roughness * roughness - 0.0004, 0.0) * clamp(2.0 * (ior - 1.0), 0.0, 1.0);
    let spread = dispersion_spread(ior, optics[0].w);
    // A volume measures how far the view goes through it, so it parts the colors without a thickness.
    // A zero thickness texel marks a thin wall. Positive texels use the actual geometry.
    out.filled = (u32(optics[3].w + 0.5) & OPTICS_VOLUME) != 0u &&
      ((layers.maps & LAYER_THICKNESS) == 0u || layers.thickness > 0.0);
    if (spread > 0.0 && (optics[3].z > 0.0 || out.filled)) {
      out.dispersed = true;
      out.ray_red = refracted(toward_eye, normal, max(ior - spread, 1.0), optics);
      out.ray_blue = refracted(toward_eye, normal, ior + spread, optics);
      let facing = faceForward(normal, -toward_eye, normal);
      out.ray_red_way = refract(-toward_eye, facing, 1.0 / max(ior - spread, 1.0));
      out.ray_blue_way = refract(-toward_eye, facing, 1.0 / (ior + spread));
    }
  }
  // The clear coat covers the sheen and the surface's own glow as well.
  let base_light = diffuse * light + glint;
  out.color = (base_light + glow) * under_coat + coat_glint + reflected;
  if (sheening) {
    let fibres = sheen_light + response.sheen * response.sheen_albedo * fill;
    out.color = base_light * under_layers + (fibres + glow) * under_coat + coat_glint + reflected;
  }
  return out;
}

// The author's edit changes the material. Coverage fades everything it
// contributes, including highlights, while transmission only replaces diffuse.
fn composite(in: Lit, shaded: Shaded, alpha: f32) -> vec4f {
  return painted_layer(in, shaded, alpha, select(-frame.forward, normalize(frame.eye - in.world), frame.projection.z > 0.5));
}

fn painted_layer(in: Lit, shaded: Shaded, alpha: f32, toward_eye: vec3f) -> vec4f {
  var opacity = clamp(alpha * in.tint.a, 0.0, 1.0);
  var color = shaded.color;
  // @film-composite
  return vec4f(color, opacity);
}

fn view_normal(in: Lit, shaded: Shaded) -> vec4f {
  return vec4f((frame.view * vec4<f32>(shaded.normal, 0.0)).xyz, layer_code(in.extra.w));
}

struct Samples {
  @location(0) color: vec4<f32>,
  // The view-space normal, and 1 where something is drawn.
  @location(1) normal: vec4<f32>,
  @location(2) depth: f32,
}

@fragment
fn fs_scene(in: Lit, @builtin(front_facing) front: bool) -> Samples {
  if (CUTS && alpha_of(surface_sample(albedo_map, albedo_sampler, in.uv) * in.coat.z) < own.cutoff) {
    discard;
  }
  let shaded = illuminate(in, front, ambient_open(in.clip.xy));
  var out: Samples;
  out.color = composite(in, shaded, 1.0);
  // Zero means empty. The low bit distinguishes lit surfaces from unlit ones in every layer.
  out.normal = view_normal(in, shaded);
  out.depth = in.color_depth.w;
  return out;
}

// As `fs_scene`, drawn with several samples a pixel: a texture's cutout covers as many of them as its
// alpha does across the pixel, so its edge is smooth where `fs_scene` cuts it hard.
@fragment
fn fs_scene_covered(in: Lit, @builtin(front_facing) front: bool) -> Samples {
  let alpha = alpha_of(surface_sample(albedo_map, albedo_sampler, in.uv) * in.coat.z);
  // Where its alpha doesn't change across the pixel, there's no edge to smooth: it's covered
  // where it reaches the cutoff, as `fs_scene` has it, an alpha of 1 at a cutoff of 1 included.
  let across = fwidth(alpha);
  let edge = select(clamp((alpha - own.cutoff) / max(across, 1e-4) + 0.5, 0.0, 1.0), select(0.0, 1.0, alpha >= own.cutoff), across < 1e-4);
  let coverage = select(edge, 1.0, !CUTS || own.cutoff <= 0.0);
  if (CUTS && coverage <= 0.0) {
    discard;
  }
  let shaded = illuminate(in, front, ambient_open(in.clip.xy));
  var out: Samples;
  out.color = vec4<f32>(composite(in, shaded, 1.0).rgb, coverage);
  out.normal = view_normal(in, shaded);
  out.depth = in.color_depth.w;
  return out;
}

fn clear_color(in: Lit, front: bool) -> vec4f {
  let alpha = clear_alpha_of(surface_sample(albedo_map, albedo_sampler, in.uv) * in.coat.z);
  if (alpha <= 0.0) { discard; }
  // Occlusion is found among the solid things, behind what's clear: a clear thing gets all its light.
  let layer = composite(in, illuminate(in, front, 1.0), alpha);
  let color = mix(layer.rgb, frame.fog, mist(in.color_depth.w, in.world.y));
  // The destination already includes all the scattered light. Replace the
  // covered share of its foreground light so only the air behind us fades.
  let foreground = volume_light(ambient_map, in.clip.xy, in.color_depth.w);
  return vec4f((color + foreground) * layer.a, layer.a);
}

// After the last pane has read the solid depth, let the nearest visible
// transparent contributor supply both the distance and orientation of the cube texel.
struct PaneSurface {
  @location(0) depth: f32,
  @location(1) normal: vec4f,
}

@fragment
fn fs_clear_depth(in: Lit, @builtin(front_facing) front: bool) -> PaneSurface {
  if (free_volume(in)) { discard; }
  let alpha = clear_alpha_of(surface_sample(albedo_map, albedo_sampler, in.uv) * in.coat.z);
  if (alpha <= 0.0) { discard; }
  let shaded = illuminate(in, front, 1.0);
  let layer = composite(in, shaded, alpha);
  if (layer.a <= 0.0) { discard; }
  return PaneSurface(in.color_depth.w, view_normal(in, shaded));
}

// What the occlusion pass reads, one sample a pixel over a frame wider than the picture: the
// nearest surfaces' normals and depths, then how deep the things they belong to go.
struct Front {
  @location(0) normal: vec4<f32>,
  @location(1) depth: vec2<f32>,
}

@fragment
fn fs_front(in: Lit, @builtin(front_facing) front: bool) -> Front {
  if (CUTS && alpha_of(surface_sample(albedo_map, albedo_sampler, in.uv) * in.coat.z) < own.cutoff) {
    discard;
  }
  cut(in);
  let surface = select(-1.0, 1.0, front) * normalize(in.normal);
  var out: Front;
  out.normal = vec4<f32>((frame.view * vec4<f32>(surface, 0.0)).xyz, 1.0);
  out.depth = vec2<f32>(in.color_depth.w, 0.0);
  return out;
}

// The nearest faces turned away from the camera, where the things behind the nearest surfaces end.
@fragment
fn fs_back(in: Lit) -> @location(0) vec2<f32> {
  if (CUTS && alpha_of(surface_sample(albedo_map, albedo_sampler, in.uv) * in.coat.z) < own.cutoff) {
    discard;
  }
  cut(in);
  return vec2<f32>(0.0, in.color_depth.w);
}

struct Counted {
  @location(0) color: vec4f,
  @location(1) layers: f32,
}

@fragment
fn fs_clear(in: Lit, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  return clear_color(in, front);
}

@fragment
fn fs_count_clear(in: Lit, @builtin(front_facing) front: bool) -> Counted {
  return Counted(clear_color(in, front), 1.0);
}
