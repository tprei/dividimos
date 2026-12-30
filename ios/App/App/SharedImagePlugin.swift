import Capacitor
import UIKit

/// Tells the page about an image another app shared. The share extension left it in a folder both can reach, and it
/// comes from there when the app opens.
final class SharedImagePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "SharedImagePlugin"
    let jsName = "SharedImage"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise),
    ]

    private var waiting: (jpeg: Data, sharedAt: Int)?

    override func load() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(take), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    /// The image goes as text, because WebKit does not let a page from the internet read a file of the app.
    @objc func read(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let waiting = self.waiting else {
                call.resolve([:])
                return
            }
            let uri = "data:image/jpeg;base64,\(waiting.jpeg.base64EncodedString())"
            call.resolve(["uri": uri, "sharedAt": waiting.sharedAt])
        }
    }

    @objc func forget(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.waiting = nil
            call.resolve([:])
        }
    }

    @objc private func take() {
        guard let shared = SharedImageInbox.take() else { return }
        waiting = shared
        notifyListeners("imageShared", data: ["sharedAt": shared.sharedAt], retainUntilConsumed: true)
    }
}
