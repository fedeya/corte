// The picture, premultiplied linear light, to straight sRGB for the canvas: brightened by the
// world's exposure, through its curve if it asks for one, then encoded as sRGB, as every color
// that came in was decoded.

@group(0) @binding(1) var picture_map: texture_2d<f32>;

// The curves as three.js has them (MIT): AgX after Filament's and Blender's, with Rec. 2020
// primaries, and the Khronos PBR Neutral tone mapper.

fn agx_contrast(x: vec3<f32>) -> vec3<f32> {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

fn agx(linear: vec3<f32>) -> vec3<f32> {
  let srgb_to_rec2020 = mat3x3<f32>(
    vec3<f32>(0.6274, 0.0691, 0.0164),
    vec3<f32>(0.3293, 0.9195, 0.0880),
    vec3<f32>(0.0433, 0.0113, 0.8956),
  );
  let rec2020_to_srgb = mat3x3<f32>(
    vec3<f32>(1.6605, -0.1246, -0.0182),
    vec3<f32>(-0.5876, 1.1329, -0.1006),
    vec3<f32>(-0.0728, -0.0083, 1.1187),
  );
  let inset = mat3x3<f32>(
    vec3<f32>(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3<f32>(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3<f32>(0.0482516061458583, 0.101439036467562, 0.811302368396859),
  );
  let outset = mat3x3<f32>(
    vec3<f32>(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3<f32>(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3<f32>(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405),
  );
  // log2 of 2^-10 and 2^6.5 times middle gray, 0.18.
  let min_ev = -12.47393;
  let max_ev = 4.026069;
  var color = inset * (srgb_to_rec2020 * linear);
  color = clamp((log2(max(color, vec3<f32>(1e-10))) - min_ev) / (max_ev - min_ev), vec3<f32>(0.0), vec3<f32>(1.0));
  color = outset * agx_contrast(color);
  color = rec2020_to_srgb * pow(max(color, vec3<f32>(0.0)), vec3<f32>(2.2));
  return clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
}

fn neutral(linear: vec3<f32>) -> vec3<f32> {
  let start = 0.8 - 0.04;
  let desaturation = 0.15;
  let x = min(linear.r, min(linear.g, linear.b));
  let offset = select(0.04, x - 6.25 * x * x, x < 0.08);
  var color = linear - offset;
  let peak = max(color.r, max(color.g, color.b));
  if (peak < start) {
    return color;
  }
  let d = 1.0 - start;
  let new_peak = 1.0 - d * d / (peak + d - start);
  color *= new_peak / peak;
  let g = 1.0 - 1.0 / (desaturation * (peak - new_peak) + 1.0);
  return mix(color, vec3<f32>(new_peak), g);
}

fn encoded(linear: vec3<f32>) -> vec3<f32> {
  let c = clamp(linear, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(1.055 * pow(c, vec3<f32>(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3<f32>(0.0031308));
}

fn straight(position: vec4<f32>) -> vec4<f32> {
  let color = textureLoad(picture_map, vec2<i32>(position.xy), 0);
  if (color.a <= 0.0) {
    return vec4<f32>(0.0);
  }
  // Held to the brightest light the picture's half floats hold, so an endless one, from a vast
  // emission or exposure, rolls off as the brightest does instead of turning the curves to NaN.
  var light = clamp(color.rgb / color.a * exp2(frame.exposure), vec3<f32>(0.0), vec3<f32>(65504.0));
  if (frame.tone > 1.5) {
    light = neutral(light);
  } else if (frame.tone > 0.5) {
    light = agx(light);
  }
  return vec4<f32>(encoded(light), min(color.a, 1.0));
}

@fragment
fn fs_straight(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  return straight(position);
}

@fragment
fn fs_premul(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  // Match the CPU import: quantize straight sRGB to bytes first, then premultiply before Skia
  // interpolates between texels. A straight-alpha image would interpolate hidden colors.
  let bytes = round(straight(position) * 255.0);
  return vec4<f32>(bytes.rgb * bytes.a / (255.0 * 255.0), bytes.a / 255.0);
}

// Keep coverage premultiplied for filtering and compositing. When exposures
// varied, resolve already applied their gains and output_stops is zero.
@fragment
fn fs_linear(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let c = textureLoad(picture_map, vec2<i32>(position.xy), 0);
  if (c.a <= 0.0) {
    return vec4<f32>(0.0);
  }
  return vec4<f32>(clamp(c.rgb * exp2(frame.exposure), vec3<f32>(0.0), vec3<f32>(65504.0)), min(c.a, 1.0));
}
