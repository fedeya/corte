import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

if CommandLine.arguments.count == 5 && CommandLine.arguments[1] == "--card" {
    let args = CommandLine.arguments
    guard let rgb = UInt32(args[3], radix: 16),
          let cs = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: 640, height: 360, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: cs, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
          let destination = CGImageDestinationCreateWithURL(
              URL(fileURLWithPath: args[4]) as CFURL, UTType.png.identifier as CFString, 1, nil
          ) else { throw CocoaError(.fileWriteUnknown) }
    context.setFillColor(red: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                         blue: CGFloat(rgb & 255) / 255, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: 640, height: 360))
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: args[2], attributes: [
        NSAttributedString.Key(kCTFontAttributeName as String): CTFontCreateWithName("Menlo" as CFString, 44, nil),
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 1, alpha: 1),
    ]))
    let width = CTLineGetTypographicBounds(line, nil, nil, nil)
    context.textPosition = CGPoint(x: (640 - width) / 2, y: 60)
    CTLineDraw(line, context)
    guard let image = context.makeImage() else { throw CocoaError(.fileWriteUnknown) }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
    exit(0)
}

for path in CommandLine.arguments.dropFirst() {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    let handler = VNImageRequestHandler(url: URL(fileURLWithPath: path), options: [:])
    try handler.perform([request])
    let texts = (request.results ?? []).compactMap { observation -> [String: Any]? in
        guard let text = observation.topCandidates(1).first?.string else { return nil }
        let box = observation.boundingBox
        return ["text": text, "x": box.minX, "y": 1 - box.maxY, "right": box.maxX, "bottom": 1 - box.minY]
    }
    let data = try JSONSerialization.data(withJSONObject: texts)
    print(String(decoding: data, as: UTF8.self))
}
