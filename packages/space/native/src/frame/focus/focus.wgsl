// Accumulate complete rows of each disc in linear light. Each shutter
// exposure sees different geometry, so it needs its own complete footprint.
@group(0) @binding(1) var image_map: texture_2d<f32>;
@group(0) @binding(2) var depth_map: texture_2d<f32>;
@group(0) @binding(3) var reach_map: texture_2d<f32>;

// Quintic falloff across one pixel at the rim. Both derivatives vanish at
// either end so a tap enters and leaves smoothly during a focus pull.
fn tap(t: f32) -> f32 {
  let x = saturate(t);
  return x * x * x * (x * (6.0 * x - 15.0) + 10.0);
}

// Count the centre and the rings of neighbours up to three pixels out.
// The continuous area would overexpose a subpixel disc.
fn area(r: f32) -> f32 {
  let circle = 3.14159265 * r * r;
  if (r >= 3.0) { return circle; }
  let t = r + 0.5;
  let lattice = 1.0 + 4.0 * (tap(t - 1.0) + tap(t - sqrt(2.0))
    + tap(t - 2.0) + 2.0 * tap(t - sqrt(5.0)) + tap(t - sqrt(8.0))
    + tap(t - 3.0) + 2.0 * tap(t - sqrt(10.0)));
  return mix(lattice, circle, smoothstep(2.0, 3.0, r));
}

@fragment
fn fs_focus(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(position.xy);
  let reach = textureLoad(reach_map, pixel / 16, 0).rg;
  let z = textureLoad(depth_map, pixel, 0).r;
  let own = min(64.0, disc(z));
  let near = z < frame.focus_distance && own > 0.5;
  // A far disc stops at the receiving pixel's own radius. Only nearer
  // discs can reach farther. Pad their half-float upper bound by one ULP.
  let radius = min(64.0, max(own, reach.x + 0.0625));
  if (reach.y > 0.0 || radius <= 0.5) { return textureLoad(image_map, pixel, 0); }
  let bound = i32(radius + 0.5);
  let last = vec2i(frame.size) - 1;
  var front = vec4f(0);
  var back = vec4f(0);
  var coverage = 0.0;
  var weight = 0.0;
  for (var y = -bound; y <= bound; y++) {
    let w = i32(sqrt(max(0.0, (radius + 0.5) * (radius + 0.5) - f32(y * y))));
    for (var x = -w; x <= w; x++) {
      let offset = vec2i(x, y);
      let at = clamp(pixel + offset, vec2i(0), last);
      let depth = textureLoad(depth_map, at, 0).r;
      let r = min(64.0, disc(depth));
      let dist = length(vec2f(offset));
      let color = textureLoad(image_map, at, 0);
      if (depth < frame.focus_distance && r > 0.5) {
        // A small emitter must cover only its fraction of the destination,
        // even if it's the only foreground sample in the whole disc.
        let a = tap(r + 0.5 - dist) / area(r);
        coverage += a;
        front += color * a;
      } else {
        let limit = select(min(own, r), own, near);
        // Estimate the background hidden by a near silhouette from its
        // closest visible neighbours, without smearing a sharp edge across it.
        let d2 = max(1.0, dot(vec2f(offset), vec2f(offset)));
        let a = tap(max(1.0, limit + 0.5) - dist) * select(1.0, 1.0 / (d2 * d2), near);
        weight += a;
        back += color * a;
      }
    }
  }
  let foreground = front / max(coverage, 1e-8);
  let background = select(foreground, back / max(weight, 1e-16), weight > 0.0);
  return mix(background, foreground, min(coverage, 1.0));
}
