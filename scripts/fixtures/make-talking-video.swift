// Makes scripts/fixtures/talking.mp4: a 9:16 H.264/AAC video whose frames show the second they are at, over
// speech from macOS `say` (convert it to AAC first: afconvert -f m4af -d aac speech.aiff speech.m4a). Used by the fake Apify server so a local conversion transcribes and storyboards real media.
// Usage: swift scripts/fixtures/make-talking-video.swift speech.m4a "$PWD/scripts/fixtures/talking.mp4"
import AVFoundation
import CoreGraphics
import CoreText
import Foundation

let args = CommandLine.arguments
guard args.count == 3 else { fatalError("usage: make-talking-video.swift <speech.m4a> <out.mp4>") }
let speech = AVURLAsset(url: URL(fileURLWithPath: args[1]))
let out = URL(fileURLWithPath: args[2])
let silent = FileManager.default.temporaryDirectory.appendingPathComponent("silent-\(UUID()).mp4")

let width = 360, height = 640, fps: Int32 = 10
let seconds = Int(ceil(try await speech.load(.duration).seconds))

let writer = try AVAssetWriter(outputURL: silent, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB, kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
])
writer.add(input)
writer.startWriting()
writer.startSession(atSourceTime: .zero)

func frame(second: Int) -> CVPixelBuffer {
  var buffer: CVPixelBuffer?
  CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32ARGB, nil, &buffer)
  let pixels = buffer!
  CVPixelBufferLockBaseAddress(pixels, [])
  let context = CGContext(
    data: CVPixelBufferGetBaseAddress(pixels), width: width, height: height, bitsPerComponent: 8,
    bytesPerRow: CVPixelBufferGetBytesPerRow(pixels), space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
  // A different hue each second, so every storyboard cell is told apart at a glance.
  let hue = CGFloat(second % 12) / 12
  context.setFillColor(CGColor(red: 0.3 + 0.5 * hue, green: 0.45, blue: 0.9 - 0.5 * hue, alpha: 1))
  context.fill(CGRect(x: 0, y: 0, width: width, height: height))
  let label = String(format: "0:%02d", second) as CFString
  let font = CTFontCreateWithName("Helvetica-Bold" as CFString, 96, nil)
  let text = CFAttributedStringCreate(nil, label, [kCTFontAttributeName: font, kCTForegroundColorAttributeName: CGColor(gray: 1, alpha: 1)] as CFDictionary)!
  let line = CTLineCreateWithAttributedString(text)
  let bounds = CTLineGetBoundsWithOptions(line, .useOpticalBounds)
  context.textPosition = CGPoint(x: (CGFloat(width) - bounds.width) / 2, y: (CGFloat(height) - bounds.height) / 2)
  CTLineDraw(line, context)
  CVPixelBufferUnlockBaseAddress(pixels, [])
  return pixels
}

for n in 0..<(seconds * Int(fps)) {
  while !input.isReadyForMoreMediaData { usleep(1000) }
  adaptor.append(frame(second: n / Int(fps)), withPresentationTime: CMTime(value: CMTimeValue(n), timescale: fps))
}
input.markAsFinished()
await writer.finishWriting()

let composition = AVMutableComposition()
// Keep the asset alive: a track whose asset is gone can't be inserted.
let silentAsset = AVURLAsset(url: silent)
let video = try await silentAsset.loadTracks(withMediaType: .video)[0]
let audio = try await speech.loadTracks(withMediaType: .audio)[0]
let range = try await video.load(.timeRange)
try composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!.insertTimeRange(range, of: video, at: .zero)
try composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
  .insertTimeRange(CMTimeRange(start: .zero, duration: try await speech.load(.duration)), of: audio, at: .zero)

try? FileManager.default.removeItem(at: out)
let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetMediumQuality)!
try await export.export(to: out, as: .mp4)
try? FileManager.default.removeItem(at: silent)
print("Wrote \(out.path): \(seconds) s")
