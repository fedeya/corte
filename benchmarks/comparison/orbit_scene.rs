use fframes::{
    media::ImageData,
    three_d::{
        Background, Camera, Geometry, Light, Material, Node, NodeId, Renderer, Rgb, Scene,
        ToneMapping, vec3,
    },
};

pub struct OrbitScene {
    scene: Scene,
    slider: NodeId,
    renderer: Renderer,
}

impl OrbitScene {
    pub fn new(width: u32, height: u32, transparent: bool) -> Self {
        let background = if transparent {
            Background::Transparent
        } else {
            Background::Color(Rgb::hex(0x151922))
        };
        let mut scene = Scene::new().background(background);
        scene.add(Node::mesh(
            Geometry::cuboid(1.7, 1.0, 0.9),
            Material::standard(0x3BAE99).roughness(1.0),
        ));
        let slider = scene.add(Node::mesh(
            Geometry::cuboid(0.32, 0.92, 0.24),
            Material::unlit(0xF2AC45),
        ));
        scene.add(Node::light(Light::ambient(Rgb::WHITE, 0.25)));
        scene.add(Node::light(Light::directional(Rgb::WHITE, 1., vec3(3., 4., 5.))));
        let renderer = Renderer::new(width, height).tone_mapping(ToneMapping::Linear);
        eprintln!("Orbit 3D GPU: {}", renderer.uses_gpu());
        Self { scene, slider, renderer }
    }

    pub fn render(&self, progress: f32) -> ImageData<'static> {
        let angle = (progress - 0.5) * 1.2;
        let camera = Camera::perspective(36.).at(5. * angle.sin(), 1.4, 5. * angle.cos());
        let mut scene = self.scene.clone();
        scene[self.slider].position = vec3(-1.25 + 2.5 * progress, 0., 1.1);
        self.renderer.render(&scene, &camera)
    }
}
