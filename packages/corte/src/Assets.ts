import * as Core from "@corte/core/Assets"
import { provider } from "../internal/fonts.ts"

export {
  AssetError,
  AssetKind,
  AssetNameTakenError,
  Assets,
  AssetUnreadableError,
  CacheUnwritableError,
  type DecodedSound,
  type DecodedVideo,
  FaceNotFoundError,
  FfmpegUnavailableError,
  font,
  type Font,
  FontDownloadError,
  FontFile,
  type FontOptions,
  image,
  type Image,
  ImageFile,
  ImageInfo,
  type ImageType,
  info,
  InvalidAssetNameError,
  isFontFile,
  isImageFile,
  isSoundFile,
  isVectorImage,
  isVideoFile,
  type Loaded,
  type LoadError,
  type LoadRequirements,
  NoFontsError,
  NoFramesError,
  NoSoundError,
  NotAFileError,
  NotAFontError,
  NotAFrameRateError,
  NotAnImageError,
  type Options,
  type RasterImage,
  type RasterType,
  SameFaceError,
  type Samples,
  sound,
  SoundDecodeError,
  type SoundFile,
  UndeclaredAssetError,
  UnsupportedSvgError,
  type VectorImage,
  video,
  VideoDecodeError,
  VideoFile,
  type VideoFormat,
  type VideoFrame,
  VideoInfo,
  VideoUnreadableError,
} from "@corte/core/Assets"

/**
 * Reads the declared fonts, in fallback order (the default first): their files, downloading Google
 * faces into corte's cache, their faces and their metrics. One name is one face: the same font
 * declared twice loads once, and another under its name fails. Two names can't hold the same face:
 * renderers couldn't tell them apart. A film that declares none gets Google's Inter; when it can't
 * be downloaded, the film loads without a font, and only text fails, where it's drawn.
 *
 * @category loading
 */
export const fonts: ReturnType<typeof Core.fonts> = Core.fonts(provider)

/**
 * Reads the fonts and images, probes the videos and decodes the sounds, for a film drawn at
 * `format`.
 *
 * @category loading
 */
export const load: ReturnType<typeof Core.load> = Core.load(provider)

/**
 * Loads assets as the `Assets` service, for the life of the layer.
 *
 * @category layers
 */
export const layer: ReturnType<typeof Core.layer> = Core.layer(provider)
