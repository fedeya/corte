// Pack one covered sample per dispatch. Channel 0 is green (or the only
// channel), 1 red, 2 blue. The last two only run for dispersion.
@group(0) @binding(1) var px: texture_2d<f32>;
@group(0) @binding(2) var py: texture_2d<f32>;
@group(0) @binding(3) var pz: texture_2d<f32>;
@group(0) @binding(4) var nx: texture_2d<f32>;
@group(0) @binding(5) var ny: texture_2d<f32>;
@group(0) @binding(6) var nz: texture_2d<f32>;
@group(0) @binding(7) var index: texture_2d<f32>;
@group(0) @binding(8) var spread: texture_2d<f32>;
@group(0) @binding(9) var depths: texture_2d<f32>;
@group(0) @binding(10) var routes: texture_storage_2d_array<rgba32float, write>;
@group(0) @binding(11) var results: texture_storage_2d_array<rgba32float, write>;
@group(0) @binding(12) var<uniform> route: vec4u;

fn last_exit(origin: vec3f, ray: vec3f) -> f32 {
  var entry = 0.0;
  loop {
    let exit = crossing(origin, ray, entry, true);
    if (exit == NO_HIT) { return exit; }
    entry = crossing(origin, ray, exit, false);
    if (entry == NO_HIT) { return exit; }
  }
  return NO_HIT;
}

@compute @workgroup_size(8, 8)
fn launch(@builtin(global_invocation_id) id: vec3u) {
  let p = id.xy;
  if (any(p >= textureDimensions(depths))) { return; }
  let layer = route.x;
  let sample = i32(route.y);
  // With scattering, layer zero holds a contact until the fog pass
  // writes its final layer. Restore ordinary depth after the last ray.
  if (layer == 1u || route.w != 0u) {
    textureStore(results, p, 0, textureLoad(depths, p, 0));
  }
  if (route.w != 0u) { return; }
  textureStore(routes, p, 0, vec4f(0.0));
  let ior = textureLoad(index, p, sample).r;
  if (ior == 0.0) {
    textureStore(results, p, layer, vec4f(0.0, 0.0, 0.0, -3.0));
    return;
  }
  let origin = vec3f(textureLoad(px, p, sample).r, textureLoad(py, p, sample).r, textureLoad(pz, p, sample).r);
  let normal = vec3f(textureLoad(nx, p, sample).r, textureLoad(ny, p, sample).r, textureLoad(nz, p, sample).r);
  // Share a ray only where the covered origin and refraction agree.
  if (sample != 0 && textureLoad(index, p, 0).r == ior &&
      all(origin == vec3f(textureLoad(px, p, 0).r, textureLoad(py, p, 0).r, textureLoad(pz, p, 0).r)) &&
      all(normal == vec3f(textureLoad(nx, p, 0).r, textureLoad(ny, p, 0).r, textureLoad(nz, p, 0).r))) {
    textureStore(results, p, layer, vec4f(0.0, 0.0, 0.0, -2.0));
    return;
  }
  let delta = textureLoad(spread, p, sample).r * array<f32,3>(0.0, -1.0, 1.0)[route.z];
  let incident = select(frame.forward, normalize(origin - frame.eye), frame.projection.z > 0.5);
  let ray = normalize(refract(incident, normal, 1.0 / max(ior + delta, 1.0)));
  let exit = last_exit(origin, ray);
  textureStore(routes, p, 0, vec4f(origin, exit));
  textureStore(routes, p, 1, vec4f(ray, 0.0));
  // A miss sees the world background. Never sample a camera foreground
  // object projected onto the same pixel as the exit.
  var back = vec4f(0.0, 0.0, 0.0, -1.0);
  if (frame.sky_shown > 0.5) {
    var way = ray;
    if (exit < NO_HIT) {
      way = beyond_exit(origin + exit * ray);
    }
    back = vec4f(sky_color(way), 0.0);
  } else if (frame.background_on > 0.5) {
    back = vec4f(frame.background, 0.0);
  }
  textureStore(results, p, layer, back);
}
