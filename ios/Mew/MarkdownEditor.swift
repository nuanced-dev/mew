import SwiftUI
import UIKit

extension MarkdownAction {
  var label: (name: String, icon: String) {
    switch self {
    case .heading: return ("Heading", "textformat.size.larger")
    case .bold: return ("Bold", "bold")
    case .italic: return ("Italic", "italic")
    case .list: return ("Bullet list", "list.bullet")
    case .check: return ("Checklist", "checklist")
    case .quote: return ("Quote", "text.quote")
    case .code: return ("Inline code", "chevron.left.forwardslash.chevron.right")
    case .link: return ("Link", "link")
    }
  }
}

@MainActor
final class EditorSelection {
  weak var view: UITextView?
  var range = NSRange(location: 0, length: 0)

  func apply(_ action: MarkdownAction) {
    guard let view else { return }
    view.becomeFirstResponder()
    let change = action.edit(in: view.text, selection: view.selectedRange)
    guard let first = view.position(from: view.beginningOfDocument, offset: change.range.location),
      let last = view.position(from: first, offset: change.range.length),
      let target = view.textRange(from: first, to: last)
    else { return }
    view.replace(target, withText: change.replacement)
    view.selectedRange = change.selection
    view.scrollRangeToVisible(change.selection)
  }
}

struct MarkdownEditor: UIViewRepresentable {
  @Binding var text: String
  let selection: EditorSelection

  func makeCoordinator() -> Coordinator { Coordinator(text: $text, selection: selection) }

  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.font = .preferredFont(forTextStyle: .body)
    view.adjustsFontForContentSizeCategory = true
    view.backgroundColor = .clear
    view.accessibilityLabel = "Markdown text"
    view.autocapitalizationType = .sentences
    view.smartQuotesType = .no
    view.smartDashesType = .no
    view.keyboardDismissMode = .interactive
    view.textContainerInset = UIEdgeInsets(top: 18, left: 15, bottom: 28, right: 15)
    view.text = text
    view.delegate = context.coordinator
    if NSMaxRange(selection.range) <= text.utf16.count { view.selectedRange = selection.range }
    selection.view = view
    return view
  }

  func updateUIView(_ view: UITextView, context: Context) {
    context.coordinator.text = $text
    guard view.text != text, view.markedTextRange == nil else { return }
    view.text = text
    view.undoManager?.removeAllActions()
  }

  final class Coordinator: NSObject, UITextViewDelegate {
    var text: Binding<String>
    let selection: EditorSelection
    init(text: Binding<String>, selection: EditorSelection) {
      self.text = text
      self.selection = selection
    }
    func textViewDidChange(_ view: UITextView) { text.wrappedValue = view.text }
    func textViewDidChangeSelection(_ view: UITextView) { selection.range = view.selectedRange }
  }
}

struct DocumentPreview: View {
  let source: String

  var body: some View {
    let blocks = MarkdownBlock.parse(source)
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 13) {
        ForEach(blocks.indices, id: \.self) { index in
          block(blocks[index])
        }
      }.frame(maxWidth: 700, alignment: .leading).padding(20)
    }.frame(maxWidth: .infinity)
  }

  @ViewBuilder func block(_ value: MarkdownBlock) -> some View {
    switch value {
    case .heading(let level, let text):
      Markdown(text: text)
        .font(level == 1 ? .largeTitle.bold() : level == 2 ? .title2.bold() : .headline)
        .accessibilityAddTraits(.isHeader)
    case .text(let text): Markdown(text: text)
    case .item(let marker, let text):
      HStack(alignment: .firstTextBaseline) {
        Text(marker).foregroundStyle(Color.docsAccent)
        Markdown(text: text)
      }.accessibilityElement(children: .combine)
    case .quote(let text):
      Markdown(text: text).foregroundStyle(.secondary).padding(.leading, 14)
        .overlay(alignment: .leading) {
          Capsule().fill(Color.docsAccent.opacity(0.5)).frame(width: 3)
        }
    case .code(let text):
      Text(verbatim: text).textSelection(.enabled).font(.callout.monospaced()).padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.primary.opacity(0.05), in: .rect(cornerRadius: 10))
    case .rule: Divider()
    }
  }
}
