// Light the fog scatters toward the camera: each lamp's and the sun's, in the fog along each
// pixel's ray up to what it meets, where nothing between the light and the air blocks it. Marched
// at half the picture's size, a block of four pixels at a time, and spread back over its pixels by
// `fs_scatter_add`. It reads the frame's lamps and shadow maps as the things' shaders do, from
// scene.wgsl, and the nearest depth and normal of each pixel from transmission.wgsl's bindings.

struct Block {
  // The block's nearest depth, or the fog's far end where nothing covers or it lies past it.
  z: f32,
}

// The nearest of a block of four pixels: what covers the most of the picture there.
fn block(at: vec2i) -> Block {
  var out: Block;
  out.z = frame.fog_far;
  let limit = vec2i(frame.size) - vec2i(1);
  for (var index = 0; index < 4; index++) {
    let pixel = min(at + vec2i(index & 1, index >> 1u), limit);
    if (textureLoad(scene_aux, pixel, 0).w > 0.5) {
      out.z = min(out.z, textureLoad(scene_depth, pixel, 0, 0).r);
    }
  }
  return out;
}

@fragment
fn fs_scatter(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let at = vec2i(position.xy) * 2;
  let seen = block(at);
  // The middle of the block, in the picture's pixels.
  let pixel = vec2f(at) + 1.0;
  // The half-float target can't hold arbitrary world depths. Keep the camera origin at zero
  // so the depth filter can still distinguish surfaces in front of the fog.
  return vec4f(scatter_to(pixel, seen.z), seen.z / frame.fog_far);
}

// A quadratic distribution spends more slices close to the camera. Each
// slice integrates the same clipped light and shadows as the background.
@fragment
fn fs_volume(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let size = ceil(frame.size / 8.0);
  let tile = floor(position.xy / size);
  let pixel = (position.xy - tile * size) * frame.size / size;
  let t = (tile.x + 8.0 * tile.y) / 63.0;
  let z = mix(max(frame.fog_near, 0.0), frame.fog_far, t * t);
  return vec4f(scatter_to(pixel, z), 1.0);
}

// A contact replaces the camera image, including its scattered light.
// Integrate the air beyond the shell once per distinct ray, before the
// glass filters neighboring contacts or attenuates the background.
@fragment
fn fs_refracted(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let p = vec2i(pixel.xy);
  let hit = textureLoad(behind, p, 0);
  let start = textureLoad(scene_depth, p, 0, 0);
  let exit = start.w;
  // Uncovered or shared sample, open water, or a solid inside the shell.
  if (exit == 0.0 || exit == NO_HIT || (hit.w > 0.0 && hit.w <= exit)) { return hit; }
  let point = start.xyz + exit * textureLoad(scene_depth, p, 1, 0).xyz;
  let way = beyond_exit(point);
  let span = select(NO_HIT, hit.w - exit, hit.w > 0.0);
  let light = scatter_air(pixel.xy, point, way, span);
  return vec4f(hit.rgb + light, hit.w);
}
