import Foundation
import ImageIO
import Vision

struct OcrLine: Encodable {
    let text: String
    let confidence: Float
    let box: [Double]
}

struct OcrPage: Encodable {
    let width: Int
    let height: Int
    let lines: [OcrLine]
}

enum OcrError: Error {
    case invalid(String)
}

func cropArgument() throws -> [Int]? {
    let args = Array(CommandLine.arguments.dropFirst())
    if args.isEmpty { return nil }
    guard args.count == 2, args[0] == "--crop" else {
        throw OcrError.invalid("Expected --crop x,y,w,h.")
    }
    let parts = args[1].split(separator: ",", omittingEmptySubsequences: false)
    let values = parts.compactMap { Int($0) }
    guard values.count == 4, parts.count == 4,
          values[0] >= 0, values[1] >= 0, values[2] > 0, values[3] > 0 else {
        throw OcrError.invalid("Invalid crop.")
    }
    return values
}

func readImage() throws -> CGImage {
    var data = Data()
    while let chunk = try FileHandle.standardInput.read(upToCount: 65536), !chunk.isEmpty {
        guard data.count + chunk.count <= 32 * 1024 * 1024 else {
            throw OcrError.invalid("Image exceeds 32 MiB.")
        }
        data.append(chunk)
    }
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let type = CGImageSourceGetType(source) as String?,
          ["public.png", "public.jpeg"].contains(type),
          CGImageSourceGetCount(source) == 1,
          let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = properties[kCGImagePropertyPixelWidth] as? Int,
          let height = properties[kCGImagePropertyPixelHeight] as? Int,
          width > 0, height > 0, width <= 16384, height <= 16384,
          width * height <= 40_000_000,
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        throw OcrError.invalid("Expected one PNG or JPEG image (at most 40 MP).")
    }
    return image
}

func recognize() throws -> OcrPage {
    let crop = try cropArgument()
    let original = try readImage()
    var image = original
    var x = 0
    var y = 0
    if let crop {
        x = crop[0]
        y = crop[1]
        // Subtraction avoids overflow from adversarial integer arguments.
        guard x < original.width, y < original.height,
              crop[2] <= original.width - x, crop[3] <= original.height - y,
              let cropped = original.cropping(to: CGRect(x: x, y: y, width: crop[2], height: crop[3])) else {
            throw OcrError.invalid("Crop is outside the image.")
        }
        image = cropped
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = true
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    let width = Double(image.width)
    let height = Double(image.height)
    let lines = (request.results ?? []).compactMap { observation -> OcrLine? in
        guard let candidate = observation.topCandidates(1).first else { return nil }
        let box = observation.boundingBox
        return OcrLine(text: candidate.string, confidence: candidate.confidence, box: [
            Double(x) + max(0, min(width, box.minX * width)),
            Double(y) + max(0, min(height, (1 - box.maxY) * height)),
            Double(x) + max(0, min(width, box.maxX * width)),
            Double(y) + max(0, min(height, (1 - box.minY) * height)),
        ])
    }.sorted {
        if $0.box[1] != $1.box[1] { return $0.box[1] < $1.box[1] }
        return $0.box[0] < $1.box[0]
    }
    return OcrPage(width: original.width, height: original.height, lines: lines)
}

do {
    let page = try recognize()
    var json = try JSONEncoder().encode(page)
    json.append(10)
    FileHandle.standardOutput.write(json)
} catch {
    let message: String
    if case OcrError.invalid(let reason) = error { message = reason }
    else { message = "OCR failed." }
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(2)
}
