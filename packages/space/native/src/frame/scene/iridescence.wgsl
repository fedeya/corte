// A thin film over a surface, as soap or oil: the color its reflections take where the light off
// the film's two sides adds up or cancels, by wavelength. Belcour and Barla's model, as the
// KHR_materials_iridescence implementation notes write it, integrated over the eye's response in
// closed form and given in linear Rec. 709, the light Space draws in.

// How much a surface reflects head on between indices `transmitted` and `incident`.
fn head_on(transmitted: vec3f, incident: f32) -> vec3f {
  let ratio = (transmitted - incident) / (transmitted + incident);
  return ratio * ratio;
}

// The index of refraction a reflectance `f0` head on stands for, against air.
fn index_of(f0: vec3f) -> vec3f {
  let root = sqrt(clamp(f0, vec3f(0.0), vec3f(0.9999)));
  return (1.0 + root) / (1.0 - root);
}

// The eye's response to two waves `difference` nanometres apart in path and `shift` apart in
// phase, as red, green and blue: the Fourier transform of the CIE matching functions, fitted.
fn film_sensitivity(difference: f32, shift: vec3f) -> vec3f {
  let phase = 2.0 * 3.14159265 * difference * 1.0e-9;
  let value = vec3f(5.4856e-13, 4.4201e-13, 5.2481e-13);
  let position = vec3f(1.6810e+06, 1.7953e+06, 2.2084e+06);
  let spread = vec3f(4.3278e+09, 9.3046e+09, 6.6121e+09);
  var xyz = value * sqrt(2.0 * 3.14159265 * spread) * cos(position * phase + shift) * exp(-phase * phase * spread);
  xyz.x += 9.7470e-14 * sqrt(2.0 * 3.14159265 * 4.5282e+09) * cos(2.2399e+06 * phase + shift.x) * exp(-4.5282e+09 * phase * phase);
  xyz /= 1.0685e-7;
  let to_rec709 = mat3x3f(
    vec3f(3.2404542, -0.9692660, 0.0556434),
    vec3f(-1.5371385, 1.8760108, -0.2040259),
    vec3f(-0.4985314, 0.0415560, 1.0572252),
  );
  return to_rec709 * xyz;
}

// What a surface whose own reflectance head on is `base_f0` reflects through a film `thickness`
// nanometres thick of index `film_ior`, in air, seen at an angle whose cosine is `cosine`: the
// Fresnel term the film puts in place of the surface's own. A film of no thickness leaves the
// surface's index alone, so it fades to nothing as it thins.
fn iridescent_fresnel(film_ior: f32, base_f0: vec3f, thickness: f32, cosine: f32) -> vec3f {
  let ior = mix(1.0, film_ior, smoothstep(0.0, 0.03, thickness));
  let cos1 = clamp(cosine, 0.0, 1.0);
  let sin2 = (1.0 / (ior * ior)) * (1.0 - cos1 * cos1);
  let cos2_squared = 1.0 - sin2;
  if (cos2_squared < 0.0) {
    return vec3f(1.0);
  }
  let cos2 = sqrt(cos2_squared);
  // Off the film's top, from the air.
  let r0 = head_on(vec3f(ior), 1.0).x;
  let r12 = r0 + (1.0 - r0) * glancing(cos1);
  let t121 = 1.0 - r12;
  let phi12 = select(0.0, 3.14159265, ior < 1.0);
  let phi21 = 3.14159265 - phi12;
  // Off the surface under it, from inside the film.
  let base_ior = index_of(base_f0 + 0.0001);
  let r1 = head_on(base_ior, ior);
  let r23 = r1 + (1.0 - r1) * glancing(cos2);
  let phi23 = select(vec3f(0.0), vec3f(3.14159265), base_ior < vec3f(ior));
  let difference = 2.0 * ior * thickness * cos2;
  let phi = vec3f(phi21) + phi23;
  let r123 = clamp(r12 * r23, vec3f(1e-5), vec3f(0.9999));
  let root = sqrt(r123);
  let rs = t121 * t121 * r23 / (vec3f(1.0) - r123);
  var reflected = r12 + rs;
  var term = rs - t121;
  for (var m = 1; m <= 2; m++) {
    term *= root;
    reflected += term * 2.0 * film_sensitivity(f32(m) * difference, f32(m) * phi);
  }
  return max(reflected, vec3f(0.0));
}
