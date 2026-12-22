import Foundation

/// Source ranges use UTF-16 to match UITextView and preserve the selection.
enum MarkdownAction: CaseIterable {
  case heading, bold, italic, list, check, quote, code, link

  struct Edit {
    let range: NSRange
    let replacement: String
    let selection: NSRange
  }

  func edit(in text: String, selection: NSRange) -> Edit {
    let source = text as NSString
    let selected = source.substring(with: selection)
    let start = selection.location
    func wrap(_ token: String, placeholder: String) -> Edit {
      let count = token.utf16.count
      if start >= count, NSMaxRange(selection) + count <= source.length,
        source.substring(with: NSRange(location: start - count, length: count)) == token,
        source.substring(with: NSRange(location: NSMaxRange(selection), length: count)) == token
      {
        return Edit(
          range: NSRange(location: start - count, length: selection.length + 2 * count),
          replacement: selected,
          selection: NSRange(location: start - count, length: selection.length))
      }
      let value = selected.isEmpty ? placeholder : selected
      return Edit(
        range: selection, replacement: token + value + token,
        selection: NSRange(location: start + count, length: value.utf16.count))
    }
    func prefix(_ marker: String) -> Edit {
      let lines = source.lineRange(for: selection)
      let value = source.substring(with: lines)
      let endsInBreak = value.hasSuffix("\n")
      let rows = (endsInBreak ? String(value.dropLast()) : value).components(separatedBy: "\n")
      let remove = rows.allSatisfy { $0.hasPrefix(marker) }
      let replacement = rows.map { remove ? String($0.dropFirst(marker.count)) : marker + $0 }
        .joined(separator: "\n")
      let position =
        remove ? max(lines.location, start - marker.utf16.count) : start + marker.utf16.count
      let next =
        selection.length == 0
        ? NSRange(location: position, length: 0)
        : NSRange(location: lines.location, length: replacement.utf16.count)
      return Edit(
        range: lines, replacement: replacement + (endsInBreak ? "\n" : ""), selection: next)
    }
    switch self {
    case .heading: return prefix("## ")
    case .bold: return wrap("**", placeholder: "bold")
    case .italic: return wrap("_", placeholder: "italic")
    case .list: return prefix("- ")
    case .check: return prefix("- [ ] ")
    case .quote: return prefix("> ")
    case .code: return wrap("`", placeholder: "code")
    case .link:
      let label = selected.isEmpty ? "link" : selected
      return Edit(
        range: selection, replacement: "[\(label)](https://)",
        selection: NSRange(location: start + label.utf16.count + 3, length: 8))
    }
  }
}

enum MarkdownBlock: Equatable {
  case text(String)
  case heading(Int, String)
  case item(String, String)
  case quote(String)
  case code(String)
  case rule

  static func parse(_ source: String) -> [Self] {
    var result: [Self] = []
    var fence: String?
    var lines: [String] = []
    for raw in source.components(separatedBy: "\n") {
      let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      if let closing = fence {
        if line == closing {
          result.append(.code(lines.joined(separator: "\n")))
          lines.removeAll()
          fence = nil
        } else {
          lines.append(raw)
        }
        continue
      }
      if line.hasPrefix("```") || line.hasPrefix("~~~") {
        fence = String(line.prefix(3))
        continue
      }
      guard !line.isEmpty else { continue }
      let depth = line.prefix(while: { $0 == "#" }).count
      if (1...6).contains(depth), line.dropFirst(depth).first == " " {
        result.append(.heading(depth, String(line.dropFirst(depth + 1))))
      } else if ["---", "***", "___"].contains(line) {
        result.append(.rule)
      } else if line.hasPrefix("> ") {
        result.append(.quote(String(line.dropFirst(2))))
      } else if line.hasPrefix("- [ ] ") {
        result.append(.item("☐", String(line.dropFirst(6))))
      } else if line.lowercased().hasPrefix("- [x] ") {
        result.append(.item("☑", String(line.dropFirst(6))))
      } else if ["* ", "- ", "+ "].contains(String(line.prefix(2))) {
        result.append(.item("•", String(line.dropFirst(2))))
      } else if let dot = line.firstIndex(of: "."), dot != line.startIndex,
        line[..<dot].allSatisfy(\.isNumber), line[dot...].hasPrefix(". ")
      {
        result.append(.item(String(line[...dot]), String(line[dot...].dropFirst(2))))
      } else {
        result.append(.text(raw))
      }
    }
    if fence != nil { result.append(.code(lines.joined(separator: "\n"))) }
    return result
  }
}
