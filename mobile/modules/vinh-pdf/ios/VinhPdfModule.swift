import ExpoModulesCore
import PDFKit

public class VinhPdfModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VinhPdf")

    View(VinhPdfView.self) {
      Events("onLoadError")
      Prop("uri") { (view: VinhPdfView, uri: String) in
        view.open(uri)
      }
    }
  }
}

final class VinhPdfView: ExpoView, PDFViewDelegate {
  private let pdf = PDFView()
  let onLoadError = EventDispatcher()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    pdf.autoScales = true
    pdf.displayMode = .singlePageContinuous
    pdf.delegate = self
    addSubview(pdf)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    pdf.frame = bounds
  }

  func open(_ uri: String) {
    pdf.document = nil
    guard let url = URL(string: uri), url.isFileURL, url.pathExtension.lowercased() == "pdf",
          let document = PDFDocument(url: url), !document.isLocked else {
      onLoadError([:])
      return
    }
    pdf.document = document
  }

  // A document can contain links. Viewing it never launches a third-party URL.
  func pdfViewWillClick(onLink sender: PDFView, with url: URL) {}
}
