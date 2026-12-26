// A point for each vertex, one texel per world position. Use the same vertex
// path for this view as vs_scene, even for vertices outside the picture.
@group(0) @binding(19) var<uniform> boundary_size: vec4u;

struct BoundaryPoint {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) world: vec4f,
}

@vertex
fn vs_boundary(vertex: Vertex, instance: Instance, @builtin(vertex_index) index: u32) -> BoundaryPoint {
  let pixel = vec2u(index % boundary_size.x, index / boundary_size.x);
  let uv = (vec2f(pixel) + 0.5) / vec2f(boundary_size.xy);
  let clip = vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.5, 1.0);
  return BoundaryPoint(clip, vec4f(placed_vertex(vertex, instance).position, f32(index)));
}

@fragment
fn fs_boundary(point: BoundaryPoint) -> @location(0) vec4f {
  return point.world;
}
