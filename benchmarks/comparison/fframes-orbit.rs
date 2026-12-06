use fframes::{
    AudioMap, Duration, FFramesContext, Frame, Svgr, Video, include_media_dir,
    three_d::{Background, Camera, Geometry, Light, Material, Node, NodeId, Renderer, Rgb, Scene,
              ToneMapping, vec3},
};

include_media_dir!(pub struct FilmMedia, "media");

pub const WIDTH: usize = 1280;
pub const HEIGHT: usize = 720;

pub struct FilmVideo {
    scene: Scene,
    slider: NodeId,
    renderer: Renderer,
}

impl FilmVideo {
    pub fn new(_: &FilmMedia, _: &str) -> Self {
        let mut scene = Scene::new().background(Background::Color(Rgb::hex(0x151922)));
        scene.add(Node::mesh(Geometry::cuboid(1.7, 1.0, 0.9), Material::standard(0x3BAE99).roughness(1.0)));
        let slider = scene.add(Node::mesh(Geometry::cuboid(0.32, 0.92, 0.24), Material::unlit(0xF2AC45)));
        scene.add(Node::light(Light::ambient(Rgb::WHITE, 0.25)));
        scene.add(Node::light(Light::directional(Rgb::WHITE, 1., vec3(3., 4., 5.))));
        let renderer = Renderer::new(WIDTH as u32, HEIGHT as u32).tone_mapping(ToneMapping::Linear);
        eprintln!("Orbit 3D GPU: {}", renderer.uses_gpu());
        Self { scene, slider, renderer }
    }
}

impl std::fmt::Debug for FilmVideo {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Orbit")
    }
}

impl Video for FilmVideo {
    const FPS: usize = 30;
    const WIDTH: usize = WIDTH;
    const HEIGHT: usize = HEIGHT;

    fn duration(&self) -> Duration<'_> {
        Duration::Frames(150)
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::none()
    }

    fn render_frame<'a>(&'a self, frame: Frame, _: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let progress = frame.index as f32 / 149.;
        let angle = (progress - 0.5) * 1.2;
        let camera = Camera::perspective(36.).at(5. * angle.sin(), 1.4, 5. * angle.cos());
        let mut scene = self.scene.clone();
        scene[self.slider].position = vec3(-1.25 + 2.5 * progress, 0., 1.1);
        let image = self.renderer.render(&scene, &camera);
        fframes::svgr!(
            <svg xmlns="http://www.w3.org/2000/svg" width={WIDTH} height={HEIGHT} viewBox="0 0 1280 720">
                <image href={image.href()} width={WIDTH} height={HEIGHT} />
            </svg>
        )
    }
}
