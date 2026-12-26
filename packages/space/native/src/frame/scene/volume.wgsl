// A volume: what fills a clear thing, as water, wine or blood fill what holds them. The light
// through it is dimmed the more of it the light crosses, by what it absorbs and by what it scatters
// aside, and of the light it meets, the sun's, the lamps' and the sky's, it scatters some toward
// the eye.
//
// A thing's volume, from the row after its optics block (engine/layers.ts `volumeRow`): how much
// each color is dimmed for each unit of length the light crosses, absorbed and scattered together,
// how much of that is scattered, and how much more ahead than aside. A color may be scattered and
// not absorbed, or neither.
struct Volume {
  extinction: vec3f,
  scattering: vec3f,
  forward: f32,
}

fn volume_of(in: Lit) -> Volume {
  var volume: Volume;
  let row = u32(-in.extra.z - 2.0);
  let block = palette[row + 1u];
  volume.extinction = block[0].xyz;
  volume.forward = block[0].w;
  volume.scattering = block[1].xyz;
  return volume;
}

// What crosses the volume a pixel sees through: the share of each color of what's behind it that
// gets through, and the light it scatters toward the eye on the way.
struct Medium {
  through: vec3f,
  light: vec3f,
  // Where the view through it lands in the picture.
  landing: Landing,
}

// Steps along the eye's ray in it, closer together near the surface, where most light is.
const MEDIUM_STEPS = 24;

// Henyey and Greenstein's phase, as the fog's (scatter/light.wgsl), for a forwardness `g`: how much
// of the light going one way is sent another, times 4π.
fn phase_toward(g: f32, coming: vec3f, going: vec3f) -> f32 {
  let d = max(1.0 + g * g - 2.0 * g * dot(coming, going), 1e-4);
  return (1.0 - g * g) / (d * sqrt(d));
}

// How much of each color is left after `span`, at `extinction` a unit.
fn left_after(extinction: vec3f, span: f32) -> vec3f {
  return exp(-extinction * span);
}

// How much a span `span` long gathers, each part dimmed by what's between it and the span's start:
// the integral of exp(-extinction s) over the span, its length where nothing is taken.
fn gathered(extinction: vec3f, span: f32) -> vec3f {
  let taken = extinction * span;
  return select((1.0 - exp(-taken)) / max(extinction, vec3f(1e-12)), vec3f(span), taken < vec3f(1e-4));
}

// Light that reaches a point `under` deep below the surface from a light `l` away, coming
// `incident` strong: what the surface lets in, spread as it bends, dimmed down to the point, and
// sent toward the eye, `back` inside, by each order of scattering: the first as the volume says,
// the rest, light scattered more than once, as Wrenninge's octaves approximate it, each half as
// strong, half as dimmed and half as forward as the one before.
fn sent(volume: Volume, n: vec3f, l: vec3f, incident: vec3f, under: f32, back: vec3f, dielectric: f32, ior: f32) -> vec3f {
  let cos_l = dot(n, l);
  if (cos_l <= 0.0) {
    return vec3f(0.0);
  }
  let bent = refract(-l, n, 1.0 / ior);
  let cos_bent = max(dot(bent, -n), 0.05);
  let enters = (1.0 - (dielectric + (1.0 - dielectric) * glancing(cos_l))) * cos_l / cos_bent;
  let way = under / cos_bent;
  var light = vec3f(0.0);
  var strength = 1.0;
  var dimming = 1.0;
  var forward = volume.forward;
  for (var order = 0; order < 3; order++) {
    light += strength * phase_toward(forward, bent, back) * left_after(volume.extinction * dimming, way);
    strength *= 0.5;
    dimming *= 0.5;
    forward *= 0.5;
  }
  return incident * enters * light;
}

// The light from all round a point `under` deep: the sky's, from above the surface, which reaches
// it across a path a little longer than straight down, by the same orders of scattering.
fn sent_all_round(volume: Volume, fill: vec3f, under: f32) -> vec3f {
  var light = vec3f(0.0);
  var strength = 1.0;
  var dimming = 1.0;
  for (var order = 0; order < 3; order++) {
    light += strength * left_after(volume.extinction * dimming, under * 1.25);
    strength *= 0.5;
    dimming *= 0.5;
  }
  return fill * light;
}

// The part of a ray, from `x` to `y` along it, inside what the camera draws: between its near and
// far planes and the picture's four edges. Empty where `y` is less than `x`. Clip space is linear
// along a ray in both projections, so each plane cuts it once, at a distance found directly.
fn camera_span(origin: vec3f, ray: vec3f) -> vec2f {
  let start = frame.view_proj * vec4f(origin, 1.0);
  let step = frame.view_proj * vec4f(ray, 0.0);
  // Depth is reversed: w at the near plane, 0 at the far one.
  let inside = array<vec2f, 6>(
    vec2f(start.w + start.x, step.w + step.x),
    vec2f(start.w - start.x, step.w - step.x),
    vec2f(start.w + start.y, step.w + step.y),
    vec2f(start.w - start.y, step.w - step.y),
    vec2f(start.w - start.z, step.w - step.z),
    vec2f(start.z, step.z),
  );
  var span = vec2f(0.0, NO_HIT);
  for (var i = 0; i < 6; i++) {
    let plane = inside[i];
    if (plane.y > 0.0) {
      span.x = max(span.x, -plane.x / plane.y);
    } else if (plane.y < 0.0) {
      span.y = min(span.y, -plane.x / plane.y);
    } else if (plane.x < 0.0) {
      return vec2f(0.0, -1.0);
    }
  }
  return span;
}

// The solid depth drawn at a pixel, the nearest pixel's past the picture's edge.
fn solid_at(pixel: vec2i) -> f32 {
  return textureLoad(scene_depth, clamp(pixel, vec2i(0), vec2i(frame.size) - 1), 0).r;
}

// How much the surface's depth at a pixel, `at`, changes in a pixel along one axis, from its
// neighbors' on both sides, or on one at the picture's edge: 0 where it's at an edge of what's
// drawn, or a strip a pixel wide.
fn steady(pixel: vec2i, axis: vec2i, at: f32) -> f32 {
  let index = dot(pixel, axis);
  let last = dot(vec2i(frame.size), axis) - 1;
  var a = at - solid_at(pixel - axis);
  var b = solid_at(pixel + axis) - at;
  if (index <= 0) { a = b; }
  if (index >= last) { b = a; }
  return select(0.0, select(b, a, abs(a) < abs(b)), (a > 0.0 && b > 0.0) || (a < 0.0 && b < 0.0));
}

// A solid surface as the picture has it round one of its pixels: a plane through that pixel.
struct Patch {
  pixel: vec2i,
  depth: f32,
  slope: vec2f,
  // How far off the plane still counts as the same surface: a pixel's width there, and half of
  // what the depth changes in one.
  slack: f32,
}

fn patch_at(pixel: vec2i) -> Patch {
  var out: Patch;
  out.pixel = pixel;
  out.depth = solid_at(pixel);
  out.slope = vec2f(steady(pixel, vec2i(1, 0), out.depth), steady(pixel, vec2i(0, 1), out.depth));
  let away = select(1.0, out.depth, frame.projection.z > 0.5);
  out.slack = 2.0 * abs(away) / (frame.size.y * abs(frame.projection.y)) + 0.5 * (abs(out.slope.x) + abs(out.slope.y));
  return out;
}

fn on_patch(solid: Patch, pixel: vec2i) -> bool {
  let expected = solid.depth + dot(solid.slope, vec2f(pixel - solid.pixel));
  return abs(solid_at(pixel) - expected) <= solid.slack;
}

// Where the view meets what's solid in the picture: how far along it, or -1, and the pixel it's
// seen at. `lost` where the picture can't say. The pixel is then one of the surface to expect
// farther on, `short` how far the view got without meeting it: the last still ahead where it left
// the picture, and the one seen straight through where it ended up behind something else.
struct Contact {
  along: f32,
  pixel: vec2f,
  lost: bool,
  short: f32,
}

// The way of a ray across the picture, followed a column of pixels at a time, or a row if it's
// steeper: in each it's at the pixel halfway along its part there. Columns count from the one it
// starts in, 0, to `last`. Its pixels are told along the way first, then aside, as `aligned` turns
// the picture's.
struct Course {
  origin: vec2f,
  travel: vec2f,
  size: vec2i,
  steeper: bool,
  // How much of the way takes it out of its first column, and what share of it a column is.
  edge: f32,
  inverse: f32,
  last: i32,
  // Where it starts along the ray, how far it goes, and how far in front of the camera it starts
  // and ends, in perspective.
  start_at: f32,
  reach: f32,
  first: f32,
  end: f32,
}

fn aligned(steeper: bool, pixel: vec2i) -> vec2i {
  return select(pixel, pixel.yx, steeper);
}

fn course_of(origin: vec3f, way: vec3f, start_at: f32, limit: f32) -> Course {
  var out: Course;
  let starts = picture_at(origin + way * start_at);
  let travel = picture_at(origin + way * limit) - starts;
  out.steeper = abs(travel.y) > abs(travel.x);
  out.origin = select(starts, starts.yx, out.steeper);
  out.travel = select(travel, travel.yx, out.steeper);
  out.size = aligned(out.steeper, vec2i(frame.size));
  let offset = fract(out.origin.x);
  out.edge = select(offset, 1.0 - offset, out.travel.x > 0.0);
  out.inverse = 1.0 / max(abs(out.travel.x), 1e-6);
  out.last = max(i32(ceil(abs(out.travel.x) - out.edge)), 0);
  out.start_at = start_at;
  out.reach = limit - start_at;
  out.first = (frame.view_proj * vec4f(origin + way * start_at, 1.0)).w;
  out.end = (frame.view_proj * vec4f(origin + way * limit, 1.0)).w;
  return out;
}

// What share of the course is behind where it comes into `column`, after the first.
fn share_at(course: Course, column: i32) -> f32 {
  return select(min((course.edge + f32(column - 1)) * course.inverse, 1.0), 1.0, column > course.last);
}

// How far along the ray that is: even steps across the picture aren't even along it in perspective.
fn along_at(course: Course, share: f32) -> f32 {
  return course.start_at + course.reach * share * course.first / mix(course.end, course.first, share);
}

// The pixel halfway along the part of the course from one share of it to another. It ends right on
// the picture's edge where it leaves the view.
fn pixel_between(course: Course, share: f32, to: f32) -> vec2i {
  return clamp(vec2i(floor(course.origin + course.travel * 0.5 * (share + to))), vec2i(0), course.size - 1);
}

// The last column whose pixel is sure to be in the same texel of `level` as `pixel`, `column`'s. The
// last texels of a level go on to the picture's edge, as pyramid.wgsl fills them. Short by a
// hundredth of a pixel, more than rounding moves a pixel in the largest picture.
fn leaves_texel(course: Course, column: i32, pixel: vec2i, texel: vec2i, level: u32) -> i32 {
  let final_texel = texel + 1 >= max(course.size >> vec2u(level), vec2i(1));
  let low = texel << vec2u(level);
  let high = select(low + (1 << level), course.size, final_texel);
  let columns = select(pixel.x - low.x, high.x - 1 - pixel.x, course.travel.x > 0.0);
  let rate = course.travel.y * course.inverse;
  var until = 1e6;
  if (rate > 0.0 && !final_texel.y) {
    until = (f32(high.y) - 0.01 - course.origin.y) / rate;
  } else if (rate < 0.0 && texel.y > 0) {
    until = (f32(low.y) + 0.01 - course.origin.y) / rate;
  }
  let sideways = i32(floor(clamp(until + 0.5 - course.edge, 0.0, 1e6)));
  return clamp(min(column + columns, sideways), column, course.last);
}

// The first of what's solid that the view, bent into a volume at `in.world` along `way`, meets from
// `start_at` to `limit`, which the camera sees all of. Where it goes in behind something nearer, it
// passes behind it and goes on. `leaves_view` where the picture ends at `limit`.
//
// It meets a surface only in a column whose pixel's depth it reaches, so it passes over all of a
// texel of the depths' levels at once when the nearest thing in it is beyond wherever the view
// gets to there. Otherwise it looks at the texels inside it, down to each pixel. Close to a bed
// the wider ones mostly don't let it over: each time one doesn't, it passes twice as many before
// trying again.
const LONGEST_WAIT = 16;

fn solid_along(in: Lit, way: vec3f, start_at: f32, limit: f32, leaves_view: bool) -> Contact {
  if (!drawn_with(SOLIDS)) { return Contact(-1.0, in.clip.xy, false, 0.0); }
  if (limit <= start_at) { return Contact(-1.0, in.clip.xy, true, 0.0); }
  let course = course_of(in.world, way, start_at, limit);
  let depth = (frame.view * vec4f(in.world, 1.0)).z;
  let deeper = (frame.view * vec4f(way, 0.0)).z;
  let top = textureNumLevels(scene_depth) - 1u;
  var column = 0;
  var share = 0.0;
  var near = start_at;
  var to = share_at(course, 1);
  var pixel = pixel_between(course, share, to);
  var level = 0u;
  // How many texels to pass before trying a wider one, and how many after the next that fails.
  var wait = 0;
  var longer = 1;
  var climbed = false;
  loop {
    let texel = select(pixel, min(pixel >> vec2u(level), max(course.size >> vec2u(level), vec2i(1)) - 1), level > 0u);
    let solid = textureLoad(scene_depth, aligned(course.steeper, texel), level).r;
    var until = column;
    var leaving = to;
    if (level > 0u) {
      until = leaves_texel(course, column, pixel, texel, level);
      leaving = share_at(course, until + 1);
    }
    let far = along_at(course, leaving);
    if (solid <= depth + deeper * select(near, far, deeper > 0.0)) {
      if (level > 0u) {
        level--;
        longer = select(1, min(longer * 2, LONGEST_WAIT), climbed);
        wait = longer;
        climbed = false;
        continue;
      }
      if (solid >= in.depth) {
        // The surface as a plane through that pixel, and how far behind it the ray comes in and goes out.
        let surface = patch_at(aligned(course.steeper, pixel));
        let middle = vec2f(pixel) + 0.5;
        let slope = select(surface.slope, surface.slope.yx, course.steeper);
        let enters = depth + deeper * near - surface.depth - dot(slope, course.origin + course.travel * share - middle);
        let leaves = depth + deeper * far - surface.depth - dot(slope, course.origin + course.travel * to - middle);
        if (enters <= surface.slack && leaves >= 0.0) {
          var along = near;
          if (enters < 0.0) {
            along = mix(near, far, enters / (enters - leaves));
          } else if (any(slope != vec2f(0.0)) && leaves > enters) {
            // It crossed the plane just before it came into this pixel.
            along = max(start_at, near - (far - near) * min(enters / (leaves - enters), 1.0));
          }
          let at = picture_at(in.world + way * along);
          return Contact(along, select(vec2f(surface.pixel) + 0.5, at, on_patch(surface, vec2i(floor(at)))), false, 0.0);
        }
      }
    }
    if (until >= course.last) { break; }
    column = until + 1;
    share = leaving;
    near = far;
    to = share_at(course, column + 1);
    let next = pixel_between(course, share, to);
    if (climbed) { longer = 1; }
    climbed = wait <= 0 && level < top && any((next >> vec2u(level + 1u)) != (pixel >> vec2u(level + 1u)));
    if (climbed) { level++; }
    wait--;
    pixel = next;
  }
  // What's drawn where it ends says whether it's behind something there or still before it.
  let ends = aligned(course.steeper, pixel_between(course, select(share_at(course, course.last), 0.0, course.last == 0), 1.0));
  let beyond = solid_at(ends);
  if (beyond < depth + deeper * limit) { return Contact(-1.0, in.clip.xy, true, 0.0); }
  return Contact(-1.0, vec2f(ends) + 0.5, leaves_view && beyond < NO_HIT, limit);
}

// The way a surface goes in the world along one axis of the picture, toward the neighbor of its
// pixel its slope was read from: a point of the surface itself, as depth isn't even in perspective.
fn tangent(surface: Patch, axis: vec2i, slope: f32, at: vec3f) -> vec3f {
  let after = abs(solid_at(surface.pixel + axis) - surface.depth - slope);
  let before = abs(surface.depth - slope - solid_at(surface.pixel - axis));
  let last = dot(surface.pixel, axis) >= dot(vec2i(frame.size), axis) - 1;
  let side = select(1.0, -1.0, last || before < after);
  let beside = vec2f(surface.pixel) + 0.5 + side * vec2f(axis);
  return side * (world_of(view_at(beside, surface.depth + side * slope)) - at);
}

// How far the bent view goes to the surface to expect where the picture lost it, taken as a plane
// that goes on where the picture can't show it: -1 with nothing there.
fn onto_plane(in: Lit, way: vec3f, met: Contact) -> f32 {
  let surface = patch_at(vec2i(met.pixel));
  if (surface.depth >= NO_HIT || surface.depth < in.depth) { return -1.0; }
  let at = world_of(view_at(vec2f(surface.pixel) + 0.5, surface.depth));
  let normal = cross(
    tangent(surface, vec2i(1, 0), surface.slope.x, at),
    tangent(surface, vec2i(0, 1), surface.slope.y, at),
  );
  let direct = length(at - in.world);
  let along = dot(at - in.world, normal) / dot(way, normal);
  // At the rim of something round the plane can be anyhow: as far as the surface is, then.
  return select(max(direct, met.short), along, along > met.short && along < 2.0 * direct);
}

// Where to read the color of a contact the view reaches from `in`: right there. Only where
// antialiasing has blended the edge the view comes in by with what's beside it, a pixel and a
// half farther on, if that's still the same surface.
fn landed(in: Lit, contact: Contact) -> Landing {
  let pixel = clamp(contact.pixel, vec2f(0.0), frame.size - 0.01);
  let travel = pixel - in.clip.xy;
  let far = length(travel);
  if (!drawn_with(BLENDED_EDGES) || far < 1.0) { return Landing(pixel, true); }
  let along = travel / far;
  let inner = pixel + along * 1.5;
  if (any(inner < vec2f(0.0)) || any(inner >= frame.size)) { return Landing(pixel, true); }
  let here = patch_at(vec2i(pixel));
  let beside = solid_at(vec2i(floor(pixel - along))) - here.depth;
  let onward = solid_at(vec2i(inner)) - here.depth;
  // Something round comes nearer fast in from its rim. A strip a pixel wide has no inside.
  let edge = beside > here.slack && onward <= here.slack && -onward < beside;
  return Landing(select(pixel, inner, edge), true);
}

// An open surface has no exit. How far to look for a bed along its refracted ray: with none, the
// medium has no end.
const OPEN_REACH = 1000.0;

// Scattered light for one occupied span. Approximate paths from the
// lights by the tangent plane at the first entry. Sample shadows and lamp
// distances at the actual positions along the ray, skipping gaps.
fn scattered(in: Lit, volume: Volume, n: vec3f, ray: vec3f, entry: f32, path: f32) -> vec3f {
  let row = u32(-in.extra.z - 2.0);
  let ior = max(palette[row][3].y, 1.0);
  let ratio = (ior - 1.0) / (ior + 1.0);
  let dielectric = ratio * ratio;
  let cos_ray = max(dot(ray, -n), 1e-3);
  // March only as deep as the light it scatters still gets back out from.
  let taken = select(vec3f(1e12), volume.extinction, volume.scattering > vec3f(0.0));
  let reach = min(path, 12.0 / max(min(taken.x, min(taken.y, taken.z)), 1e-6));
  let back = -ray;
  let fill = ambient_light(n);
  // Space samples logarithmically from the shortest scattering length
  // to the longest. A uniform source should stay uniform across pixels.
  let rates = select(vec3f(0.0), volume.extinction, volume.scattering > vec3f(0.0));
  let fastest = max(rates.x, max(rates.y, rates.z));
  let range = log(1.0 + fastest * reach);
  var dimmed = vec3f(1.0);
  var light = vec3f(0.0);
  var near = 0.0;
  for (var k = 0; k < MEDIUM_STEPS; k++) {
    let t = f32(k + 1) / f32(MEDIUM_STEPS);
    let far = select((exp(t * range) - 1.0) / fastest, reach * t, range < 1e-3);
    let at = 0.5 * (near + far);
    let point = in.world + ray * (entry + at);
    let under = at * cos_ray;
    var source = sent_all_round(volume, fill, under);
    var sun = (1.0 - frame.ambient) * frame.sun;
    if (frame.sun_shadows > 0.5) {
      sun *= sun_reaches(point);
    }
    source += sent(volume, n, frame.toward, sun, under, back, dielectric, ior);
    for (var index = 0u; index < u32(frame.lights); index++) {
      let lamp = lights[index];
      let reaching = lamp_light(lamp, point);
      if (reaching.w <= 0.0) {
        continue;
      }
      var incident = lamp.color * reaching.w;
      if (lamp.layer >= 0.0) {
        incident *= mix(1.0, lamp_compare(lamp, lamp_shadow(lamp, point), vec2f(0.0)), lamp.shadow_intensity);
      }
      source += sent(volume, n, reaching.xyz, incident, under, back, dielectric, ior);
    }
    light += dimmed * volume.scattering * source * gathered(volume.extinction, far - near);
    dimmed *= left_after(volume.extinction, far - near);
    near = far;
  }
  return light;
}

// Follow the ray through all disjoint spans of this mesh, wherever they are: what the light
// crosses doesn't depend on the camera. Air gaps move the projected endpoint but contribute no
// optical depth. Only the first surface changes direction. What's solid can truncate any span,
// looked for only along the part of the ray the camera sees, where its picture can say.
fn traverse(in: Lit, volume: Volume, normal: vec3f, ray: vec3f, scatter: bool) -> Medium {
  var out: Medium;
  out.through = vec3f(1.0);
  let seen = camera_span(in.world, ray);
  // Past here no color comes through, whatever it meets.
  let faint = 16.0 / max(min(volume.extinction.x, min(volume.extinction.y, volume.extinction.z)), 1e-12);
  var entry = 0.0;
  var searched = 0.0;
  loop {
    let exit = crossing(in.world, ray, entry, true);
    let open = exit == NO_HIT;
    let end = select(exit, entry + OPEN_REACH, open);
    let far = min(end, entry + faint);
    let met = solid_along(in, ray, max(searched, seen.x), min(far, seen.y), seen.y < far);
    var stops = met.along;
    if (stops >= 0.0) {
      out.landing = landed(in, met);
    } else if (open && met.lost) {
      // An open surface has no far side to measure to. Where the picture loses the view, its bed
      // goes on, past the edge or behind a stone.
      stops = onto_plane(in, ray, met);
      out.landing = Landing(in.clip.xy, false);
    } else {
      out.landing = Landing(picture_at(in.world + ray * end), false);
    }
    let span = max(0.0, select(exit, stops, stops >= 0.0) - entry);
    if (scatter && any(volume.scattering > vec3f(0.0)) && span > 0.0) {
      out.light += out.through * scattered(in, volume, normal, ray, entry, span);
    }
    out.through *= left_after(volume.extinction, span);
    if (open || stops >= 0.0) { break; }
    searched = end;
    entry = crossing(in.world, ray, exit, false);
    if (entry == NO_HIT) { break; }
  }
  return out;
}

// Whether another surface of the mesh already stands for it at this pixel: one snapshot a pane,
// so only the first surface drawn there shades it, whatever the order of its triangles. What's
// before the near plane isn't drawn, so it doesn't count.
fn shaded_before(in: Lit, front: bool) -> bool {
  let eye = select(-frame.forward, normalize(frame.eye - in.world), frame.projection.z > 0.5);
  let near = camera_span(in.world, eye).y;
  // An earlier surface faces the other way, including the front of a double-sided shell.
  let earlier = crossing(in.world, eye, 0.0, !front);
  if (earlier >= near) { return false; }
  // The far side of a shell the near plane opens is drawn only when both sides are.
  return !front || drawn_with(TWO_SIDED) || crossing(in.world, eye, earlier * 0.9999, true) < near;
}
