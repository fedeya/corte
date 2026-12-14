// The sheen of fibres over a surface, as velvet's or a peach's: the "Charlie" lobe of Conty and
// Kulla, with Neubelt and Pettineo's masking, as KHR_materials_sheen's implementation notes give
// them, and its reflectance seen from the eye fitted as three.js fits it.

// The sheen light from `l` that the eye at `v` sees off fibres `roughness` rough, per unit of the
// light reaching the surface: the sheen's BRDF, which its color scales.
fn sheen_lobe(n: vec3f, v: vec3f, l: vec3f, roughness: f32) -> f32 {
  let halfway = l + v;
  if (dot(halfway, halfway) < 1e-8) {
    return 0.0;
  }
  let h = normalize(halfway);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-4);
  let nh = dot(n, h);
  // Below 0.07 the lobe narrows past what a float holds, as three.js stops it there.
  let alpha = max(roughness, 0.07) * max(roughness, 0.07);
  let inverse = 1.0 / alpha;
  let sin2 = max(1.0 - nh * nh, 0.0078125);
  let distribution = (2.0 + inverse) * pow(sin2, inverse * 0.5) / (2.0 * 3.14159265);
  let visibility = 1.0 / (4.0 * (nl + nv - nl * nv));
  return clamp(distribution * visibility, 0.0, 1.0e4);
}

// How much of the light from all round fibres `roughness` rough reflect toward the eye at a
// cosine `nv` from their normal, from 0 to 1: what the sheen takes from what's under it, and what
// it sends from the light all round.
fn sheen_albedo(nv: f32, roughness: f32) -> f32 {
  let r = max(roughness, 0.07);
  let r2 = r * r;
  let a = select(-8.48 * r2 + 14.3 * r - 9.95, -339.2 * r2 + 161.4 * r - 25.9, r < 0.25);
  let b = select(1.97 * r2 - 3.27 * r + 0.72, 44.0 * r2 - 23.7 * r + 3.26, r < 0.25);
  let reflected = exp(a * clamp(nv, 0.0, 1.0) + b) + select(0.1 * (r - 0.25), 0.0, r < 0.25);
  return clamp(reflected / 3.14159265, 0.0, 1.0);
}
