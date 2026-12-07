use fframes::{AudioMap, Duration, FFramesContext, Frame, Svgr, Video, include_media_dir};
mod orbit_scene;
use orbit_scene::OrbitScene;

include_media_dir!(pub struct FilmMedia, "media");

pub const WIDTH: usize = 1280;
pub const HEIGHT: usize = 720;

pub struct FilmVideo {
    orbit: OrbitScene,
}

impl FilmVideo {
    pub fn new(_: &FilmMedia, _: &str) -> Self {
        Self { orbit: OrbitScene::new(WIDTH as u32, HEIGHT as u32, false) }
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
        let image = self.orbit.render(frame.index as f32 / 149.);
        fframes::svgr!(
            <svg xmlns="http://www.w3.org/2000/svg" width={WIDTH} height={HEIGHT} viewBox="0 0 1280 720">
                <image href={image.href()} width={WIDTH} height={HEIGHT} />
            </svg>
        )
    }
}
