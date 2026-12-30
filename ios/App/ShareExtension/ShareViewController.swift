import UIKit
import UniformTypeIdentifiers

/// Opens when someone picks Dividimos in the share menu. It leaves the image for the app and opens the app.
///
/// Apple gives a share extension no way to open its own app. The one that works goes through UIApplication, which is
/// marked as unavailable here, so this class is marked the same way. When iOS refuses, the person opens the app and
/// the image is waiting there.
@available(iOSApplicationExtension, unavailable)
final class ShareViewController: UIViewController {
    override func loadView() {
        let spinner = UIActivityIndicatorView(style: .large)
        // The app opens in this yellow too.
        spinner.backgroundColor = UIColor(red: 254 / 255, green: 161 / 255, blue: 1 / 255, alpha: 1)
        spinner.color = UIColor(red: 9 / 255, green: 36 / 255, blue: 63 / 255, alpha: 1)
        spinner.startAnimating()
        view = spinner
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        let image = UTType.image.identifier
        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        let files = items.flatMap { $0.attachments ?? [] }
        guard let file = files.first(where: { $0.hasItemConformingToTypeIdentifier(image) }) else {
            sayItCannotBeRead()
            return
        }
        file.loadItem(forTypeIdentifier: image, options: nil) { item, _ in
            let ready = SharedPicture.jpeg(from: item).map(SharedImageInbox.leave) ?? false
            DispatchQueue.main.async {
                if ready {
                    self.openApp()
                } else {
                    self.sayItCannotBeRead()
                }
            }
        }
    }

    private func openApp() {
        var responder: UIResponder? = self
        while let current = responder, !(current is UIApplication) {
            responder = current.next
        }
        guard let system = responder as? UIApplication, let app = URL(string: "dividimos://share") else {
            askToOpenApp()
            return
        }
        system.open(app, options: [:]) { opened in
            if opened {
                self.finish()
            } else {
                self.askToOpenApp()
            }
        }
    }

    private func askToOpenApp() {
        say("Imagem pronta", "Abra o Dividimos pra continuar.")
    }

    private func sayItCannotBeRead() {
        say("Não deu pra abrir essa imagem", "Tire um print dela e mande o print.")
    }

    private func say(_ title: String, _ message: String) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in self.finish() })
        present(alert, animated: true)
    }

    private func finish() {
        extensionContext?.completeRequest(returningItems: nil)
    }
}
