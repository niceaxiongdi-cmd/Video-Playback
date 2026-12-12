import Flutter
import UIKit
import UniformTypeIdentifiers

@UIApplicationMain
@objc class AppDelegate: FlutterAppDelegate, UIDocumentPickerDelegate {
  private var pendingVideo: FlutterResult?

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    GeneratedPluginRegistrant.register(with: self)
    if let controller = window?.rootViewController as? FlutterViewController {
      let channel = FlutterMethodChannel(
        name: "soraplay/video-picker",
        binaryMessenger: controller.binaryMessenger
      )
      channel.setMethodCallHandler { [weak self, weak controller] call, result in
        guard call.method == "pick" else {
          result(FlutterMethodNotImplemented)
          return
        }
        guard let self = self, let controller = controller, self.pendingVideo == nil else {
          result(FlutterError(code: "picker-unavailable", message: "无法打开系统文件选择器。", details: nil))
          return
        }
        self.pendingVideo = result
        let picker: UIDocumentPickerViewController
        if #available(iOS 14.0, *) {
          picker = UIDocumentPickerViewController(
            forOpeningContentTypes: [.mpeg4Movie, UTType(filenameExtension: "webm") ?? .movie]
          )
        } else {
          picker = UIDocumentPickerViewController(
            documentTypes: ["public.mpeg-4", "org.webmproject.webm"],
            in: .open
          )
        }
        picker.delegate = self
        controller.present(picker, animated: true)
      }
    }
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    pendingVideo?(nil)
    pendingVideo = nil
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    guard let source = urls.first else {
      documentPickerWasCancelled(controller)
      return
    }
    DispatchQueue.global(qos: .userInitiated).async {
      let result = self.copySelectedVideo(source)
      DispatchQueue.main.async {
        self.pendingVideo?(result)
        self.pendingVideo = nil
      }
    }
  }

  private func copySelectedVideo(_ source: URL) -> Any {
    let extensionName = source.pathExtension.lowercased()
    guard ["mp4", "webm"].contains(extensionName) else {
      return FlutterError(code: "invalid-format", message: "请选择 MP4 或 WebM 视频。", details: nil)
    }
    let accessed = source.startAccessingSecurityScopedResource()
    defer { if accessed { source.stopAccessingSecurityScopedResource() } }

    let destination = FileManager.default.temporaryDirectory
      .appendingPathComponent("soraplay-upload-" + UUID().uuidString)
      .appendingPathExtension(extensionName)
    var coordinationError: NSError?
    var result: Any = FlutterError(code: "copy-failed", message: "暂时无法读取所选文件。", details: nil)
    NSFileCoordinator().coordinate(readingItemAt: source, options: [], error: &coordinationError) { readable in
      do {
        let size = try readable.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard (12...(100 * 1024 * 1024)).contains(size) else {
          result = FlutterError(code: "invalid-size", message: "视频大小无效或超过 100 MiB。", details: nil)
          return
        }
        try FileManager.default.copyItem(at: readable, to: destination)
        result = ["path": destination.path, "name": source.lastPathComponent]
      } catch {
        try? FileManager.default.removeItem(at: destination)
      }
    }
    return result
  }
}
