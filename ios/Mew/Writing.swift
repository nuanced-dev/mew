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
  let home: Home
  init(home: Home) {
    self.home = home
    _text = State(initialValue: home.timeline.documentDraft ?? "")
  }

  @Environment(\.dismiss) var dismiss
  @State private var text: String
  @State private var preview = false
  @State private var importing = false
  @State private var exporting = false
  @State private var failed = false
  @State private var discard = false
  @State private var saved = ""
  var dirty: Bool { text != saved }
  var body: some View {
    NavigationStack {
      Group {
        if preview {
          ScrollView { Markdown(text: text).frame(maxWidth: .infinity, alignment: .leading) }
        } else {
          TextEditor(text: $text)
            .overlay(alignment: .topLeading) {
              if text.isEmpty {
                Text("Write in Markdown…").foregroundStyle(.secondary).padding(.horizontal, 5)
                  .padding(.top, 8)
                  .allowsHitTesting(false).accessibilityHidden(true)
              }
            }.font(.body.monospaced()).accessibilityLabel("Markdown text").scrollDismissesKeyboard(
              .interactively)
        }
      }.padding().frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color(uiColor: .systemBackground).ignoresSafeArea()).navigationTitle(
          "Documents"
        ).navigationBarTitleDisplayMode(.inline)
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
    .onChange(of: text) { _, value in
      home.timeline.documentDraft = dirty ? value : nil
    }
    .task(id: text) {
      do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
      if home.session != nil { home.save() }
    }
    .interactiveDismissDisabled(dirty)
    .confirmationDialog("Unsaved document", isPresented: $discard) {
      Button("Keep draft") {
        do {
          try home.persist()
          dismiss()
        } catch { failed = true }
      }
      Button("Discard", role: .destructive) {
        home.timeline.documentDraft = nil
        home.save()
        dismiss()
      }
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.plainText]) { result in
      do {
        let url = try result.get()
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        text = try String(contentsOf: url, encoding: .utf8)
        saved = text
      } catch { failed = true }
    }
    .fileExporter(
      isPresented: $exporting, document: Document(text),
      contentType: UTType(filenameExtension: "md") ?? .plainText, defaultFilename: "Note.md"
    ) {
      if case .success = $0 {
        saved = text
        home.timeline.documentDraft = nil
        home.save()
      } else {
        failed = true
      }
    }
    .alert("Couldn’t open or save document", isPresented: $failed) { Button("OK") {} }
  }
}
