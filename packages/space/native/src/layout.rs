//! The data the GPU reads, laid out once: a vertex and an instance as TypeScript writes them, and
//! the frame's uniform and its lamps as the shaders read them.
//!
//! Each struct here is the one source of its layout. `typescript.rs` writes TypeScript's from it
//! (`packages/space/src/internal/generated/space-native.ts`), the vertex buffers' attributes are
//! made from it, and the tests below check that the shaders' own structs and inputs have each
//! field's name, offset and location.

use std::mem::{offset_of, size_of};

use crate::world::{Matrix, Vec3};

/// A field of a struct the GPU reads: its name, where it starts and how long it is, in bytes, and
/// what its comment says.
pub(crate) struct Field {
    pub(crate) name: &'static str,
    pub(crate) offset: usize,
    pub(crate) size: usize,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) doc: &'static str,
}

impl Field {
    /// Whether it only pads the struct to where the GPU reads the next field.
    #[cfg(test)]
    pub(crate) fn pads(&self) -> bool {
        self.name.starts_with('_')
    }
}

/// A struct the GPU reads, as C lays it out, with its fields listed in `FIELDS`. A field whose name
/// starts with `_` only pads.
macro_rules! laid_out {
    ($(#[$meta:meta])* $vis:vis struct $name:ident { $($(#[doc = $doc:literal])* $field:ident: $ty:ty,)* }) => {
        $(#[$meta])*
        #[repr(C)]
        #[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
        $vis struct $name {
            $($(#[doc = $doc])* pub(crate) $field: $ty,)*
        }

        impl $name {
            /// Its fields, in order.
            #[cfg_attr(not(test), allow(dead_code))]
            pub(crate) const FIELDS: &'static [Field] = &[$(Field {
                name: stringify!($field),
                offset: offset_of!($name, $field),
                size: size_of::<$ty>(),
                doc: concat!($($doc, "\n",)* ""),
            },)*];
        }
    };
}

laid_out! {
    /// A vertex, as TypeScript interleaves a mesh's and the vertex shader reads it (skin.wgsl's
    /// `Vertex`, at the locations `VERTEX_LOCATIONS` gives).
    pub(crate) struct Vertex {
        /// Where it is, and in w its index in the mesh it was cut from, which tangent splits keep:
        /// what a morph's, a field's or a cloud's rows are found by.
        position: [f32; 4],
        normal: Vec3,
        uv: [f32; 2],
        /// Its linear red, green and blue, and its alpha, which its surface's alpha reads.
        color: [f32; 4],
        /// The four joints that bend it, and how much each weighs.
        joints: [f32; 4],
        weights: [f32; 4],
        /// The way its texture's `u` grows, and in `w` which side its `v` goes.
        tangent: [f32; 4],
    }
}

/// Floats a vertex.
pub(crate) const VERTEX_FLOATS: usize = size_of::<Vertex>() / 4;

/// Where the vertex shader reads each part of a vertex.
pub(crate) const VERTEX_LOCATIONS: [(&str, u32); 7] =
    [("position", 0), ("normal", 1), ("uv", 2), ("color", 3), ("joints", 4), ("weights", 5), ("tangent", 15)];

laid_out! {
    /// A thing, as TypeScript places it: a row of floats. The header says what it's drawn with
    /// and how, and only this side reads them. The vertex shader reads the rest, four floats an
    /// attribute (`INSTANCE_ATTRIBUTES`), so their order is the shader's: skin.wgsl's `Instance`
    /// reads `coat` as `n0.w`, for one.
    pub(crate) struct Instance {
        /// Which of the stage's meshes it is.
        mesh: f32,
        /// The texture it's painted with, or -1.
        texture: f32,
        /// What it does: `CASTS_SHADOW`, `MIRRORED`, `CLEAR` and `DOUBLE_SIDED`.
        flags: f32,
        /// The texture that tilts its normals, or -1.
        normal_map: f32,
        /// One plus the index of the material program call in this exposure, or zero.
        shader: f32,
        /// The exposure's column of points it draws, a run from `skin` on, or -1.
        points: f32,
        /// The exposure's copies placed on the GPU it's drawn once for each of (`World::copies`),
        /// or -1. Its matrix then places it within a copy, and the pack writes a row a copy.
        copies: f32,
        /// Which views draw it, a bit each: 1 the camera, then each pass's `views`. 0 for all of
        /// them. A level of detail is drawn only by the views that chose it.
        views: f32,
        /// The rows of the matrix that places it.
        model_x: [f32; 4],
        model_y: [f32; 4],
        model_z: [f32; 4],
        /// The rows of the matrix that turns its normals, each with a number of its material's:
        /// how much clear coat it has, the coat's roughness, and which of these and of its
        /// roughness and metalness its mesh's pictures scale (`FINISH_ROUGHNESS`,
        /// `FINISH_METALNESS`, `FINISH_COAT`, `FINISH_COAT_ROUGHNESS`).
        normal_x: Vec3,
        coat: f32,
        normal_y: Vec3,
        coat_roughness: f32,
        normal_z: Vec3,
        finish: f32,
        /// Its color, in linear light, and opacity.
        color: Vec3,
        opacity: f32,
        roughness: f32,
        metalness: f32,
        /// How much it glows; and its toon bands, 0 for smooth light, under 16, plus 16 times one more
        /// than the capture of the group it's part of, or 0, plus 512 when it reflects the sky all
        /// the same (scene.wgsl's `capture_of` and `reflecting`).
        emission: f32,
        toon: f32,
        /// Where its skin's joints start in the palette, or -1 without a skin.
        skin: f32,
        /// How much its normal map tilts its normals: 0 without one.
        relief: f32,
        /// Dielectric index, 0 for unspecified, -1 for matte, or -2 minus the palette row of its
        /// optics block, which engine/layers.ts writes: what it lets through, and its layers.
        optics: f32,
        /// Four times the selection layer plus the unlit and ignore-shadows bits.
        unlit: f32,
    }
}

/// Floats an instance, and floats before what the GPU reads.
pub(crate) const INSTANCE_FLOATS: usize = size_of::<Instance>() / 4;
pub(crate) const INSTANCE_HEADER: usize = offset_of!(Instance, model_x) / 4;

/// What the vertex shader reads of an instance, four floats an attribute: its location, its name in
/// skin.wgsl's `Instance`, and the field it starts at.
pub(crate) const INSTANCE_ATTRIBUTES: [(u32, &str, &str); 9] = [
    (6, "m0", "model_x"),
    (7, "m1", "model_y"),
    (8, "m2", "model_z"),
    (9, "n0", "normal_x"),
    (10, "n1", "normal_y"),
    (11, "n2", "normal_z"),
    (12, "tint", "color"),
    (13, "material", "roughness"),
    (14, "extra", "skin"),
];

// What an instance's flags say.
pub(crate) const CASTS_SHADOW: u32 = 1;
pub(crate) const MIRRORED: u32 = 2;
pub(crate) const CLEAR: u32 = 4;
/// Drawn on both sides of its triangles, as its material says: none of them culled.
pub(crate) const DOUBLE_SIDED: u32 = 8;
/// Lets light through, which a clear thing reads from what's drawn behind it, each copy in a draw
/// of its own so the next sees it: its optics block says how much.
pub(crate) const TRANSMITS: u32 = 16;
/// Filled with a volume, which its optics block's next row says: the renderer traces the refracted ray
/// against this instance's triangles.
pub(crate) const VOLUME: u32 = 32;

// What a mesh's pictures scale, in an instance's `finish`: its finish's green the roughness and
// blue the metalness, its coat's red how much coat, and its coat roughness's green the coat's.
pub(crate) const FINISH_ROUGHNESS: u32 = 1;
pub(crate) const FINISH_METALNESS: u32 = 2;
pub(crate) const FINISH_COAT: u32 = 4;
pub(crate) const FINISH_COAT_ROUGHNESS: u32 = 8;

// What a thing's optics block says of it, in the w of its last row (engine/layers.ts writes it, scene.wgsl's `illuminate` reads it):
// whether it shines, whether it's matte, which no film shader makes shine, whether a row of its
// layers follows the block (layers.wgsl), and whether a row of its volume follows it (volume.wgsl).
pub(crate) const OPTICS_SHINY: u32 = 1;
pub(crate) const OPTICS_MATTE: u32 = 2;
pub(crate) const OPTICS_LAYERS: u32 = 4;
pub(crate) const OPTICS_VOLUME: u32 = 8;

// Which of its mesh's layer maps a thing reads, in its layers' flags (layers.wgsl's `Layers`): the
// anisotropy map's red and green its direction and blue its strength, the coat map's blue how much
// film it has and alpha how thick, the sheen map's colors and alpha its roughness, and the volume
// map's red how much it lets through and green how thick it is.
pub(crate) const LAYER_ANISOTROPY: u32 = 1;
pub(crate) const LAYER_ANISOTROPY_STRENGTH: u32 = 2;
pub(crate) const LAYER_IRIDESCENCE: u32 = 4;
pub(crate) const LAYER_IRIDESCENCE_THICKNESS: u32 = 8;
pub(crate) const LAYER_SHEEN_COLOR: u32 = 16;
pub(crate) const LAYER_SHEEN_ROUGHNESS: u32 = 32;
pub(crate) const LAYER_TRANSMISSION: u32 = 64;
pub(crate) const LAYER_THICKNESS: u32 = 128;

/// The layers of a mesh's layer maps, in order: its coat and film, its anisotropy, its sheen, its
/// volume.
pub(crate) const LAYER_MAPS: u32 = 4;

/// The constants the scene's shaders share with this side, as WGSL declares them.
pub(crate) fn wgsl_constants() -> String {
    [
        ("FINISH_ROUGHNESS", FINISH_ROUGHNESS),
        ("FINISH_METALNESS", FINISH_METALNESS),
        ("FINISH_COAT", FINISH_COAT),
        ("FINISH_COAT_ROUGHNESS", FINISH_COAT_ROUGHNESS),
        ("OPTICS_SHINY", OPTICS_SHINY),
        ("OPTICS_MATTE", OPTICS_MATTE),
        ("OPTICS_LAYERS", OPTICS_LAYERS),
        ("OPTICS_VOLUME", OPTICS_VOLUME),
        ("LAYER_ANISOTROPY", LAYER_ANISOTROPY),
        ("LAYER_ANISOTROPY_STRENGTH", LAYER_ANISOTROPY_STRENGTH),
        ("LAYER_IRIDESCENCE", LAYER_IRIDESCENCE),
        ("LAYER_IRIDESCENCE_THICKNESS", LAYER_IRIDESCENCE_THICKNESS),
        ("LAYER_SHEEN_COLOR", LAYER_SHEEN_COLOR),
        ("LAYER_SHEEN_ROUGHNESS", LAYER_SHEEN_ROUGHNESS),
        ("LAYER_TRANSMISSION", LAYER_TRANSMISSION),
        ("LAYER_THICKNESS", LAYER_THICKNESS),
    ]
        .iter()
        .map(|(name, value)| format!("const {name}: u32 = {value}u;\n"))
        .collect()
}

/// The field named `name`: only ever one the tables here name, as a test checks.
fn field(fields: &'static [Field], name: &str) -> &'static Field {
    fields.iter().find(|field| field.name == name).expect("a field the tables name")
}

/// The vertex format of a field of floats.
fn format(size: usize) -> wgpu::VertexFormat {
    match size {
        8 => wgpu::VertexFormat::Float32x2,
        12 => wgpu::VertexFormat::Float32x3,
        _ => wgpu::VertexFormat::Float32x4,
    }
}

/// A vertex's attributes, as the vertex buffer holds them.
pub(crate) fn vertex_attributes() -> Vec<wgpu::VertexAttribute> {
    VERTEX_LOCATIONS
        .iter()
        .map(|&(name, location)| {
            let field = field(Vertex::FIELDS, name);
            wgpu::VertexAttribute { format: format(field.size), offset: field.offset as u64, shader_location: location }
        })
        .collect()
}

/// An instance's attributes, as the instance buffer holds them: without the floats before them.
pub(crate) fn instance_attributes() -> Vec<wgpu::VertexAttribute> {
    INSTANCE_ATTRIBUTES
        .iter()
        .map(|&(location, _, name)| {
            let field = field(Instance::FIELDS, name);
            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x4, offset: (field.offset - INSTANCE_HEADER * 4) as u64, shader_location: location }
        })
        .collect()
}

laid_out! {
    /// The frame's settings, as common.wgsl's `Frame` reads them.
    pub(crate) struct FrameUniform {
        view_proj: Matrix,
        view: Matrix,
        sun_view_proj: Matrix,
        clip: [f32; 4],
        eye: Vec3,
        _eye: f32,
        right: Vec3,
        _right: f32,
        up: Vec3,
        _up: f32,
        forward: Vec3,
        _forward: f32,
        projection: Vec3,
        mask_layer: f32,
        size: [f32; 2],
        samples: f32,
        weight: f32,
        toward: Vec3,
        ambient: f32,
        sun: Vec3,
        sun_shadows: f32,
        sky: Vec3,
        sky_kind: f32,
        ground: Vec3,
        sky_shown: f32,
        zenith: Vec3,
        sun_radius: f32,
        horizon: Vec3,
        sun_glow: f32,
        below: Vec3,
        area_lights: f32,
        background: Vec3,
        background_on: f32,
        fog: Vec3,
        fog_on: f32,
        fog_near: f32,
        fog_far: f32,
        fog_base: f32,
        fog_falloff: f32,
        shadow_texel: f32,
        shadow_radius: f32,
        shadow_size: f32,
        shadow_depth: f32,
        lights: f32,
        shadow_intensity: f32,
        shadow_bias: f32,
        shadow_normal_bias: f32,
        occlusion_margin: [f32; 2],
        shutter_sample: f32,
        _shadow: f32,
        occlusion_radius: f32,
        occlusion_strength: f32,
        occlusion_on: f32,
        _occlusion: f32,
        focus_distance: f32,
        focus_blur: f32,
        focus_widest: f32,
        focus_on: f32,
        bloom_strength: f32,
        bloom_threshold: f32,
        bloom_radius: f32,
        bloom_on: f32,
        outline: Vec3,
        outline_width: f32,
        outline_depth: f32,
        outline_normal: f32,
        _outline: [f32; 2],
        rays_strength: f32,
        rays_decay: f32,
        rays_sun: [f32; 2],
        rays_on: f32,
        rays_visible: f32,
        _rays: [f32; 2],
        tone: f32,
        exposure: f32,
        _look: [f32; 2],
        picture_strength: f32,
        picture_level: f32,
        picture_blur: f32,
        picture_last: f32,
        picture_x: Vec3,
        _picture_x: f32,
        picture_y: Vec3,
        _picture_y: f32,
        picture_z: Vec3,
        _picture_z: f32,
        scatter: f32,
        scatter_forward: f32,
        sun_scatter: f32,
        _scatter: f32,
        capture_read: f32,
        capture_base: f32,
        capture_hidden: [f32; 2],
    }
}

laid_out! {
    /// What a mesh's surface says of its own, as skin.wgsl's `Surface` reads it: the color it glows
    /// in, and where its picture's alpha cuts it out.
    pub(crate) struct SurfaceUniform {
        /// The color it glows in, linear, times its glow map, and 1 when it glows in that rather
        /// than in its own color.
        glow: Vec3,
        glows: f32,
        /// The alpha below which its picture cuts it out; 0 reads no alpha, as if every pixel
        /// were opaque.
        cutoff: f32,
        /// 1 when its picture's alpha is how much light it lets through, which a cutoff only cuts
        /// its shadow by; 0 when what the cutoff keeps is whole.
        blends: f32,
        _blends: [f32; 2],
    }
}

laid_out! {
    /// A lamp, as scene.wgsl's `Light` reads it.
    pub(crate) struct LampUniform {
        position: Vec3,
        spot: f32,
        direction: Vec3,
        cos_outer: f32,
        color: Vec3,
        range: f32,
        cos_inner: f32,
        layer: f32,
        directional: f32,
        photometric: f32,
        scatter: f32,
        first_view: f32,
        shadow_size: f32,
        shadow_columns: f32,
        shadow_intensity: f32,
        shadow_softness: f32,
        shadow_bias: f32,
        shadow_normal_bias: f32,
    }
}

laid_out! {
    /// A rectangle light, as area.wgsl's `AreaLight` reads it.
    pub(crate) struct AreaUniform {
        center: Vec3,
        scatter: f32,
        right: Vec3,
        shadow: f32,
        top: Vec3,
        first_view: f32,
        color: Vec3,
        layer: f32,
        first_ray: f32,
        ray_count: f32,
        first_map: f32,
        map_count: f32,
    }
}

#[cfg(test)]
mod tests {
    use wgpu::naga;

    use super::*;
    use crate::frame::scene_source;

    fn scene() -> naga::Module {
        naga::front::wgsl::parse_str(&scene_source()).unwrap_or_else(|error| panic!("{}", error.emit_to_string(&scene_source())))
    }

    /// The members of the shaders' struct named `name`: their names, offsets, locations and floats,
    /// and the struct's size.
    fn members(module: &naga::Module, name: &str) -> (Vec<(String, u32, Option<u32>, u32)>, u32) {
        let (_, found) = module.types.iter().find(|(_, ty)| ty.name.as_deref() == Some(name)).unwrap_or_else(|| panic!("no struct {name} in the shaders"));
        let naga::TypeInner::Struct { members, span } = &found.inner else { panic!("{name} isn't a struct") };
        let floats = |ty: naga::Handle<naga::Type>| match module.types[ty].inner {
            naga::TypeInner::Scalar(_) => 1,
            naga::TypeInner::Vector { size, .. } => size as u32,
            naga::TypeInner::Matrix { columns, rows, .. } => columns as u32 * rows as u32,
            _ => 0,
        };
        let listed = members
            .iter()
            .map(|member| {
                let location = match member.binding {
                    Some(naga::Binding::Location { location, .. }) => Some(location),
                    _ => None,
                };
                (member.name.clone().unwrap_or_default(), member.offset, location, floats(member.ty))
            })
            .collect();
        (listed, *span)
    }

    /// Checks that a uniform's struct here and the shaders' have the same fields, at the same offsets.
    fn same_as_shaders(fields: &[Field], size: usize, name: &str) {
        let (members, span) = members(&scene(), name);
        let ours: Vec<(&str, u32)> = fields.iter().filter(|field| !field.pads()).map(|field| (field.name, field.offset as u32)).collect();
        let theirs: Vec<(&str, u32)> = members.iter().map(|(name, offset, _, _)| (name.as_str(), *offset)).collect();
        assert_eq!(ours, theirs, "layout.rs and the shaders' {name} differ: their fields, in order, with their offsets in bytes");
        assert_eq!(size, span as usize, "the shaders' {name} is {span} bytes, and layout.rs's {size}");
    }

    #[test]
    fn the_frame_is_laid_out_as_the_shaders_read_it() {
        same_as_shaders(FrameUniform::FIELDS, size_of::<FrameUniform>(), "Frame");
    }

    #[test]
    fn a_lamp_is_laid_out_as_the_shaders_read_it() {
        same_as_shaders(LampUniform::FIELDS, size_of::<LampUniform>(), "Light");
    }

    #[test]
    fn a_rectangle_light_is_laid_out_as_the_shaders_read_it() {
        same_as_shaders(AreaUniform::FIELDS, size_of::<AreaUniform>(), "AreaLight");
    }

    #[test]
    fn the_shared_lamp_buffer_advances_one_panel_before_the_next_panel_or_matrix() {
        // The shader unpacks vectors by hand. Its AreaLight struct alone cannot check that stride.
        let module = scene();
        let (_, data) = module.global_variables.iter().find(|(_, v)| v.name.as_deref() == Some("lamp_data")).unwrap();
        assert_eq!(data.binding, Some(naga::ResourceBinding { group: 0, binding: 5 }));
        let naga::TypeInner::Array { stride, .. } = module.types[data.ty].inner else { panic!("expected a lamp array") };
        let (_, area) = module.constants.iter().find(|(_, c)| c.name.as_deref() == Some("AREA_STRIDE")).unwrap();
        let naga::Expression::Literal(naga::Literal::U32(vectors)) = module.global_expressions[area.init] else { panic!("expected a panel stride") };
        assert_eq!((vectors * stride) as usize, size_of::<AreaUniform>());
        assert_eq!((4 * stride) as usize, size_of::<Matrix>());
    }

    #[test]
    fn a_surface_is_laid_out_as_the_shaders_read_it() {
        same_as_shaders(SurfaceUniform::FIELDS, size_of::<SurfaceUniform>(), "Surface");
    }

    #[test]
    fn a_vertex_is_read_where_the_shaders_read_it() {
        let (members, _) = members(&scene(), "Vertex");
        let mut ours: Vec<(&str, u32, u32)> = VERTEX_LOCATIONS
            .iter()
            .map(|&(name, location)| (name, location, (field(Vertex::FIELDS, name).size / 4) as u32))
            .collect();
        let mut theirs: Vec<(&str, u32, u32)> = members.iter().map(|(name, _, location, floats)| (name.as_str(), location.expect("a vertex input"), *floats)).collect();
        ours.sort();
        theirs.sort();
        assert_eq!(ours, theirs, "layout.rs and skin.wgsl's Vertex differ: each input's name, location and floats");
        let read: usize = Vertex::FIELDS.iter().filter(|field| !field.pads()).count();
        assert_eq!(read, VERTEX_LOCATIONS.len(), "every part of a vertex but its pads is read");
    }

    #[test]
    fn an_instance_is_read_where_the_shaders_read_it() {
        let (members, _) = members(&scene(), "Instance");
        let ours: Vec<(&str, u32, u32)> = INSTANCE_ATTRIBUTES.iter().map(|&(location, name, _)| (name, location, 4)).collect();
        let theirs: Vec<(&str, u32, u32)> = members.iter().map(|(name, _, location, floats)| (name.as_str(), location.expect("an instance input"), *floats)).collect();
        assert_eq!(ours, theirs, "layout.rs and skin.wgsl's Instance differ: each input's name, location and floats");
        // Four floats an attribute, one after another, from the header to the end.
        for (index, &(_, _, name)) in INSTANCE_ATTRIBUTES.iter().enumerate() {
            assert_eq!(field(Instance::FIELDS, name).offset, (INSTANCE_HEADER + 4 * index) * 4, "{name} starts its attribute");
        }
        assert_eq!(INSTANCE_HEADER + 4 * INSTANCE_ATTRIBUTES.len(), INSTANCE_FLOATS, "the attributes read the whole instance");
    }
}
