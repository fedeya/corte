// Each sample darkened where things crowd it and fogged with distance, over the sky or the
// background: premultiplied, its alpha whether anything covers it.

fn composited(position: vec2<f32>, color: vec3<f32>, drawn: f32, z: f32, open: f32) -> vec4<f32> {
  if (drawn < 0.5) {
    if (frame.sky_shown > 0.5) {
      return vec4<f32>(sky_color(ray_of(position)), 1.0);
    }
    if (frame.background_on > 0.5) {
      return vec4<f32>(frame.background, 1.0);
    }
    return vec4<f32>(0.0);
  }
  var shown = color;
  if (frame.occlusion_on > 0.5 && (u32(drawn) & 1u) != 0u) {
    shown *= open;
  }
  if (frame.fog_on > 0.5) {
    let world = world_of(view_at(position, z));
    shown = mix(shown, frame.fog, mist(z, world.y));
  }
  return vec4<f32>(shown, 1.0);
}
