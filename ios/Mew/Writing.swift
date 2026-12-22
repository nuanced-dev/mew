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
  let close: () -> Void
  init(home: Home, close: @escaping () -> Void) {
    self.close = close
    self.home = home
    _text = State(initialValue: home.timeline.documentDraft ?? "")
  }

  @State private var selection = EditorSelection()
  @State private var filename = "Untitled.md"
  @State private var text: String
  @State private var preview = false
  @State private var importing = false
  @State private var exporting = false
  @State private var failed = false
  @State private var discard = false
  @State private var saved = ""
  var dirty: Bool { text != saved }
  private func edit(_ value: String) {
    text = value
    home.edit(.document, text: value == saved ? nil : value)
  }
  var body: some View {
    NavigationStack {
      VStack(spacing: 0) {
        if !preview {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 0) {
              ForEach(MarkdownAction.allCases, id: \.self) { action in
                Button {
                  selection.apply(action)
                } label: {
                  Label(action.label.name, systemImage: action.label.icon)
                    .labelStyle(.iconOnly).frame(width: 44, height: 44).contentShape(Rectangle())
                }
              }
            }.padding(.horizontal, 6)
          }.tint(.primary)
          Divider()
          MarkdownEditor(text: Binding(get: { text }, set: edit), selection: selection)
            .overlay(alignment: .topLeading) {
              if text.isEmpty {
                Text("Write in Markdown…").foregroundStyle(Color.primary.opacity(0.65))
                  .padding(.leading, 20).padding(.top, 18)
                  .allowsHitTesting(false).accessibilityHidden(true)
              }
            }
        } else if text.isEmpty {
          ContentUnavailableView(
            "Empty document", systemImage: "doc.text",
            description: Text("Switch to Edit to start writing."))
        } else {
          DocumentPreview(source: text)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .background(Color(uiColor: .systemBackground).ignoresSafeArea())
      .navigationTitle((filename as NSString).deletingPathExtension).navigationBarTitleDisplayMode(
        .inline
      )
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close", systemImage: "xmark") { if dirty { discard = true } else { close() } }
            .confirmationDialog(
              "Unsaved document", isPresented: $discard, titleVisibility: .visible
            ) {
              Button("Keep draft") {
                do {
                  try home.persist()
                  close()
                } catch { failed = true }
              }
              Button("Discard", role: .destructive) {
                let previous = home.timeline.documentDraft
                home.timeline.documentDraft = nil
                do {
                  try home.persist()
                  close()
                } catch {
                  home.timeline.documentDraft = previous
                  failed = true
                }
              }
              Button("Continue editing", role: .cancel) {}
            } message: {
              Text(
                "Keep a copy on this device or discard your changes. The original file stays unchanged."
              )
            }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
          Button(preview ? "Edit" : "Preview") { preview.toggle() }
          Menu("Document options", systemImage: "ellipsis") {
            Button("Open from Files", systemImage: "doc") { importing = true }.disabled(dirty)
            Button("Export copy", systemImage: "square.and.arrow.up") { exporting = true }.disabled(
              text.isEmpty)
          }
        }
      }
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.plainText]) { result in
      do {
        let url = try result.get()
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        text = try String(contentsOf: url, encoding: .utf8)
        saved = text
        filename = url.lastPathComponent
        selection.range = NSRange(location: 0, length: 0)
      } catch { failed = true }
    }
    .fileExporter(
      isPresented: $exporting, document: Document(text),
      contentType: UTType(filenameExtension: "md") ?? .plainText, defaultFilename: filename
    ) {
      if case .success(let url) = $0 {
        filename = url.lastPathComponent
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
