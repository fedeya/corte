// A vertex and the thing it belongs to, and where it lands in the world: bent by its joints
// when the thing has a skin, then placed. Each module that uses it declares `palette`.

struct Vertex {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) color: vec3<f32>,
  @location(4) joints: vec4<f32>,
  @location(5) weights: vec4<f32>,
}

// A thing: three rows of its matrix, three of the one that turns its normals (n0.w how much
// clear coat it has, n1.w the coat's roughness), its color and opacity, its material, and its skin.
struct Instance {
  @location(6) m0: vec4<f32>,
  @location(7) m1: vec4<f32>,
  @location(8) m2: vec4<f32>,
  @location(9) n0: vec4<f32>,
  @location(10) n1: vec4<f32>,
  @location(11) n2: vec4<f32>,
  @location(12) tint: vec4<f32>,
  // Roughness, metalness, emission, toon bands.
  @location(13) material: vec4<f32>,
  // x where its skin's joints start in the palette, y 1 when skinned, z 1 when shiny at all.
  @location(14) extra: vec4<f32>,
}

struct Placed {
  position: vec3<f32>,
  normal: vec3<f32>,
}

// A vertex in the world: bent by its joints when the thing has a skin, then placed.
fn place(vertex: Vertex, instance: Instance) -> Placed {
  var p = vec4<f32>(vertex.position, 1.0);
  var n = vertex.normal;
  // A vertex its skin doesn't weigh, such as a part of the model no bone moves, stays put.
  let weighed = vertex.weights.x + vertex.weights.y + vertex.weights.z + vertex.weights.w;
  if (instance.extra.y > 0.5 && weighed > 1e-4) {
    let base = u32(instance.extra.x);
    var skinned = vec4<f32>(0.0);
    var turned = vec3<f32>(0.0);
    for (var k = 0u; k < 4u; k++) {
      let weight = vertex.weights[k];
      if (weight > 0.0) {
        let joint = palette[base + u32(vertex.joints[k])];
        skinned += weight * (joint * p);
        turned += weight * (mat3x3<f32>(joint[0].xyz, joint[1].xyz, joint[2].xyz) * n);
      }
    }
    p = vec4<f32>(skinned.xyz / weighed, 1.0);
    n = turned;
  }
  var out: Placed;
  out.position = vec3<f32>(dot(instance.m0, p), dot(instance.m1, p), dot(instance.m2, p));
  out.normal = vec3<f32>(dot(instance.n0.xyz, n), dot(instance.n1.xyz, n), dot(instance.n2.xyz, n));
  return out;
}
