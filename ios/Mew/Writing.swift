import SwiftUI
import UniformTypeIdentifiers

struct Markdown: View {
  let text: String
  var body: some View {
    Text(
      (try? AttributedString(
        markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
        ?? AttributedString(text)
    )
    .textSelection(.enabled)
  }
}

struct Document: FileDocument {
  static let readableContentTypes = [UTType.plainText]
  var text: String
  init(_ text: String) { self.text = text }
  init(configuration: ReadConfiguration) throws {
    guard let bytes = configuration.file.regularFileContents,
      let value = String(data: bytes, encoding: .utf8)
    else {
      throw CocoaError(.fileReadCorruptFile)
    }
    text = value
  }
  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
    FileWrapper(regularFileWithContents: Data(text.utf8))
  }
}

struct Writing: View {
  @Environment(\.dismiss) var dismiss
  @State private var text = ""
  @State private var preview = false
  @State private var importing = false
  @State private var exporting = false
  @State private var failed = false
  @State private var discard = false
  @State private var dirty = false
  var body: some View {
    NavigationStack {
      Group {
        if preview {
          ScrollView { Markdown(text: text).frame(maxWidth: .infinity, alignment: .leading) }
        } else {
          TextEditor(text: $text).font(.body.monospaced()).onChange(of: text) { dirty = true }
        }
      }.padding().navigationTitle("Writing").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Close") { if dirty { discard = true } else { dismiss() } }
          }
          ToolbarItem { Button(preview ? "Edit" : "Preview") { preview.toggle() } }
          ToolbarItemGroup(placement: .bottomBar) {
            Button("Open") { importing = true }.disabled(dirty)
            Spacer()
            Button("Export copy") { exporting = true }
          }
        }
    }
    .interactiveDismissDisabled(dirty)
    .confirmationDialog("Discard changes?", isPresented: $discard) {
      Button("Discard", role: .destructive) { dismiss() }
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.plainText]) { result in
      do {
        let url = try result.get()
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        text = try String(contentsOf: url, encoding: .utf8)
      } catch { failed = true }
    }
    .fileExporter(
      isPresented: $exporting, document: Document(text),
      contentType: UTType(filenameExtension: "md") ?? .plainText, defaultFilename: "Note.md"
    ) {
      if case .success = $0 { dirty = false } else { failed = true }
    }
    .alert("Couldn’t open or export file", isPresented: $failed) { Button("OK") {} }
  }
}
