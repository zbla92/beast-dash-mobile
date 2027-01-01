internal import AVFoundation
internal import Foundation
internal import NitroModules
internal import PhotosUI
internal import UIKit
internal import UniformTypeIdentifiers

@MainActor
enum MediaPickers {
  private static var delegate: AnyObject?

  static func photos() async throws -> [PickedFile] {
    let presenter = try presenter()
    let results: [PHPickerResult] = await withCheckedContinuation { continuation in
      var configuration = PHPickerConfiguration()
      configuration.filter = .any(of: [.images, .videos])
      configuration.selectionLimit = 10
      let picker = PHPickerViewController(configuration: configuration)
      let handler = PhotoPickerDelegate { results in
        delegate = nil
        continuation.resume(returning: results)
      }
      delegate = handler
      picker.delegate = handler
      presenter.present(picker, animated: true)
    }
    var files: [PickedFile] = []
    for result in results { files.append(try await load(result.itemProvider)) }
    return files
  }

  static func camera() async throws -> [PickedFile] {
    guard UIImagePickerController.isSourceTypeAvailable(.camera) else { throw RuntimeError("This device has no camera") }
    guard await AVCaptureDevice.requestAccess(for: .video) else { throw RuntimeError("Camera not allowed") }
    let presenter = try presenter()
    let image: UIImage? = await withCheckedContinuation { continuation in
      let picker = UIImagePickerController()
      picker.sourceType = .camera
      let handler = CameraDelegate { image in
        delegate = nil
        continuation.resume(returning: image)
      }
      delegate = handler
      picker.delegate = handler
      presenter.present(picker, animated: true)
    }
    guard let data = image?.jpegData(compressionQuality: 1) else { return [] }
    let original = FileManager.default.temporaryDirectory.appendingPathComponent("photo-\(UUID().uuidString).jpg")
    try data.write(to: original)
    defer { try? FileManager.default.removeItem(at: original) }
    return [try MediaFiles.keep(original, name: "photo.jpg")]
  }

  static func documents() async throws -> [PickedFile] {
    let presenter = try presenter()
    let urls: [URL] = await withCheckedContinuation { continuation in
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
      picker.allowsMultipleSelection = true
      let handler = DocumentPickerDelegate { urls in
        delegate = nil
        continuation.resume(returning: urls)
      }
      delegate = handler
      picker.delegate = handler
      presenter.present(picker, animated: true)
    }
    return try urls.map { url in
      defer { try? FileManager.default.removeItem(at: url) }
      return try MediaFiles.keep(url, name: url.lastPathComponent)
    }
  }

  static func presenter() throws -> UIViewController {
    let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    var top = window?.rootViewController
    while let presented = top?.presentedViewController, !presented.isBeingDismissed { top = presented }
    guard let top, delegate == nil else { throw RuntimeError("The picker cannot be opened now") }
    top.view.window?.endEditing(true)
    return top
  }

  private static func load(_ provider: NSItemProvider) async throws -> PickedFile {
    let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
    let type = types.first { $0.conforms(to: .image) } ?? types.first { $0.conforms(to: .movie) } ?? .image
    let isVideo = type.conforms(to: .movie)
    let ext = type.preferredFilenameExtension ?? (isVideo ? "mov" : "jpg")
    let name = "\(provider.suggestedName ?? (isVideo ? "video" : "image")).\(ext)"
    nonisolated(unsafe) let source = provider
    return try await withCheckedThrowingContinuation { continuation in
      _ = source.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
        guard let url else {
          continuation.resume(throwing: error ?? RuntimeError("The \(isVideo ? "video" : "photo") could not be read"))
          return
        }
        continuation.resume(with: Result { try MediaFiles.keep(url, name: name) })
      }
    }
  }
}

private final class PhotoPickerDelegate: NSObject, PHPickerViewControllerDelegate {
  private var onFinish: (([PHPickerResult]) -> Void)?

  init(onFinish: @escaping ([PHPickerResult]) -> Void) { self.onFinish = onFinish }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    onFinish?(results)
    onFinish = nil
  }
}

private final class CameraDelegate: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
  private var onFinish: ((UIImage?) -> Void)?

  init(onFinish: @escaping (UIImage?) -> Void) { self.onFinish = onFinish }

  func imagePickerController(
    _ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
  ) {
    finish(picker, info[.originalImage] as? UIImage)
  }

  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    finish(picker, nil)
  }

  private func finish(_ picker: UIImagePickerController, _ image: UIImage?) {
    picker.dismiss(animated: true)
    onFinish?(image)
    onFinish = nil
  }
}

private final class DocumentPickerDelegate: NSObject, UIDocumentPickerDelegate {
  private var onFinish: (([URL]) -> Void)?

  init(onFinish: @escaping ([URL]) -> Void) { self.onFinish = onFinish }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(urls)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish([])
  }

  private func finish(_ urls: [URL]) {
    onFinish?(urls)
    onFinish = nil
  }
}
