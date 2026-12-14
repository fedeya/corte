// Highlights drawn out along one direction of a surface, as brushed metal's: GGX's lobe widened
// along `t`, as KHR_materials_anisotropy defines it after Burley, the surface's own roughness
// across it. At no anisotropy every function here is the round lobe `specular` draws.

// The roughness of a lobe `alpha` wide along `t` and `alpha_b` along `b`, seen from `w`, as one
// round lobe's that masks `w` alike: `roughness` itself when the two are one.
fn roughness_toward(w: vec3f, n: vec3f, t: vec3f, b: vec3f, alpha_t: f32, alpha_b: f32, roughness: f32) -> f32 {
  let across = max(1.0 - dot(n, w) * dot(n, w), 1e-8);
  let along = vec2f(alpha_t * dot(t, w), alpha_b * dot(b, w));
  return roughness * sqrt(sqrt(dot(along, along) / across) / alpha_b);
}

// Specular light off a surface whose highlights stretch along `t` by `anisotropy`, from 0 to 1,
// times `nl` as `specular` gives it, without its Fresnel term: the share of `l`'s light the eye
// at `v` sees, before the surface colors it; and in y the cosine between the halfway direction
// and the eye, which Fresnel reads.
fn anisotropic_lobe(n: vec3f, v: vec3f, l: vec3f, t: vec3f, b: vec3f, roughness: f32, anisotropy: f32) -> vec2f {
  let halfway = l + v;
  if (dot(halfway, halfway) < 1e-8) {
    return vec2f(0.0);
  }
  let h = normalize(halfway);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-4);
  let nh = max(dot(n, h), 0.0);
  let alpha_b = max(roughness * roughness, 0.002);
  let alpha_t = mix(alpha_b, 1.0, anisotropy * anisotropy);
  let a2 = alpha_t * alpha_b;
  let f = vec3f(alpha_b * dot(t, h), alpha_t * dot(b, h), a2 * nh);
  let w2 = a2 / max(dot(f, f), 1e-20);
  let distribution = a2 * w2 * w2 / 3.14159265;
  // Masked as `specular` masks, by the roughness the lobe has toward the eye and toward the light.
  let rough_v = roughness_toward(v, n, t, b, alpha_t, alpha_b, roughness);
  let rough_l = roughness_toward(l, n, t, b, alpha_t, alpha_b, roughness);
  let kv = (rough_v + 1.0) * (rough_v + 1.0) / 8.0;
  let kl = (rough_l + 1.0) * (rough_l + 1.0) / 8.0;
  let geometry = (nv / (nv * (1.0 - kv) + kv)) * (nl / (nl * (1.0 - kl) + kl));
  return vec2f(distribution * geometry / (4.0 * nv), dot(h, v));
}

// Where a surface with stretched highlights reflects what's round it from: its normal bent
// toward the stretch, as the glTF extension's notes and three.js bend it, so one look up the
// environment draws the reflection out the way the highlights go. Its normal at no anisotropy.
fn anisotropic_normal(n: vec3f, v: vec3f, b: vec3f, roughness: f32, anisotropy: f32) -> vec3f {
  let across = cross(b, v);
  let toward = cross(across, b);
  if (dot(toward, toward) < 1e-12) {
    return n;
  }
  let straight = 1.0 - anisotropy * (1.0 - roughness);
  return normalize(mix(normalize(toward), n, straight * straight * straight * straight));
}
