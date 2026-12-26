// What every pass shares: the frame's settings, the sky, fog, and how view space projects.

// The frame's settings, as `FrameUniform` in layout.rs lays them out: a test there checks that
// each member has the name and the offset it has here.
struct Frame {
  view_proj: mat4x4<f32>,
  // World to view: x right, y up, z forward, in world units.
  view: mat4x4<f32>,
  sun_view_proj: mat4x4<f32>,
  clip: vec4f,
  // The camera: where it is, and which ways are right, up and forward.
  eye: vec3<f32>,
  right: vec3<f32>,
  up: vec3<f32>,
  forward: vec3<f32>,
  // How view space projects: x and y scale, and z 1 for perspective.
  projection: vec3<f32>,
  mask_layer: f32,
  // The samples' width and height, samples a side, and the weight of one exposure: 1 over the exposures.
  size: vec2<f32>,
  samples: f32,
  weight: f32,
  // Toward the sun, and the share of light from all round.
  toward: vec3<f32>,
  ambient: f32,
  // The sun's color, and 1 when it casts shadows.
  sun: vec3<f32>,
  sun_shadows: f32,
  // Ambient light from above, and the sky: 0 none, the sky and ground colors instead; 1 a drawn
  // one; 2 one from a picture.
  sky: vec3<f32>,
  sky_kind: f32,
  // Ambient light from below, and 1 when the sky is drawn where nothing covers.
  ground: vec3<f32>,
  sky_shown: f32,
  // The drawn sky: its color overhead, with the cosine of the sun's radius; at the horizon, with
  // the sun's glow; and below it.
  zenith: vec3<f32>,
  sun_radius: f32,
  horizon: vec3<f32>,
  sun_glow: f32,
  below: vec3<f32>,
  // How many rectangle lights area_lights holds.
  area_lights: f32,
  // What's painted where nothing covers and no sky is drawn, and 1 when something is.
  background: vec3<f32>,
  background_on: f32,
  // Fog: its color, 1 when on, near, far, the height it thins from, and how fast.
  fog: vec3<f32>,
  fog_on: f32,
  fog_near: f32,
  fog_far: f32,
  fog_base: f32,
  fog_falloff: f32,
  // The sun's shadow map: world units a texel, the edge's spread in texels, its size, its depth.
  shadow_texel: f32,
  shadow_radius: f32,
  shadow_size: f32,
  shadow_depth: f32,
  lights: f32,
  shadow_intensity: f32,
  shadow_bias: f32,
  shadow_normal_bias: f32,
  // Pixels past the picture on each axis of the widened frame.
  @align(16) occlusion_margin: vec2<f32>,
  // Which of the frame's exposures this is, from 0. The exposures are averaged, so the post passes
  // that gather share their rays and taps out between them: see `exposure_share`.
  shutter_sample: f32,
  // Occlusion: radius, strength, 1 when on.
  @align(16) occlusion_radius: f32,
  occlusion_strength: f32,
  occlusion_on: f32,
  // Focus: distance, blur of what's infinitely far in samples, the widest blur, 1 when on.
  @align(16) focus_distance: f32,
  focus_blur: f32,
  focus_widest: f32,
  focus_on: f32,
  // Bloom: strength, threshold, radius in quarter samples, 1 when on.
  bloom_strength: f32,
  bloom_threshold: f32,
  bloom_radius: f32,
  bloom_on: f32,
  // Outlines: color, width in samples; how far apart depths and normals must be to make an edge.
  outline: vec3<f32>,
  outline_width: f32,
  outline_depth: f32,
  outline_normal: f32,
  // Rays of sunlight: strength, decay, and where the sun is in the picture, from 0 to 1; 1 when
  // on, and 1 when the sun is in front of the camera.
  @align(16) rays_strength: f32,
  rays_decay: f32,
  rays_sun: vec2<f32>,
  rays_on: f32,
  rays_visible: f32,
  // The curve light goes through on its way to the picture: 0 none, 1 AgX, 2 Khronos PBR Neutral;
  // and the stops it's brightened by before it.
  @align(16) tone: f32,
  exposure: f32,
  // A sky from a picture: its strength, the level it's drawn sharp at, how blurred it's drawn, and
  // its last reflected level; then the rows that turn a direction of the world into one of it.
  @align(16) picture_strength: f32,
  picture_level: f32,
  picture_blur: f32,
  picture_last: f32,
  picture_x: vec3<f32>,
  picture_y: vec3<f32>,
  picture_z: vec3<f32>,
  // Light the fog scatters: how bright, 0 none; how much more ahead than aside; and the sun's share.
  @align(16) scatter: f32,
  scatter_forward: f32,
  sun_scatter: f32,
  // What the groups that reflect what's round them see: 1 where this view's things show it; the
  // palette's row their matrices start at; and the first and last captures whose things this view
  // leaves out, a capture's own and the ones inside it, or -1 and -2.
  @align(16) capture_read: f32,
  capture_base: f32,
  capture_hidden: vec2<f32>,
}

@group(0) @binding(0) var<uniform> frame: Frame;

// How many of `count` rays or taps this exposure gathers, at least `least`, and how many all the
// frame's exposures gather together: the k-th is the one at `k * exposures + shutter_sample` of
// those, so the exposures, averaged, gather each once.
fn exposure_share(count: i32, least: i32) -> vec2<i32> {
  let exposures = max(i32(round(1.0 / frame.weight)), 1);
  let own = max((count + exposures - 1) / exposures, min(least, count));
  return vec2<i32>(own, own * exposures);
}

// The index among all the exposures' rays or taps of this exposure's `k`-th.
fn exposure_index(k: i32) -> i32 {
  return k * max(i32(round(1.0 / frame.weight)), 1) + i32(frame.shutter_sample);
}

fn noise(pixel: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(pixel, vec2<f32>(0.06711056, 0.00583715))));
}

// The sky in a direction, as it's drawn where nothing covers: its picture, or overhead to the
// horizon, the ground below it, and the sun.
fn sky_color(direction: vec3<f32>) -> vec3<f32> {
  if (pictured()) {
    return picture_drawn(direction);
  }
  let up = direction.y;
  var color = mix(frame.horizon, frame.zenith, smoothstep(0.0, 0.55, up));
  color = mix(color, frame.below, smoothstep(0.0, 0.12, -up));
  let facing = max(dot(direction, frame.toward), 0.0);
  let disk = smoothstep(frame.sun_radius - 0.00025, frame.sun_radius + 0.00025, facing);
  let glow = frame.sun_glow * (pow(facing, 96.0) * 0.9 + pow(facing, 10.0) * 0.25);
  return color + frame.sun * (disk * 6.0 + glow);
}

// Light from everywhere in a direction: the drawn sky, or the sky and ground colors.
fn surround(direction: vec3<f32>) -> vec3<f32> {
  if (frame.sky_kind > 0.5) {
    let up = direction.y;
    let above = mix(frame.horizon, frame.zenith, smoothstep(0.0, 0.55, up));
    return mix(above, frame.below, smoothstep(0.0, 0.12, -up));
  }
  return mix(frame.ground, frame.sky, 0.5 + 0.5 * direction.y);
}

// The light a matte surface facing `normal` gets from everywhere: a picture's at its strength, or
// the ambient share of the sky round it.
fn ambient_light(normal: vec3<f32>) -> vec3<f32> {
  if (pictured()) {
    return picture_light(normal);
  }
  return frame.ambient * surround(normal);
}

// What a surface facing `normal`, as rough as `roughness`, reflects in `direction`: a picture
// blurred as the roughness blurs it, or the sky there, toward its average as it roughens.
fn reflected_light(direction: vec3<f32>, normal: vec3<f32>, roughness: f32) -> vec3<f32> {
  if (pictured()) {
    return picture_reflected(direction, roughness);
  }
  return mix(surround(direction), surround(normal), roughness * roughness);
}

// How much fog there is in front of a point `z` deep, `height` above the ground.
fn fog_amount(z: f32, height: f32) -> f32 {
  if (frame.fog_on < 0.5) {
    return 0.0;
  }
  var amount = clamp((z - frame.fog_near) / max(1e-9, frame.fog_far - frame.fog_near), 0.0, 1.0);
  if (frame.fog_falloff > 0.0) {
    amount *= exp(-max(0.0, height - frame.fog_base) * frame.fog_falloff);
  }
  return amount;
}

// A reflected ray passes through the foreground air on its way back to
// the main camera. Factor that part out of the capture's transmittance.
fn mist(z: f32, world: vec3f) -> f32 {
  let total = fog_amount(z, world.y);
  if (frame.capture_read >= -1.5 || total <= 0.0) { return total; }
  let side = dot(frame.clip, vec4f(frame.eye, 1.0));
  let rate = dot(frame.clip.xyz, world - frame.eye);
  if (rate <= 0.0) { return total; }
  let t = clamp(-side / rate, 0.0, 1.0);
  let front = fog_amount(t * z, mix(frame.eye.y, world.y, t));
  return max(0.0, total - front) / max(1e-6, 1.0 - front);
}

// A sample's point in view space, from its pixel and depth.
fn view_at(pixel: vec2<f32>, z: f32) -> vec3<f32> {
  let ndc = vec2<f32>(pixel.x / frame.size.x * 2.0 - 1.0, 1.0 - pixel.y / frame.size.y * 2.0);
  let scale = select(1.0, z, frame.projection.z > 0.5);
  return vec3<f32>(ndc.x * scale / frame.projection.x, ndc.y * scale / frame.projection.y, z);
}

fn world_of(point: vec3<f32>) -> vec3<f32> {
  return frame.eye + frame.right * point.x + frame.up * point.y + frame.forward * point.z;
}

// The direction from the camera through a pixel, in the world.
fn ray_of(pixel: vec2<f32>) -> vec3<f32> {
  if (frame.projection.z < 0.5) {
    return frame.forward;
  }
  let point = view_at(pixel, 1.0);
  return normalize(frame.right * point.x + frame.up * point.y + frame.forward);
}

// Where a point of view space lands, in pixels.
fn pixel_of(point: vec3<f32>) -> vec2<f32> {
  let scale = select(1.0, point.z, frame.projection.z > 0.5);
  let ndc = vec2<f32>(point.x * frame.projection.x / scale, point.y * frame.projection.y / scale);
  return vec2<f32>((ndc.x * 0.5 + 0.5) * frame.size.x, (0.5 - ndc.y * 0.5) * frame.size.y);
}

// How wide, in samples, the blur of what's at depth `z` is; what nothing covers is infinitely far.
// The solid pass clears empty samples to f32::MAX, which survives the nearest-sample pick.
// This also distinguishes an empty ray from an orthographic hit at zero or negative depth.
fn disc(z: f32) -> f32 {
  if (z == bitcast<f32>(0x7f7fffffu)) {
    return frame.focus_blur;
  }
  return min(frame.focus_widest, frame.focus_blur * abs(1.0 - frame.focus_distance / max(z, 1e-6)));
}
