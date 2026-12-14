// What a thing's material says over its base, read once a fragment: how far its highlights stretch
// and which way, the thin film over it, and its sheen. engine/layers.ts writes them as a palette
// row, which the thing's optics block names in its second row's w when it says they're there
// (OPTICS_LAYERS):
//   x: anisotropy strength, the cosine and sine of its rotation, and which maps it reads (LAYER_*)
//   y: iridescence strength, the film's index, and its thinnest and thickest, in nanometres
//   z: the sheen's linear color times its strength, and its roughness
// A thing without them reads none of this, and is drawn as it was before they existed.

// A mesh's layer maps, white where it has none: its coat and film, its anisotropy, its sheen, and
// its volume: how much light it lets through, in red, and how thick it is, in green.
@group(2) @binding(3) var layer_maps: texture_2d_array<f32>;

struct Layers {
  on: bool,
  maps: u32,
  anisotropy: f32,
  rotation: vec2f,
  iridescence: f32,
  film_ior: f32,
  thinnest: f32,
  thickest: f32,
  sheen: vec3f,
  sheen_roughness: f32,
  // What scales the light it lets through and its thickness, pixel by pixel: 1 without a map.
  transmission: f32,
  thickness: f32,
}

// A thing's layers, from its palette row `row`, each scaled pixel by pixel by the maps it reads.
fn layers_at(row: u32, uv: vec2f) -> Layers {
  let block = palette[row];
  var layers: Layers;
  layers.on = true;
  layers.maps = u32(block[0].w + 0.5);
  layers.anisotropy = block[0].x;
  layers.rotation = block[0].yz;
  layers.iridescence = block[1].x;
  layers.film_ior = block[1].y;
  layers.thinnest = block[1].z;
  layers.thickest = block[1].w;
  layers.sheen = block[2].rgb;
  layers.sheen_roughness = block[2].w;
  layers.transmission = 1.0;
  layers.thickness = 1.0;
  if ((layers.maps & (LAYER_TRANSMISSION | LAYER_THICKNESS)) != 0u) {
    let volume = textureSample(layer_maps, surface_sampler, uv, 3).rg;
    layers.transmission = select(1.0, volume.x, (layers.maps & LAYER_TRANSMISSION) != 0u);
    layers.thickness = select(1.0, volume.y, (layers.maps & LAYER_THICKNESS) != 0u);
  }
  if ((layers.maps & (LAYER_IRIDESCENCE | LAYER_IRIDESCENCE_THICKNESS)) != 0u) {
    let film = textureSample(layer_maps, surface_sampler, uv, 0).ba;
    layers.iridescence *= select(1.0, film.x, (layers.maps & LAYER_IRIDESCENCE) != 0u);
    if ((layers.maps & LAYER_IRIDESCENCE_THICKNESS) != 0u) {
      layers.thickest = mix(layers.thinnest, layers.thickest, film.y);
    }
  }
  // A zero sample can still select a nonzero minimum. Test the resolved thickness.
  if (layers.thickest <= 0.0) {
    layers.iridescence = 0.0;
  }
  if ((layers.maps & (LAYER_SHEEN_COLOR | LAYER_SHEEN_ROUGHNESS)) != 0u) {
    let fibres = textureSample(layer_maps, surface_sampler, uv, 2);
    // Packed in linear light before resizing, generating mipmaps or sampling.
    layers.sheen *= select(vec3f(1.0), fibres.rgb, (layers.maps & LAYER_SHEEN_COLOR) != 0u);
    layers.sheen_roughness *= select(1.0, fibres.a, (layers.maps & LAYER_SHEEN_ROUGHNESS) != 0u);
  }
  return layers;
}

// A film and the surface underneath it. Only the incident angle varies between lights.
struct Film {
  ior: f32,
  thickness: f32,
  dielectric: f32,
  albedo: vec3f,
  metalness: f32,
}

fn film_reflection(film: Film, cosine: f32) -> vec3f {
  if (film.metalness >= 1.0) {
    return iridescent_fresnel(film.ior, film.albedo, film.thickness, cosine);
  }
  let base = iridescent_fresnel(film.ior, vec3f(film.dielectric), film.thickness, cosine);
  if (film.metalness <= 0.0) {
    return base;
  }
  return mix(base, iridescent_fresnel(film.ior, film.albedo, film.thickness, cosine), film.metalness);
}

// What a layered surface does with light at a fragment, shared by all its lights.
struct Response {
  on: bool,
  // The way its highlights stretch, along the surface, and across them, and how far.
  along: vec3f,
  across: vec3f,
  anisotropy: f32,
  // The film's response to the environment uses the surface normal. Direct lights use their halfway vector.
  film: Film,
  environment_film: vec3f,
  iridescence: f32,
  // Its sheen's color and roughness, how much of the light from all round it reflects to the eye,
  // and how much of what's under it shows through.
  sheen: vec3f,
  sheen_roughness: f32,
  sheen_albedo: f32,
  sheen_under: f32,
}

// How a layered surface of `normal`, seen from `v`, responds: its stretch laid along the
// fragment's tangent, its film's Fresnel term over a base that reflects `dielectric` head on, or
// its `albedo` as far as it's metal, as the glTF extension mixes them, and its sheen's share. A
// tangent the mesh doesn't have, as without texture coordinates, leaves its highlights round.
fn respond(layers: Layers, in: Lit, normal: vec3f, front: bool, v: vec3f, dielectric: f32, albedo: vec3f, metalness: f32) -> Response {
  let uv = in.uv;
  var r: Response;
  r.on = layers.on;
  r.sheen_under = 1.0;
  if (!layers.on) {
    return r;
  }
  let flat_along = in.tangent.xyz - normal * dot(normal, in.tangent.xyz);
  if (layers.anisotropy > 0.0 && dot(flat_along, flat_along) > 1e-12) {
    let tangent = normalize(flat_along);
    // The lighting normal turns toward the eye on the back. Build the texture's v
    // direction with the front normal so both faces share the same u and v axes.
    let outward = select(-normal, normal, front);
    let bitangent = cross(outward, tangent) * select(1.0, -1.0, in.tangent.w < 0.0);
    var direction = vec2f(1.0, 0.0);
    var strength = layers.anisotropy;
    if ((layers.maps & (LAYER_ANISOTROPY | LAYER_ANISOTROPY_STRENGTH)) != 0u) {
      let read = textureSample(layer_maps, surface_sampler, uv, 1).rgb;
      let drawn = read.rg * 2.0 - 1.0;
      if ((layers.maps & LAYER_ANISOTROPY) != 0u && dot(drawn, drawn) > 1e-8) {
        direction = normalize(drawn);
      }
      strength *= select(1.0, read.b, (layers.maps & LAYER_ANISOTROPY_STRENGTH) != 0u);
    }
    let turned = vec2f(
      direction.x * layers.rotation.x - direction.y * layers.rotation.y,
      direction.x * layers.rotation.y + direction.y * layers.rotation.x,
    );
    r.along = normalize(tangent * turned.x + bitangent * turned.y);
    r.across = cross(normal, r.along);
    r.anisotropy = clamp(strength, 0.0, 1.0);
  }
  let nv = dot(normal, v);
  if (layers.iridescence > 0.0 && (layers.film_ior > 1.0 || dielectric > 0.0 || metalness > 0.0)) {
    r.iridescence = clamp(layers.iridescence, 0.0, 1.0);
    r.film = Film(layers.film_ior, layers.thickest, dielectric, albedo, metalness);
    r.environment_film = film_reflection(r.film, nv);
  }
  if (any(layers.sheen > vec3f(0.0))) {
    r.sheen = layers.sheen;
    r.sheen_roughness = clamp(layers.sheen_roughness, 0.0, 1.0);
    r.sheen_albedo = sheen_albedo(nv, r.sheen_roughness);
    r.sheen_under = 1.0 - max(r.sheen.r, max(r.sheen.g, r.sheen.b)) * r.sheen_albedo;
  }
  return r;
}

// The specular light off a layered surface from `l`, times `nl` as `specular` gives it: its
// highlight stretched as it says, colored by its film. The surface's own where it says neither.
fn layered_specular(r: Response, n: vec3f, v: vec3f, l: vec3f, roughness: f32, f0: vec3f) -> vec3f {
  if (r.anisotropy <= 0.0 && r.iridescence <= 0.0) {
    return specular(n, v, l, roughness, f0);
  }
  var lobe: vec2f;
  if (r.anisotropy > 0.0) {
    lobe = anisotropic_lobe(n, v, l, r.along, r.across, roughness, r.anisotropy);
  } else {
    let halfway = l + v;
    if (dot(halfway, halfway) < 1e-8) {
      return vec3f(0.0);
    }
    // The round lobe without its Fresnel term: what `specular` gives a surface that reflects all.
    lobe = vec2f(specular(n, v, l, roughness, vec3f(1.0)).r, dot(normalize(halfway), v));
  }
  let fresnel = f0 + (vec3f(1.0) - f0) * glancing(lobe.y);
  if (r.iridescence > 0.0 && lobe.x > 0.0) {
    // A bare base matched to air has no glancing reflection to mix with a partial film.
    let base = select(vec3f(0.0), fresnel, r.film.dielectric > 0.0 || r.film.metalness > 0.0);
    return lobe.x * mix(base, film_reflection(r.film, lobe.y), r.iridescence);
  }
  return lobe.x * fresnel;
}
