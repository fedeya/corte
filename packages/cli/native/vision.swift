// corte's eyes on macOS: Apple's Vision framework, on this machine, nothing uploaded. corte runs
// this file with `swift`, which compiles it on the fly.
//
//   vision cutout <in> <out.png> [--crop]   lifts the subjects out of a picture onto transparency
//   vision faces <in>                       finds the faces and their landmarks
//
// It prints one JSON object on stdout, and exits with 3 when it finds no subject. Coordinates are
// pixels of the picture as it is seen (orientation applied), with y going down.
import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

/** Says what went wrong on a line of its own, which corte shows, and stops. */
func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data(("vision: " + message + "\n").utf8))
  exit(1)
}

func emit(_ object: [String: Any]) throws {
  let data = try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
}

let sRGB = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

/** The picture as it is seen, its origin at zero, and its pixels as straight RGBA from 0 to 1. */
struct Picture {
  let image: CIImage
  let width: Int
  let height: Int
  let rgba: [Float]

  init(_ path: String) {
    guard var image = CIImage(contentsOf: URL(fileURLWithPath: path), options: [.applyOrientationProperty: true]) else {
      fail("Cannot read the picture \(path)")
    }
    image = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
    self.image = image
    width = Int(image.extent.width)
    height = Int(image.extent.height)
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    CIContext().render(image, toBitmap: &bytes, rowBytes: width * 4, bounds: image.extent, format: .RGBA8, colorSpace: sRGB)
    // Core Image renders premultiplied: straighten what isn't opaque.
    var rgba = [Float](repeating: 0, count: bytes.count)
    for pixel in 0..<(width * height) {
      let alpha = Float(bytes[pixel * 4 + 3]) / 255
      for channel in 0..<3 {
        rgba[pixel * 4 + channel] = alpha > 0 ? min(1, Float(bytes[pixel * 4 + channel]) / 255 / alpha) : 0
      }
      rgba[pixel * 4 + 3] = alpha
    }
    self.rgba = rgba
  }
}

/** A box blur of each plane, three times over: close to a Gaussian, at a cost that ignores the radius. */
func blur(_ planes: inout [[Float]], width: Int, height: Int, radius: Int) {
  var line = [Float](repeating: 0, count: max(width, height))
  for index in planes.indices {
    for _ in 0..<3 {
      planes[index].withUnsafeMutableBufferPointer { plane in
        for (count, stride, lines, step) in [(width, 1, height, width), (height, width, width, 1)] {
          for start in 0..<lines {
            let origin = start * step
            var sum: Float = 0
            for offset in -radius...radius { sum += plane[origin + min(max(offset, 0), count - 1) * stride] }
            for position in 0..<count {
              line[position] = sum / Float(2 * radius + 1)
              let leaving = min(max(position - radius, 0), count - 1)
              let entering = min(max(position + radius + 1, 0), count - 1)
              sum += plane[origin + entering * stride] - plane[origin + leaving * stride]
            }
            for position in 0..<count { plane[origin + position * stride] = line[position] }
          }
        }
      }
    }
  }
}

/**
 * The subject's own colors and coverage, without the background in its edge. A picture is
 * I = αF + (1 − α)B. B comes from a blur of the pixels around that Vision left out, F from a blur
 * of the subject's solid inside, bled outwards. Vision's mask runs a little wide, so in its soft
 * edge α is lowered where the color shows only background, and F is then solved for.
 */
func decontaminate(_ picture: Picture, alpha vision: [Float]) -> [Float] {
  let (width, height) = (picture.width, picture.height)
  let count = width * height
  let reach = max(4, max(width, height) / 80)
  var behind = [[Float]](repeating: [Float](repeating: 0, count: count), count: 4)
  var bled = [[Float]](repeating: [Float](repeating: 0, count: count), count: 4)
  for pixel in 0..<count {
    let a = vision[pixel]
    let inside = min(1, max(0, (a - 0.8) / 0.2))
    for channel in 0..<3 {
      behind[channel][pixel] = picture.rgba[pixel * 4 + channel] * (1 - a)
      bled[channel][pixel] = picture.rgba[pixel * 4 + channel] * inside
    }
    behind[3][pixel] = 1 - a
    bled[3][pixel] = inside
  }
  blur(&behind, width: width, height: height, radius: reach)
  blur(&bled, width: width, height: height, radius: max(2, reach / 3))
  for pixel in 0..<count {
    for channel in 0..<3 {
      let seen = picture.rgba[pixel * 4 + channel]
      behind[channel][pixel] = behind[3][pixel] > 1e-4 ? behind[channel][pixel] / behind[3][pixel] : seen
      bled[channel][pixel] = bled[3][pixel] > 1e-4 ? bled[channel][pixel] / bled[3][pixel] : seen
    }
  }
  // How much to lower α: only in the soft edge, only where the pixel's color lies on the line from
  // B to F and the two are far enough apart to read, and smoothed so no single pixel stands out.
  var lower = [[Float]](repeating: [Float](repeating: 0, count: count), count: 1)
  for pixel in 0..<count where vision[pixel] > 0 && vision[pixel] < 0.9 {
    let seen = (0..<3).map { picture.rgba[pixel * 4 + $0] }
    let span = (0..<3).map { bled[$0][pixel] - behind[$0][pixel] }
    let length = (span[0] * span[0] + span[1] * span[1] + span[2] * span[2]).squareRoot()
    guard length > 0.08 else { continue }
    let along = min(1, max(0, (0..<3).reduce(Float(0)) { $0 + (seen[$1] - behind[$1][pixel]) * span[$1] } / (length * length)))
    let off = (0..<3).reduce(Float(0)) { total, channel in
      let miss = seen[channel] - (behind[channel][pixel] + along * span[channel])
      return total + miss * miss
    }.squareRoot()
    let confident = min(1, (length - 0.08) / 0.15) * max(0, 1 - off / 0.08)
    lower[0][pixel] = confident * max(0, vision[pixel] - along)
  }
  blur(&lower, width: width, height: height, radius: 1)
  var out = [Float](repeating: 0, count: count * 4)
  for pixel in 0..<count {
    let vision = vision[pixel]
    let a = vision >= 0.95 ? vision : max(0, vision - lower[0][pixel])
    // The color seen where the subject is nearly whole, its inside's color bled outwards where it
    // isn't: the background never shows through the edge.
    let seen = min(1, max(0, (a - 0.5) / 0.5))
    let keep = seen * seen * (3 - 2 * seen)
    for channel in 0..<3 {
      out[pixel * 4 + channel] = bled[channel][pixel] + (picture.rgba[pixel * 4 + channel] - bled[channel][pixel]) * keep
    }
    out[pixel * 4 + 3] = a
  }
  return out
}

/** Writes straight RGBA as a PNG, trimmed to `crop` when given. */
func writePNG(_ rgba: [Float], width: Int, height: Int, crop: CGRect?, to path: String) {
  let area = crop ?? CGRect(x: 0, y: 0, width: width, height: height)
  let (left, top, cropWidth, cropHeight) = (Int(area.minX), Int(area.minY), Int(area.width), Int(area.height))
  var bytes = [UInt8](repeating: 0, count: cropWidth * cropHeight * 4)
  for y in 0..<cropHeight {
    for x in 0..<cropWidth {
      let from = ((top + y) * width + left + x) * 4
      let to = (y * cropWidth + x) * 4
      for channel in 0..<4 { bytes[to + channel] = UInt8((min(1, max(0, rgba[from + channel])) * 255).rounded()) }
    }
  }
  let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue)
  guard let provider = CGDataProvider(data: Data(bytes) as CFData),
        let image = CGImage(width: cropWidth, height: cropHeight, bitsPerComponent: 8, bitsPerPixel: 32,
                            bytesPerRow: cropWidth * 4, space: sRGB, bitmapInfo: info, provider: provider,
                            decode: nil, shouldInterpolate: false, intent: .defaultIntent),
        let destination = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, UTType.png.identifier as CFString, 1, nil)
  else { fail("Cannot write \(path)") }
  CGImageDestinationAddImage(destination, image, nil)
  if !CGImageDestinationFinalize(destination) { fail("Cannot write \(path)") }
}

func cutout(_ input: String, _ output: String, crop: Bool) throws {
  let picture = Picture(input)
  let handler = VNImageRequestHandler(ciImage: picture.image, options: [:])
  let request = VNGenerateForegroundInstanceMaskRequest()
  try handler.perform([request])
  guard let result = request.results?.first, !result.allInstances.isEmpty else {
    try emit(["width": picture.width, "height": picture.height, "subjects": 0])
    exit(3)
  }
  let mask = try result.generateScaledMaskForImage(forInstances: result.allInstances, from: handler)
  CVPixelBufferLockBaseAddress(mask, .readOnly)
  defer { CVPixelBufferUnlockBaseAddress(mask, .readOnly) }
  guard CVPixelBufferGetPixelFormatType(mask) == kCVPixelFormatType_OneComponent32Float,
        CVPixelBufferGetWidth(mask) == picture.width, CVPixelBufferGetHeight(mask) == picture.height,
        let base = CVPixelBufferGetBaseAddress(mask)
  else { fail("Vision's mask doesn't match the picture") }
  let stride = CVPixelBufferGetBytesPerRow(mask)
  var alpha = [Float](repeating: 0, count: picture.width * picture.height)
  var (minX, minY, maxX, maxY) = (picture.width, picture.height, -1, -1)
  for y in 0..<picture.height {
    let row = base.advanced(by: y * stride).assumingMemoryBound(to: Float32.self)
    for x in 0..<picture.width {
      let a = min(1, max(0, row[x]))
      alpha[y * picture.width + x] = a
      if a > 0.5 { (minX, minY, maxX, maxY) = (min(minX, x), min(minY, y), max(maxX, x), max(maxY, y)) }
    }
  }
  guard maxX >= minX else {
    try emit(["width": picture.width, "height": picture.height, "subjects": 0])
    exit(3)
  }
  let box = CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)
  // A margin for the soft edge, which reaches past where the subject is more than half there.
  let margin = 4
  let trimmed = box.insetBy(dx: -CGFloat(margin), dy: -CGFloat(margin))
    .intersection(CGRect(x: 0, y: 0, width: picture.width, height: picture.height))
  writePNG(decontaminate(picture, alpha: alpha), width: picture.width, height: picture.height, crop: crop ? trimmed : nil, to: output)
  let written = crop ? trimmed : CGRect(x: 0, y: 0, width: picture.width, height: picture.height)
  try emit([
    "width": picture.width, "height": picture.height, "subjects": result.allInstances.count,
    "box": ["x": Int(box.minX), "y": Int(box.minY), "width": Int(box.width), "height": Int(box.height)],
    "output": ["x": Int(written.minX), "y": Int(written.minY), "width": Int(written.width), "height": Int(written.height)],
  ])
}

/** The faces in a picture: each one's box, turn and confidence, and the points of its features. */
func faces(_ input: String) throws {
  let picture = Picture(input)
  let (width, height) = (picture.width, picture.height)
  let handler = VNImageRequestHandler(ciImage: picture.image, options: [:])
  let request = VNDetectFaceLandmarksRequest()
  try handler.perform([request])
  let size = CGSize(width: width, height: height)
  func points(_ region: VNFaceLandmarkRegion2D?) -> [[Double]] {
    guard let region else { return [] }
    return region.pointsInImage(imageSize: size).map { [Double($0.x), Double(height) - Double($0.y)] }
  }
  let found: [[String: Any]] = (request.results ?? []).map { face in
    let box = face.boundingBox
    var entry: [String: Any] = [
      "box": [
        "x": box.minX * Double(width), "y": (1 - box.maxY) * Double(height),
        "width": box.width * Double(width), "height": box.height * Double(height),
      ],
      "confidence": Double(face.confidence),
      "roll": face.roll?.doubleValue ?? 0,
      "yaw": face.yaw?.doubleValue ?? 0,
      "pitch": face.pitch?.doubleValue ?? 0,
      "landmarks": [String: [[Double]]](),
    ]
    if let l = face.landmarks {
      entry["landmarks"] = [
        "faceContour": points(l.faceContour), "leftEye": points(l.leftEye), "rightEye": points(l.rightEye),
        "leftEyebrow": points(l.leftEyebrow), "rightEyebrow": points(l.rightEyebrow),
        "leftPupil": points(l.leftPupil), "rightPupil": points(l.rightPupil),
        "nose": points(l.nose), "noseCrest": points(l.noseCrest), "medianLine": points(l.medianLine),
        "outerLips": points(l.outerLips), "innerLips": points(l.innerLips),
      ]
    }
    return entry
  }
  try emit(["width": width, "height": height, "faces": found])
}

let args = Array(CommandLine.arguments.dropFirst())
do {
  switch args.first {
  case "cutout" where args.count >= 3:
    try cutout(args[1], args[2], crop: args.dropFirst(3).contains("--crop"))
  case "faces" where args.count >= 2:
    try faces(args[1])
  default:
    fail("usage: vision cutout <in> <out.png> [--crop] | vision faces <in>")
  }
} catch {
  fail("Vision failed: \(error.localizedDescription)")
}
