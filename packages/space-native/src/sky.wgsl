// A sky from a picture: its reflected levels, a mirror's to chalk's; the picture as it's drawn,
// with its own mipmaps; how both are sampled; and its light from everywhere, as nine harmonics.
// Bound where each pipeline has room for them, from SKY_BINDING on in group SKY_GROUP, so the same
// functions serve the scene and the composite.

@group(SKY_GROUP) @binding(SKY_BINDING_0) var sky_reflected: texture_2d<f32>;
@group(SKY_GROUP) @binding(SKY_BINDING_1) var sky_picture: texture_2d<f32>;
@group(SKY_GROUP) @binding(SKY_BINDING_2) var sky_sampler: sampler;
@group(SKY_GROUP) @binding(SKY_BINDING_3) var<uniform> sky_light: array<vec4<f32>, 9>;

// Whether the sky is a picture.
fn pictured() -> bool {
  return frame.sky_kind > 1.5;
}

// A direction of the world as one of the picture, turned as the sky is.
fn turned(direction: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(dot(frame.picture_x, direction), dot(frame.picture_y, direction), dot(frame.picture_z, direction));
}

// Where a direction is in the picture: its middle toward -z, +x a quarter right of it, its top up.
fn picture_place(direction: vec3<f32>) -> vec2<f32> {
  let d = normalize(turned(direction));
  return vec2<f32>(0.5 + atan2(d.x, -d.z) / 6.28318531, acos(clamp(d.y, -1.0, 1.0)) / 3.14159265);
}

// The light a matte surface facing `normal` gets from the picture, at the sky's strength.
fn picture_light(normal: vec3<f32>) -> vec3<f32> {
  let n = normalize(turned(normal));
  let x = n.x;
  let y = n.y;
  let z = n.z;
  let light = sky_light[0].rgb
    + sky_light[1].rgb * y
    + sky_light[2].rgb * z
    + sky_light[3].rgb * x
    + sky_light[4].rgb * (x * y)
    + sky_light[5].rgb * (y * z)
    + sky_light[6].rgb * (3.0 * z * z - 1.0)
    + sky_light[7].rgb * (x * z)
    + sky_light[8].rgb * (x * x - y * y);
  return max(light, vec3<f32>(0.0)) * frame.picture_strength;
}

// What a surface as rough as `roughness` reflects from the picture in `direction`.
fn picture_reflected(direction: vec3<f32>, roughness: f32) -> vec3<f32> {
  let level = roughness * frame.picture_last;
  return textureSampleLevel(sky_reflected, sky_sampler, picture_place(direction), level).rgb * frame.picture_strength;
}

// The picture as it's drawn where nothing covers: sharp, from the level as wide as the frame's
// pixels, or as blurred as its blur, through the reflected levels.
fn picture_drawn(direction: vec3<f32>) -> vec3<f32> {
  let place = picture_place(direction);
  let sharp = textureSampleLevel(sky_picture, sky_sampler, place, frame.picture_level).rgb;
  let blur = frame.picture_blur * frame.picture_last;
  if (blur <= 0.0) {
    return sharp * frame.picture_strength;
  }
  let blurred = textureSampleLevel(sky_reflected, sky_sampler, place, blur).rgb;
  return mix(sharp, blurred, clamp(blur, 0.0, 1.0)) * frame.picture_strength;
}
