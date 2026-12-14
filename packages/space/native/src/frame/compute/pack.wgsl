// A cloud's points as its cards read them, two vec4 a point: position and diameter, then linear
// color and opacity. Each comes from a column, or, where `present` says there is none, white, 1 and 1.
struct Pack { count: u32, stride: u32, present: u32, unused: u32 }
@group(0) @binding(0) var<uniform> pack: Pack;
@group(0) @binding(1) var<storage, read> positions: array<f32>;
@group(0) @binding(2) var<storage, read> colors: array<f32>;
@group(0) @binding(3) var<storage, read> diameters: array<f32>;
@group(0) @binding(4) var<storage, read> opacities: array<f32>;
@group(0) @binding(5) var<storage, read_write> points: array<vec4f>;
// Points whose color is below 0, whose diameter is below 0, and whose opacity is outside 0 to 1.
@group(0) @binding(6) var<storage, read_write> status: array<atomic<u32>>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let index = id.x + id.y * pack.stride;
  if (index >= pack.count) { return; }
  let at = vec3f(positions[index * 3u], positions[index * 3u + 1u], positions[index * 3u + 2u]);
  var color = vec3f(1.0);
  if ((pack.present & 1u) != 0u) {
    color = vec3f(colors[index * 3u], colors[index * 3u + 1u], colors[index * 3u + 2u]);
  }
  var diameter = 1.0;
  if ((pack.present & 2u) != 0u) { diameter = diameters[index]; }
  var opacity = 1.0;
  if ((pack.present & 4u) != 0u) { opacity = opacities[index]; }
  if (any(color < vec3f(0.0))) { atomicAdd(&status[0], 1u); }
  if (diameter < 0.0) { atomicAdd(&status[1], 1u); }
  if (opacity < 0.0 || opacity > 1.0) { atomicAdd(&status[2], 1u); }
  points[index * 2u] = vec4f(at, diameter);
  points[index * 2u + 1u] = vec4f(color, opacity);
}
