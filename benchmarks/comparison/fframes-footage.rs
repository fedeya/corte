use fframes::{
    AudioMap, AudioTimestamp::Second, AudioTrack, Clip, Duration, FFramesContext, Frame, Svgr,
    Video, include_media_dir,
};

include_media_dir!(pub struct FilmMedia, "media");

pub const WIDTH: usize = 640;
pub const HEIGHT: usize = 360;
const FILE: &str = "demo.mp4";
const AT: f32 = 1.0;
const FROM: f32 = 2.0;
const TO: f32 = 6.0;
const END: f32 = AT + TO - FROM;

pub struct FilmVideo {
    clip: Clip<'static>,
}

impl FilmVideo {
    pub fn new(_: &FilmMedia, _: &str) -> Self {
        Self { clip: Clip::new(FILE, f64::from(FROM)..f64::from(TO)).at(AT) }
    }
}

impl std::fmt::Debug for FilmVideo {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Footage")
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
        AudioMap::from([AudioTrack::new(FILE, Second(AT)..Second(END)).offset(FROM)])
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let content = if frame.index < 30 {
            fframes::svgr!(<rect width={WIDTH} height={HEIGHT} fill="#FF0000" />)
        } else if frame.index >= 150 {
            fframes::svgr!(<rect width={WIDTH} height={HEIGHT} fill="#0000FF" />)
        } else {
            self.clip.image(&frame, ctx).map_or_else(Svgr::empty, |image| {
                fframes::svgr!(<image href={image.href()} width={WIDTH} height={HEIGHT} />)
            })
        };
        fframes::svgr!(
            <svg xmlns="http://www.w3.org/2000/svg" width={WIDTH} height={HEIGHT} viewBox="0 0 640 360">
                {content}
            </svg>
        )
    }
}
