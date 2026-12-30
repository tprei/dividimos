import Foundation

/// The folder the share extension and the app have in common. A shared image waits there until the app takes it.
enum SharedImageInbox {
    private static let appGroup = "group.ai.dividimos.app"

    private static var folder: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
            .appendingPathComponent("SharedImage", isDirectory: true)
    }

    /// Replaces an earlier image that nobody opened. The file's name says when this one came, because Apple asks apps
    /// to justify reading the dates of a file.
    static func leave(_ jpeg: Data) -> Bool {
        guard let folder else { return false }
        let name = "\(Int(Date().timeIntervalSince1970 * 1000)).jpg"
        do {
            try? FileManager.default.removeItem(at: folder)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try jpeg.write(to: folder.appendingPathComponent(name), options: [.atomic, .completeFileProtection])
            return true
        } catch {
            return false
        }
    }

    /// Hands the image over and leaves nothing behind.
    static func take() -> (jpeg: Data, sharedAt: Int)? {
        guard let folder,
            let images = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil),
            let image = images.first,
            let sharedAt = Int(image.deletingPathExtension().lastPathComponent),
            let jpeg = try? Data(contentsOf: image)
        else { return nil }
        try? FileManager.default.removeItem(at: folder)
        return (jpeg, sharedAt)
    }
}
