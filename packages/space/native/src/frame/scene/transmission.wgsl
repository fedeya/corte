// The camera color up to this draw, in linear premultiplied light. A ray
// cannot fetch an object in front of the pane or see outside this camera.
@group(0) @binding(11) var behind: texture_2d<f32>;
@group(0) @binding(12) var scene_depth: texture_2d_array<f32>;
// Normals for the opaque scatter pass, the fog volume when reading through glass.
@group(0) @binding(13) var scene_aux: texture_2d<f32>;

// A sampled ray already includes the light between its pixel and the pane.
// Only light on the far side of the pane travels through the glass.
fn beyond_pane(color: vec4f, foreground: vec3f) -> vec4f {
  if (frame.scatter <= 0.0) { return color; }
  return vec4f(max(color.rgb - foreground, vec3f(0.0)), color.a);
}

fn tap_behind(p: vec2i, z: f32, fallback: vec4f, foreground: vec3f) -> vec4f {
  if (any(p < vec2i(0)) || any(p >= vec2i(textureDimensions(behind)))) {
    return fallback;
  }
  if (textureLoad(scene_depth, p, 0, 0).r < z) {
    return fallback;
  }
  return beyond_pane(textureLoad(behind, p, 0), foreground);
}

// Check all four contacts before filtering. This also keeps nearby lettering
// on the camera side of the glass out of the blurred image.
fn behind_at(pixel: vec2f, z: f32, fallback: vec4f, foreground: vec3f) -> vec4f {
  let base = pixel - 0.5;
  let p = vec2i(floor(base));
  let f = fract(base);
  // The fallback has already had its own foreground removed. Leave it alone
  // when a tap goes offscreen or hits something in front of the glass.
  let top = mix(tap_behind(p, z, fallback, foreground), tap_behind(p + vec2i(1, 0), z, fallback, foreground), f.x);
  let bottom = mix(tap_behind(p + vec2i(0, 1), z, fallback, foreground), tap_behind(p + vec2i(1, 1), z, fallback, foreground), f.x);
  return mix(top, bottom, f.y);
}

// Where the view through a pane lands in the picture, and whether it's on something solid there.
struct Landing {
  pixel: vec2f,
  solid: bool,
  contact: vec4f,
  layer: u32,
  sample: u32,
}

// Where a point lands in the picture, in pixels: far out of it when it's behind the camera.
fn picture_at(p: vec3f) -> vec2f {
  let clip = frame.view_proj * vec4f(p, 1.0);
  if (clip.w <= 0.0) { return vec2f(-1e6); }
  return clamp((clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * frame.size, vec2f(-1e6), vec2f(1e6));
}

fn transmitted(in: Lit, shaded: Shaded, landing: Landing, pane: vec4f, foreground: vec3f) -> vec4f {
  let pixel = landing.pixel;
  var original = pane;
  if (landing.solid) { original = contact_color(foreground, landing.contact); }
  let radius = shaded.blur * frame.size.y * 0.06 - 0.5;
  if (radius <= 0.0) {
    if (landing.solid) { return original; }
    if (frame.scatter > 0.0 && all(abs(pixel - in.clip.xy) < vec2f(1e-4))) { return original; }
    let air = volume_light(scene_aux, pixel, in.color_depth.w);
    return behind_at(pixel, in.color_depth.w, original, air);
  }
  // A golden-angle disk, rotated per pixel to break up repeated edges. Keep
  // the pattern fixed across frames, even when the camera moves.
  let angle = 6.2831853 * fract(52.982 * fract(dot(floor(in.clip.xy), vec2f(0.06711056, 0.00583715))));
  var axis = vec2f(cos(angle), sin(angle));
  let turn = mat2x2f(vec2f(-0.73736888, 0.67549029), vec2f(-0.67549029, -0.73736888));
  var sum = vec4f(0.0);
  for (var i = 0u; i < 40u; i++) {
    let r = sqrt((f32(i) + 0.5) / 40.0);
    let sample = pixel + axis * r * radius;
    if (landing.solid) {
      // Frosted volumes filter neighboring refracted rays. Outside this
      // surface's coverage keep the central ray, never the camera pixel.
      var tap = original;
      if (all(sample >= vec2f(0.0)) && all(sample < frame.size)) {
        let hit = contact_at(vec2i(sample), landing.layer, landing.sample);
        if (hit.w != -3.0) { tap = contact_color(foreground, hit); }
      }
      sum += tap;
    } else {
      let air = volume_light(scene_aux, sample, in.color_depth.w);
      sum += behind_at(sample, in.color_depth.w, original, air);
    }
    axis = turn * axis;
  }
  return sum / 40.0;
}

struct Pane {
  shaded: Shaded,
  layer: vec4f,
}

fn pane_at(in: Lit, front: bool) -> Pane {
  let alpha = clear_alpha_of(textureSample(albedo_map, albedo_sampler, in.uv) * in.coat.z);
  if (alpha <= 0.0) { discard; }
  let shaded = illuminate(in, front, 1.0);
  let layer = composite(in, shaded, alpha);
  if (layer.a <= 0.0) { discard; }
  return Pane(shaded, layer);
}

// Where the view lands in each color: one place, or three through glass that parts them.
struct Landings {
  red: Landing,
  green: Landing,
  blue: Landing,
}

fn transmission_color(in: Lit, pane: Pane, crossed: Medium, landings: Landings) -> vec4f {
  let shaded = pane.shaded;
  let layer = pane.layer;
  let original = textureLoad(behind, vec2i(in.clip.xy), 0);
  let foreground = volume_light(scene_aux, in.clip.xy, in.color_depth.w);
  let behind_pane = beyond_pane(original, foreground);
  let air_light = foreground + crossed.gaps;
  var back = transmitted(in, shaded, landings.green, behind_pane, air_light);
  if (shaded.dispersed) {
    // Each color seen where its own ray lands, as through a prism.
    let red = transmitted(in, shaded, landings.red, behind_pane, air_light);
    let blue = transmitted(in, shaded, landings.blue, behind_pane, air_light);
    // One alpha must cover all three premultiplied channels, even at a clear edge.
    back = vec4f(red.r, back.g, blue.b, max(red.a, max(back.a, blue.a)));
  }
  // The background already contains foreground fog. Keep that share
  // outside the medium, and fog the newly scattered light on its way out.
  let amount = mist(in.color_depth.w, in.world.y);
  let absorbed = 1.0 - crossed.through;
  back = vec4f(back.rgb * crossed.through + crossed.gaps + amount * frame.fog * absorbed + (1.0 - amount) * crossed.light,
    1.0 - dot(crossed.through, vec3f(1.0 / 3.0)) * (1.0 - back.a));
  let surface = mix(layer.rgb, frame.fog * (1.0 - shaded.through), amount);
  let color = surface + shaded.through * shaded.tint * back.rgb + foreground;
  let coverage = 1.0 - shaded.through * (1.0 - back.a);
  // As in the scatter pass, light in front of a clear background covers it.
  let air = clamp(max(foreground.r, max(foreground.g, foreground.b)), 0.0, 1.0);
  return mix(original, vec4f(color, max(coverage, air)), layer.a);
}

// A pane bends the view as its thickness says.
fn bent(in: Lit, shaded: Shaded) -> Landings {
  return Landings(
    Landing(picture_at(in.world + shaded.ray_red), false, vec4f(0.0), 0u, 0u),
    Landing(picture_at(in.world + shaded.ray), false, vec4f(0.0), 0u, 0u),
    Landing(picture_at(in.world + shaded.ray_blue), false, vec4f(0.0), 0u, 0u),
  );
}

fn plain_glass(in: Lit, front: bool) -> vec4f {
  var empty: Medium;
  empty.through = vec3f(1.0);
  let pane = pane_at(in, front);
  return transmission_color(in, pane, empty, bent(in, pane.shaded));
}

// Volumes need both center and centroid. Pack UVs into the
// unused fourth components so four film columns, sample index and facing
// still fit the 16 inter-stage variables.
struct VolumeVertex {
  @invariant @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal_u: vec4f,
  @location(2) local_v: vec4f,
  @location(3) color_depth: vec4f,
  @location(4) @interpolate(perspective, centroid) covered: vec4f,
  @location(5) material: vec4f,
  @location(6) @interpolate(flat) extra: vec4f,
  @location(7) coat: vec4f,
  @location(8) tangent: vec4f,
  @location(9) tint: vec4f,
  // @film-fields
}

@vertex
fn vs_volume(vertex: Vertex, instance: Instance, @builtin(vertex_index) index: u32) -> VolumeVertex {
  let in = lit_vertex(vertex, instance);
  var out: VolumeVertex;
  out.clip = in.clip;
  // A free grid uses the footprint of its exit faces, including when the
  // camera is inside. Keep their world positions for the boundary tree and
  // put coverage at the near plane so an opaque hit inside cannot hide it.
  if (free_volume(in)) { out.clip.z = out.clip.w; }
  out.world = in.world;
  out.normal_u = vec4f(in.normal, in.uv.x);
  out.local_v = vec4f(in.local_position, in.uv.y);
  // Carry one vertex index flat to identify the rasterized surface in
  // the tree. The normal scale is constant across the whole draw.
  out.covered = vec4f(in.world, in.extra.y);
  out.color_depth = in.color_depth;
  out.material = in.material;
  out.extra = vec4f(in.extra.x, f32(index), in.extra.zw);
  out.coat = in.coat;
  out.tangent = in.tangent;
  out.tint = in.tint;
  // @film-transfer
  return out;
}

fn unpack_volume(in: VolumeVertex) -> Lit {
  var out: Lit;
  out.clip = in.clip;
  out.world = in.world;
  out.receiver = in.covered.xyz;
  out.normal = in.normal_u.xyz;
  out.local_position = in.local_v.xyz;
  out.uv = vec2f(in.normal_u.w, in.local_v.w);
  out.color_depth = in.color_depth;
  out.material = in.material;
  out.extra = vec4f(in.extra.x, in.covered.w, in.extra.zw);
  out.coat = in.coat;
  out.tangent = in.tangent;
  out.tint = in.tint;
  // @film-transfer
  return out;
}

override MULTISAMPLED: bool = false;

// Rasterization rounds projected corners to the sample grid. Recover
// the intersection of the pixel-center ray with the actual triangle
// plane. In a close perspective view a small error here moves a distant
// contact across the edge of a subpixel object.
fn volume_entry(vertex: VolumeVertex, front: bool) -> Lit {
  let input = unpack_volume(vertex);
  let dx = dpdx(input.world);
  let dy = dpdy(input.world);
  let plane = cross(dx, dy);
  let pixel = floor(input.clip.xy) + 0.5;
  let way = ray_of(pixel);
  let denom = dot(plane, way);
  var out = input;
  if (denom != 0.0) {
    let at = world_of(view_at(pixel, input.color_depth.w));
    out.world = at + way * (dot(plane, input.world - at) / denom);
  }
  if (!MULTISAMPLED) { return out; }

  var offset = vec2f(0.0);
  if (any(vertex.covered.xyz != input.world)) {
    let winding = boundary[0].z * select(-1.0, 1.0, front);
    // The farthest corner of the local pixel parallelogram is half
    // its longer diagonal. Include the actual centroid displacement
    // too, since perspective interpolation is only locally affine.
    let radius = max(0.5 * max(length(dx + dy), length(dx - dy)), distance(vertex.covered.xyz, out.world));
    if (!covers_center(out.world, vertex.covered.xyz, way, winding, vertex.extra.y, radius)) {
      // At an outline only the centroid is covered. Express its offset in
      // the triangle plane so the material and cutouts follow it too.
      out.world = vertex.covered.xyz;
      let delta = out.world - input.world;
      let area = dot(plane, plane);
      if (area > 0.0) {
        offset = vec2f(dot(cross(delta, dy), plane), dot(cross(dx, delta), plane)) / area;
      }
    }
    out.color_depth.w = (frame.view * vec4f(out.world, 1.0)).z;
  }
  // All perspective interpolants are affine in the same triangle plane.
  out.uv += offset.x * dpdx(input.uv) + offset.y * dpdy(input.uv);
  out.normal += offset.x * dpdx(input.normal) + offset.y * dpdy(input.normal);
  out.tangent += offset.x * dpdx(input.tangent) + offset.y * dpdy(input.tangent);
  out.local_position += offset.x * dpdx(input.local_position) + offset.y * dpdy(input.local_position);
  out.color_depth = vec4f(input.color_depth.rgb + offset.x * dpdx(input.color_depth.rgb) + offset.y * dpdy(input.color_depth.rgb), out.color_depth.w);
  out.coat.z += offset.x * dpdx(input.coat.z) + offset.y * dpdy(input.coat.z);
  out.tint += offset.x * dpdx(input.tint) + offset.y * dpdy(input.tint);
  // @film-entry
  return out;
}

// Start the same straight ray for the opaque search and the density walk.
// The projection maps near to z = w. Intersect the exit sample's ray with
// that plane. An orthographic camera can fit it behind the eye.
fn free_entry(exit: Lit, front: bool) -> Lit {
  if (front) { discard; }
  let eye = frame.view_proj * vec4f(frame.eye, 1.0);
  let step = frame.view_proj * vec4f(frame.forward, 0.0);
  let near = (eye.z - eye.w) / (step.w - step.z);
  let z = dot(exit.world - frame.eye, frame.forward);
  if (z <= near) { discard; }
  var entry = exit;
  if (frame.projection.z > 0.5) {
    let way = (exit.world - frame.eye) / z;
    entry.world = frame.eye + way * near;
    entry.normal = -normalize(way);
  } else {
    entry.world = exit.world - frame.forward * (z - near);
    entry.normal = -frame.forward;
  }
  entry.color_depth.w = near;
  return entry;
}

fn filled_glass(input: VolumeVertex, front: bool, sample: u32) -> vec4f {
  let in = volume_entry(input, front);
  if (free_volume(in)) {
    var entry = free_entry(in, front);
    let way = -entry.normal;
    let crossed = traverse(entry, volume_of(entry), entry.normal, way, 0u, sample);
    if (all(crossed.through == vec3f(1.0)) && all(crossed.light == vec3f(0.0))) { discard; }
    entry.world += way * crossed.start;
    entry.color_depth.w += crossed.start * dot(way, frame.forward);
    var pane: Pane;
    pane.layer.a = clamp(in.tint.a * in.coat.z, 0.0, 1.0);
    pane.shaded.through = 1.0;
    pane.shaded.tint = vec3f(1.0);
    let hit = crossed.landing;
    return transmission_color(entry, pane, crossed, Landings(hit, hit, hit));
  }
  var pane = pane_at(in, front);
  var crossed: Medium;
  crossed.through = vec3f(1.0);
  var landings = bent(in, pane.shaded);
  if (front && pane.shaded.filled && pane.shaded.through > 0.0) {
    let volume = volume_of(in);
    crossed = traverse(in, volume, pane.shaded.normal, normalize(pane.shaded.ray_way), 0u, sample);
    pane.shaded.tint = vec3f(1.0);
    landings.green = crossed.landing;
    if (pane.shaded.dispersed) {
      let r = traverse(in, volume, pane.shaded.normal, normalize(pane.shaded.ray_red_way), 1u, sample);
      let b = traverse(in, volume, pane.shaded.normal, normalize(pane.shaded.ray_blue_way), 2u, sample);
      landings.red = r.landing;
      landings.blue = b.landing;
      crossed.through.r = r.through.r;
      crossed.through.b = b.through.b;
      crossed.gaps.r = r.gaps.r;
      crossed.gaps.b = b.gaps.b;
    }
  }
  return transmission_color(in, pane, crossed, landings);
}

// A volume takes one snapshot of what's behind it, so only its first surface at each sample shades
// it, whatever the order of its triangles. This draws their depths before `fs_filled` draws the
// surfaces that have them: it keeps what `pane_at` keeps, or what's cut out would hide the rest.
@fragment
fn fs_first(input: VolumeVertex, @builtin(front_facing) front: bool) {
  let in = volume_entry(input, front);
  if (free_volume(in)) { _ = free_entry(in, front); return; }
  var alpha = clear_alpha_of(textureSample(albedo_map, albedo_sampler, in.uv) * in.coat.z) * in.tint.a;
  cut(in);
  // @film-coverage
  if (alpha <= 0.0) { discard; }
}

@fragment
fn fs_filled(in: VolumeVertex, @builtin(sample_index) sample: u32, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  return filled_glass(in, front, sample);
}

@fragment
fn fs_count_volume(in: VolumeVertex, @builtin(sample_index) sample: u32, @builtin(front_facing) front: bool) -> Counted {
  return Counted(filled_glass(in, front, sample), 1.0);
}

@fragment
fn fs_transmission(in: Lit, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  return plain_glass(in, front);
}

@fragment
fn fs_count_transmission(in: Lit, @builtin(front_facing) front: bool) -> Counted {
  return Counted(plain_glass(in, front), 1.0);
}

// The same first-surface depth test as fs_first, retaining the inputs to
// Snell's law for each covered sample. R32Float supports multisampling.
struct Entry {
  @location(0) x: f32,
  @location(1) y: f32,
  @location(2) z: f32,
  @location(3) nx: f32,
  @location(4) ny: f32,
  @location(5) nz: f32,
  @location(6) ior: f32,
  @location(7) spread: f32,
}

@fragment
fn fs_launch(input: VolumeVertex, @builtin(front_facing) front: bool) -> Entry {
  let in = volume_entry(input, front);
  if (free_volume(in)) {
    let entry = free_entry(in, front);
    return Entry(entry.world.x, entry.world.y, entry.world.z, entry.normal.x, entry.normal.y, entry.normal.z, 1.0, 0.0);
  }
  let pane = pane_at(in, front);
  var out: Entry;
  if (front && pane.shaded.filled && pane.shaded.through > 0.0) {
    let optics = palette[u32(-in.extra.z - 2.0)];
    let ior = optics[3].y;
    let n = pane.shaded.facing;
    out = Entry(in.world.x, in.world.y, in.world.z, n.x, n.y, n.z, ior, dispersion_spread(ior, optics[0].w));
  }
  return out;
}
