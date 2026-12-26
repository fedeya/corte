@group(0) @binding(18) var casters: acceleration_structure;

fn visible_segment(origin: vec3f, delta: vec3f) -> bool {
  var query: ray_query;
  rayQueryInitialize(&query, casters, RayDesc(RAY_FLAG_TERMINATE_ON_FIRST_HIT, 255u, 0.000001, 0.999999, origin, delta));
  rayQueryProceed(&query);
  return rayQueryGetCommittedIntersection(&query).kind == RAY_QUERY_INTERSECTION_NONE;
}
