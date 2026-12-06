use fframes::{AudioMap, Duration, FFramesContext, Frame, Svgr, Video, include_media_dir};

include_media_dir!(pub struct FilmMedia, "media");

pub const WIDTH: usize = 1920;
pub const HEIGHT: usize = 1080;
const INK: &str = "#10242B";
const SLATE: &str = "#203944";
const PAPER: &str = "#F2E5CB";
const MINT: &str = "#4CE0B3";
const GRID: &str = "#365460";

#[derive(Debug)]
pub struct FilmVideo {
    accent: String,
}

impl FilmVideo {
    pub fn new(_: &FilmMedia, _: &str) -> Self {
        Self { accent: "#EF8354".to_owned() }
    }
}

type Rectangle<'a> = (usize, usize, usize, usize, &'a str);

fn ease(frames: isize, span: f64) -> f64 {
    let progress = (frames as f64 / span).clamp(0., 1.);
    1. - (1. - progress).powi(3)
}

fn rectangles(frame: usize, accent: &str) -> Vec<Rectangle<'_>> {
    if frame < 120 {
        let offset = (160. * ease(frame as isize, 30.)).round() as usize;
        return vec![
            (0, 0, WIDTH, HEIGHT, INK),
            (140 + offset, 250, 1020, 46, PAPER),
            (140, 420, (560. * ease(frame as isize - 10, 24.)).round() as usize, 24, MINT),
            (1450, 240, 176, 176, accent),
            (1486, 276, 104, 104, INK),
            (140, 840, (1640. * frame as f64 / 119.).round() as usize, 3, GRID),
        ];
    }
    if frame < 240 {
        let mut boxes = vec![(0, 0, WIDTH, HEIGHT, SLATE)];
        boxes.extend((0..9).map(|index| (240, 240 + 77 * index, 1440, 2, GRID)));
        boxes.extend([(164., PAPER), (332., MINT), (460., accent)].into_iter().enumerate().map(
            |(index, (peak, fill))| {
                let height = (peak * ease(frame as isize - 120 - 8 * index as isize, 40.)).round() as usize;
                (432 + 390 * index, 856 - height, 220, height, fill)
            },
        ));
        return boxes;
    }
    let wipe = (WIDTH as f64 * ease(frame as isize - 240, 20.)).round() as usize;
    vec![
        (0, 0, WIDTH, HEIGHT, INK),
        (0, 0, wipe, HEIGHT, PAPER),
        (240, 425, if frame >= 260 { 1440 } else { 0 }, 125, INK),
        (240, 580, if frame >= 260 { 520 } else { 0 }, 32, accent),
    ]
}

impl Video for FilmVideo {
    const FPS: usize = 30;
    const WIDTH: usize = WIDTH;
    const HEIGHT: usize = HEIGHT;

    fn duration(&self) -> Duration<'_> {
        Duration::Frames(360)
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::none()
    }

    fn render_frame<'a>(&'a self, frame: Frame, _: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let nodes = rectangles(frame.index, &self.accent)
            .into_iter()
            .filter(|&(_, _, width, height, _)| width > 0 && height > 0)
            .map(|(x, y, width, height, fill)| {
                fframes::svgr!(<rect x={x} y={y} width={width} height={height} fill={fill} />)
            })
            .collect::<Vec<_>>();
        fframes::svgr!(
            <svg xmlns="http://www.w3.org/2000/svg" width={WIDTH} height={HEIGHT} viewBox="0 0 1920 1080">
                {nodes}
            </svg>
        )
    }
}
