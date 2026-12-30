import ImageIO
import UIKit

/// Turns what an app shares (a file, its bytes or a picture in memory) into a JPEG every web view can show.
enum SharedPicture {
    /// Enough to read a long screenshot, and little enough for the memory an extension gets.
    private static let maxPixels = 8_000_000.0
    private static let quality = 0.8

    static func jpeg(from item: NSSecureCoding?) -> Data? {
        if let picture = item as? UIImage {
            return picture.jpegData(compressionQuality: quality)
        }
        guard let source = imageSource(of: item),
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Double,
            let height = properties[kCGImagePropertyPixelHeight] as? Double
        else { return nil }
        let scale = min(1, (maxPixels / (width * height)).squareRoot())
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(width, height) * scale,
        ]
        guard let picture = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: picture).jpegData(compressionQuality: quality)
    }

    private static func imageSource(of item: NSSecureCoding?) -> CGImageSource? {
        if let file = item as? URL {
            return CGImageSourceCreateWithURL(file as CFURL, nil)
        }
        if let bytes = item as? Data {
            return CGImageSourceCreateWithData(bytes as CFData, nil)
        }
        return nil
    }
}
