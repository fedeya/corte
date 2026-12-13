// Camera buffers stay on the GPU. Adjacent effects alternate color targets,
// while depth, normals and object IDs describe the original nearest solid.
@group(0) @binding(1) var filmImage: texture_2d<f32>;
@group(0) @binding(2) var filmNormals: texture_2d<f32>;
@group(0) @binding(3) var filmDepth: texture_2d<f32>;

@group(1) @binding(1) var filmSampler: sampler;

struct FilmScreen { screenUV: vec2f, screenSize: vec2f }
struct FilmDepth { hit: bool, distance: f32 }

fn filmCoords(uv: vec2f) -> vec2i {
  let size = vec2f(textureDimensions(filmImage));
  return vec2i(clamp(uv * size, vec2f(0.0), size - 1.0));
}

fn filmStraight(c: vec4f) -> vec4f {
  return vec4f(c.rgb / select(1.0, c.a, c.a > 0.0), c.a);
}

fn colorAt(uv: vec2f) -> vec4f {
  return filmStraight(textureSampleLevel(filmImage, filmSampler, uv, 0.0));
}

fn normalAt(uv: vec2f) -> vec3f {
  return textureLoad(filmNormals, filmCoords(uv), 0).xyz;
}

fn depthAt(uv: vec2f) -> FilmDepth {
  let p = filmCoords(uv);
  let hit = textureLoad(filmNormals, p, 0).w > 0.5;
  return FilmDepth(hit, select(0.0, textureLoad(filmDepth, p, 0).r, hit));
}

fn filmMask(uv: vec2f, layer: f32) -> f32 {
  let mode = textureLoad(filmNormals, filmCoords(uv), 0).w;
  return select(0.0, 1.0, floor((mode - 1.0) * 0.5) == layer);
}

@fragment
fn fs_film(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(filmImage));
  let uv = position.xy / size;
  let original = filmStraight(textureLoad(filmImage, vec2i(position.xy), 0));
  let result = filmPost(FilmScreen(uv, size), original, filmParams());
  let alpha = clamp(result.a, 0.0, 1.0);
  // Preserve additive light on glass even at zero coverage when left untouched.
  let weight = select(alpha, 1.0, alpha == 0.0 && original.a == 0.0 && any(original.rgb != vec3f(0.0)));
  return vec4f(result.rgb * weight, alpha);
}
