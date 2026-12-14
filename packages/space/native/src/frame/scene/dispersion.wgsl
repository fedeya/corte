// Light split into colors as it bends through a clear thing, as through a prism: each of red,
// green and blue refracted by an index of its own round the thing's, as KHR_materials_dispersion's
// notes spread them, and the view behind it read once a color.

// How far apart in index red and blue bend from green through a material of index `ior` that
// disperses `dispersion`, 20 over its Abbe number: half the spread from blue to red.
fn dispersion_spread(ior: f32, dispersion: f32) -> f32 {
  return (ior - 1.0) * 0.025 * dispersion;
}

// The way the view through a surface of `normal` bends, seen from `toward_eye`, into a thing of
// index `ior`, as long as its `optics` block says light travels in it: Snell's law, the ray's
// length measured in the mesh's own units so a scaled thing bends as far as its size says.
fn refracted(toward_eye: vec3f, normal: vec3f, ior: f32, optics: mat4x4f) -> vec3f {
  let ray = refract(-toward_eye, faceForward(normal, -toward_eye, normal), 1.0 / ior);
  let local = mat3x3f(optics[0].xyz, optics[1].xyz, optics[2].xyz) * ray;
  return ray * (optics[3].z / max(length(local), 1e-20));
}
