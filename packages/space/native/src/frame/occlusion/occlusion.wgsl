// Ambient occlusion: the share of the light from all round that reaches each surface, as Blender's
// ambient occlusion counts it: rays out of the surface, more of them the more they face out of it,
// each blocked if it goes into a thing before it's `radius` long. A thing is what lies between its
// nearest surface and where it ends behind it, as the layers drawn over a frame wider than the
// picture see it: an underside or the far side of a lid hides the light though the camera doesn't
// see it, a gap behind a thing lets it through, and what's just outside the picture still counts.

// The nearest surface's depth, infinitely far where there's none, and where its thing ends behind it.
@group(0) @binding(1) var depth_map: texture_2d<f32>;
@group(0) @binding(2) var normal_map: texture_2d<f32>;

const DIRECTIONS: i32 = 16;
const STEPS: i32 = 6;

const OPEN: i32 = 0;
const SOLID: i32 = 1;
const BEHIND: i32 = 2;
const UNKNOWN: i32 = -1;

// Where a point of view space is: in a thing, in the open in front of what the camera sees there,
// behind where the thing the camera sees there ends, or outside the layers, where nothing is known.
// `slack` is how far behind a surface a point must be to be behind it; `thin` how deep a thing is
// taken to be at least. `crossed` is set when the surface there lies between `before` and the point:
// a ray that went from behind a thing to in front of it went through it.
fn inside(point: vec3<f32>, before: f32, slack: f32, thin: f32, crossed: ptr<function, bool>) -> i32 {
  if (frame.projection.z > 0.5 && point.z <= 1e-3) {
    return UNKNOWN;
  }
  let at = vec2<i32>(floor(pixel_of(point)));
  if (at.x < 0 || at.y < 0 || at.x >= i32(frame.size.x) || at.y >= i32(frame.size.y)) {
    return UNKNOWN;
  }
  let depths = textureLoad(depth_map, at, 0).rg;
  let near = depths.r;
  *crossed = before > near + slack && point.z < near - slack;
  if (point.z <= near + slack) {
    return OPEN;
  }
  let far = depths.g;
  // Nothing ends behind it, as a thing drawn on both sides doesn't: solid all the way back.
  if (far <= near) {
    return SOLID;
  }
  return select(BEHIND, SOLID, point.z <= max(far, near + thin) + slack);
}

@fragment
fn fs_occlusion(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  // A pixel in each two by two of the picture's, the top left one, in the wider frame.
  let here = floor(position.xy) * 2.0 + vec2<f32>(0.5) + frame.occlusion_margin;
  let pixel = vec2<i32>(here);
  let facing = textureLoad(normal_map, pixel, 0);
  if (facing.w < 0.5) {
    return vec4<f32>(1.0);
  }
  let z = textureLoad(depth_map, pixel, 0).r;
  let point = view_at(here, z);
  let normal = normalize(facing.xyz);
  let radius = frame.occlusion_radius;
  // Two ways along the surface, to turn the rays round its normal.
  let helper = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(normal.x) > 0.9);
  let along = normalize(cross(helper, normal));
  let across = cross(normal, along);
  let seed = noise(position.xy);
  // How precisely depths are known here: a surface's depth changes across a pixel, the more the
  // farther it is and the more it's turned away, so the rays start two pixels' width off it.
  let pixel_width = select(1.0, z, frame.projection.z > 0.5) * 2.0 / (frame.projection.y * frame.size.y);
  let slack = max(radius * 0.02, 2.0 * pixel_width);
  // The least depth a thing is taken to have.
  let thin = 2.0 * radius / f32(STEPS);
  let start = point + normal * slack;
  var open = 0.0;
  // The rays this exposure casts of those the shutter's exposures cast together.
  let rays = exposure_share(DIRECTIONS, 4);
  for (var own = 0; own < rays.x; own++) {
    let ray = exposure_index(own);
    // A point of a disc, as many in each ring as its area holds, lifted onto the half ball: the
    // rays are as dense as the light they'd bring, the most straight out of the surface.
    let k = (f32(ray) + 0.5) / f32(rays.y);
    let turn = f32(ray) * 2.39996323 + seed * 6.2831853;
    let outward = sqrt(k);
    let direction = along * (outward * cos(turn)) + across * (outward * sin(turn)) + normal * sqrt(1.0 - k);
    let offset = fract(seed * 7.31 + f32(ray) * 0.618034);
    var blocked = false;
    var was = OPEN;
    var before = start.z;
    for (var step = 0; step < STEPS; step++) {
      let reach = radius * (f32(step) + offset) / f32(STEPS);
      let probe = start + direction * reach;
      var crossed = false;
      let found = inside(probe, before, slack, thin, &crossed);
      if (found == UNKNOWN) {
        break;
      }
      // Into a thing, or from behind one to in front of it: through a sheet too thin to land in.
      if (found == SOLID || (was == BEHIND && crossed)) {
        blocked = true;
        break;
      }
      was = found;
      before = probe.z;
    }
    open += select(1.0, 0.0, blocked);
  }
  return vec4<f32>(open / f32(rays.x));
}
