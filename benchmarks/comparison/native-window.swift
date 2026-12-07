import AppKit
import CoreGraphics
import Darwin
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

@main
struct NativeWindow {
    @MainActor
    static func main() async throws {
        let args = CommandLine.arguments
        guard args.count == 4, let pid = Int32(args[1]), let rgb = UInt32(args[2], radix: 16) else {
            throw CocoaError(.fileReadInvalidFileName)
        }
        _ = NSApplication.shared
        guard CGPreflightScreenCaptureAccess() else {
            throw CocoaError(.fileReadNoPermission, userInfo: [NSLocalizedDescriptionKey: "Window capture permission is unavailable"])
        }
        let accent = [Int(rgb >> 16), Int((rgb >> 8) & 255), Int(rgb & 255)]
        let stop = DispatchTime.now().uptimeNanoseconds + 12_000_000_000
        var filter: SCContentFilter?
        let config = SCStreamConfiguration()
        config.showsCursor = false
        config.width = 960
        config.height = 540
        while DispatchTime.now().uptimeNanoseconds < stop {
            if filter == nil {
                let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
                if let window = content.windows
                    .filter({ $0.owningApplication?.processID == pid && $0.frame.width > 200 && $0.frame.height > 150 })
                    .max(by: { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }) {
                    filter = SCContentFilter(desktopIndependentWindow: window)
                    config.height = Int(960 * window.frame.height / window.frame.width)
                }
            }
            if let filter, let image = try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) {
                let capturedAt = clock_gettime_nsec_np(CLOCK_MONOTONIC)
                if matches(image, accent: accent) {
                    let destination = CGImageDestinationCreateWithURL(
                        URL(fileURLWithPath: args[3]) as CFURL, UTType.png.identifier as CFString, 1, nil
                    )!
                    CGImageDestinationAddImage(destination, image, nil)
                    guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
                    print(capturedAt)
                    return
                }
            }
            try await Task.sleep(for: .milliseconds(30))
        }
        throw CocoaError(.fileReadUnknown, userInfo: [NSLocalizedDescriptionKey: "Timed out waiting for the expected accent and chart in the native window"])
    }

    static func matches(_ image: CGImage, accent: [Int]) -> Bool {
        let width = 480
        let height = 270
        guard let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ), let storage = context.data else { return false }
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        let pixels = storage.assumingMemoryBound(to: UInt8.self)
        func count(_ r: Int, _ g: Int, _ b: Int) -> Int {
            stride(from: 0, to: width * height * 4, by: 16).reduce(0) { sum, i in
                sum + (abs(Int(pixels[i]) - r) <= 12 && abs(Int(pixels[i + 1]) - g) <= 12
                       && abs(Int(pixels[i + 2]) - b) <= 12 ? 1 : 0)
            }
        }
        return count(32, 57, 68) > 600 && count(76, 224, 179) > 50
            && count(accent[0], accent[1], accent[2]) > 50
    }
}
