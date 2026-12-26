struct CasterNode {
  a: vec4f,
  b: vec4f,
  c: vec4f,
}
@group(0) @binding(18) var<storage, read> caster_nodes: array<CasterNode>;

fn visible_segment(origin: vec3f, delta: vec3f) -> bool {
  let inv = 1.0 / select(delta, vec3f(1e-30), abs(delta) < vec3f(1e-30));
  var i = 0u;
  while (i < arrayLength(&caster_nodes)) {
    let a = caster_nodes[i].a;
    let b = caster_nodes[i].b.xyz;
    if (a.w > 0.0) {
      let t0 = (a.xyz-origin)*inv;
      let t1 = (b-origin)*inv;
      let lo = min(t0,t1);
      let hi = max(t0,t1);
      let hit = max(max(lo.x,lo.y),max(lo.z,0.0)) <= min(min(hi.x,hi.y),min(hi.z,1.0));
      i = select(u32(a.w),i+1u,hit);
      continue;
    }
    let e = b-a.xyz;
    let f = caster_nodes[i].c.xyz-a.xyz;
    let h = cross(delta,f);
    let det = dot(e,h);
    let s = origin-a.xyz;
    let q = cross(s,e);
    let u = dot(s,h)*sign(det);
    let v = dot(delta,q)*sign(det);
    let t = dot(f,q)*sign(det);
    if (u >= 0.0 && v >= 0.0 && u+v <= abs(det) && t > 0.000001*abs(det) && t < 0.999999*abs(det)) {
      return false;
    }
    i++;
  }
  return true;
}
