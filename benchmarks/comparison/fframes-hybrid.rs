use fframes::{
    AudioMap, AudioTimestamp::Second, AudioTrack, Clip, Duration, FFramesContext, Frame, Svgr,
    Video, include_media_dir,
};
mod orbit_scene;
use orbit_scene::OrbitScene;

include_media_dir!(pub struct FilmMedia, "media");

pub const WIDTH: usize = 640;
pub const HEIGHT: usize = 360;
const FILE: &str = "demo.mp4";

pub struct FilmVideo {
    clip: Clip<'static>,
    orbit: OrbitScene,
}

impl FilmVideo {
    pub fn new(_: &FilmMedia, _: &str) -> Self {
        Self { clip: Clip::new(FILE, 2.0..6.0).at(1.0), orbit: OrbitScene::new(320, 180, true) }
    }
}

impl std::fmt::Debug for FilmVideo {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Hybrid")
    }
}

impl Video for FilmVideo {
    const FPS: usize = 30;
    const WIDTH: usize = WIDTH;
    const HEIGHT: usize = HEIGHT;

    fn duration(&self) -> Duration<'_> {
        Duration::Frames(180)
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::from([AudioTrack::new(FILE, Second(1.)..Second(5.)).offset(2.)])
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let content = match frame.index {
            0..30 => fframes::svgr!(<rect width={WIDTH} height={HEIGHT} fill="#FF0000" />),
            150.. => fframes::svgr!(<rect width={WIDTH} height={HEIGHT} fill="#0000FF" />),
            _ => {
                let footage = self.clip.image(&frame, ctx);
                let orbit = self.orbit.render((frame.index - 30) as f32 / 119.);
                let caption = match frame.index {
                    45..90 => Some("SOURCE AUDIO"),
                    90..135 => Some("EDITABLE ORBIT"),
                    _ => None,
                };
                fframes::svgr!(<g>
                    {footage.map(|image| fframes::svgr!(<image href={image.href()} width={WIDTH} height={HEIGHT} />))}
                    <image href={orbit.href()} x="160" y="30" width="320" height="180" />
                    {caption.map(|text| fframes::svgr!(<g>
                        <rect x="124" y="320" width="392" height="32" fill="#151922" />
                        <text x="320" y="343" text-anchor="middle" font-size="20" font-family="JetBrains Mono" fill="#FFFFFF">{text}</text>
                    </g>))}
                </g>)
            }
        };
        fframes::svgr!(
            <svg xmlns="http://www.w3.org/2000/svg" width={WIDTH} height={HEIGHT} viewBox="0 0 640 360">
                {content}
            </svg>
        )
    }
}
