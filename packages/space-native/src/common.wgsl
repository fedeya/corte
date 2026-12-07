// What every pass shares: the frame's settings, the sky, fog, and how view space projects.

struct Frame {
  view_proj: mat4x4<f32>,
  // World to view: x right, y up, z forward, in world units.
  view: mat4x4<f32>,
  sun_view_proj: mat4x4<f32>,
  // The camera: where it is (w 1 for perspective), and which ways are right, up and forward.
  eye: vec4<f32>,
  right: vec4<f32>,
  up: vec4<f32>,
  forward: vec4<f32>,
  // The samples' width and height, samples a side, and 1 over the exposures.
  size: vec4<f32>,
  // How view space projects: x and y scale, 1 for perspective.
  projection: vec4<f32>,
  // xyz toward the sun; w the ambient share.
  toward: vec4<f32>,
  // The sun's color; w 1 when it casts shadows.
  sun: vec4<f32>,
  // Ambient light from above and below; sky.w 0 without a sky, 1 for a drawn one, 2 for one from
  // a picture; ground.w 1 when the sky is drawn where nothing covers.
  sky: vec4<f32>,
  ground: vec4<f32>,
  // The sun's shadow map: world units a texel, the edge's spread in texels, its size, its depth.
  shadow: vec4<f32>,
  // How many lights, and how many of them cast shadows.
  counts: vec4<f32>,
  // The drawn sky: its color overhead (w the cosine of the sun's radius), at the horizon (w the
  // sun's glow), and below it.
  zenith: vec4<f32>,
  horizon: vec4<f32>,
  below: vec4<f32>,
  // What's painted where nothing covers and no sky is drawn: w 1 when something is.
  background: vec4<f32>,
  // Fog: its color (w 1 when on), near, far, the height it thins from, and how fast.
  fog: vec4<f32>,
  fog_range: vec4<f32>,
  // Occlusion: radius, strength, 1 when on.
  occlusion: vec4<f32>,
  // Focus: distance, blur of what's infinitely far in samples, the widest blur, 1 when on.
  focus: vec4<f32>,
  // Bloom: strength, threshold, radius in quarter samples, 1 when on.
  bloom: vec4<f32>,
  // Outlines: color, width in samples; how far apart depths and normals must be to make an edge.
  outline: vec4<f32>,
  outline_edges: vec4<f32>,
  // Rays of sunlight: strength, decay, and where the sun is in the picture, from 0 to 1; w of
  // rays_on 1 when on, z 1 when the sun is in front of the camera.
  rays: vec4<f32>,
  rays_on: vec4<f32>,
  // x the curve light goes through on its way to the picture: 0 none, 1 AgX, 2 Khronos PBR Neutral;
  // y the stops it's brightened by before it.
  look: vec4<f32>,
  // A sky from a picture: its strength, the level it's drawn sharp at, how blurred it's drawn, and
  // its last reflected level; then the rows that turn a direction of the world into one of it.
  picture: vec4<f32>,
  picture_x: vec4<f32>,
  picture_y: vec4<f32>,
  picture_z: vec4<f32>,
}

@group(0) @binding(0) var<uniform> frame: Frame;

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
  var color = mix(frame.horizon.rgb, frame.zenith.rgb, smoothstep(0.0, 0.55, up));
  color = mix(color, frame.below.rgb, smoothstep(0.0, 0.12, -up));
  let facing = max(dot(direction, frame.toward.xyz), 0.0);
  let disk = smoothstep(frame.zenith.w - 0.00025, frame.zenith.w + 0.00025, facing);
  let glow = frame.horizon.w * (pow(facing, 96.0) * 0.9 + pow(facing, 10.0) * 0.25);
  return color + frame.sun.rgb * (disk * 6.0 + glow);
}

// Light from everywhere in a direction: the drawn sky, or the sky and ground colors.
fn surround(direction: vec3<f32>) -> vec3<f32> {
  if (frame.sky.w > 0.5) {
    let up = direction.y;
    let above = mix(frame.horizon.rgb, frame.zenith.rgb, smoothstep(0.0, 0.55, up));
    return mix(above, frame.below.rgb, smoothstep(0.0, 0.12, -up));
  }
  return mix(frame.ground.rgb, frame.sky.rgb, 0.5 + 0.5 * direction.y);
}

// The light a matte surface facing `normal` gets from everywhere: a picture's at its strength, or
// the ambient share of the sky round it.
fn ambient_light(normal: vec3<f32>) -> vec3<f32> {
  if (pictured()) {
    return picture_light(normal);
  }
  return frame.toward.w * surround(normal);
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
fn mist(z: f32, height: f32) -> f32 {
  if (frame.fog.w < 0.5) {
    return 0.0;
  }
  var amount = clamp((z - frame.fog_range.x) / max(1e-9, frame.fog_range.y - frame.fog_range.x), 0.0, 1.0);
  if (frame.fog_range.w > 0.0) {
    amount *= exp(-max(0.0, height - frame.fog_range.z) * frame.fog_range.w);
  }
  return amount;
}

// A sample's point in view space, from its pixel and depth.
fn view_at(pixel: vec2<f32>, z: f32) -> vec3<f32> {
  let ndc = vec2<f32>(pixel.x / frame.size.x * 2.0 - 1.0, 1.0 - pixel.y / frame.size.y * 2.0);
  let scale = select(1.0, z, frame.projection.z > 0.5);
  return vec3<f32>(ndc.x * scale / frame.projection.x, ndc.y * scale / frame.projection.y, z);
}

fn world_of(point: vec3<f32>) -> vec3<f32> {
  return frame.eye.xyz + frame.right.xyz * point.x + frame.up.xyz * point.y + frame.forward.xyz * point.z;
}

// The direction from the camera through a pixel, in the world.
fn ray_of(pixel: vec2<f32>) -> vec3<f32> {
  if (frame.projection.z < 0.5) {
    return frame.forward.xyz;
  }
  let point = view_at(pixel, 1.0);
  return normalize(frame.right.xyz * point.x + frame.up.xyz * point.y + frame.forward.xyz);
}

// Where a point of view space lands, in pixels.
fn pixel_of(point: vec3<f32>) -> vec2<f32> {
  let scale = select(1.0, point.z, frame.projection.z > 0.5);
  let ndc = vec2<f32>(point.x * frame.projection.x / scale, point.y * frame.projection.y / scale);
  return vec2<f32>((ndc.x * 0.5 + 0.5) * frame.size.x, (0.5 - ndc.y * 0.5) * frame.size.y);
}

// How wide, in samples, the blur of what's at depth `z` is; what nothing covers is infinitely far.
fn disc(z: f32, covered: bool) -> f32 {
  if (!covered) {
    return frame.focus.y;
  }
  return min(frame.focus.z, frame.focus.y * abs(1.0 - frame.focus.x / max(z, 1e-6)));
}
