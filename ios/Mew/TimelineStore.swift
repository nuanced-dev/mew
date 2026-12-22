import Foundation

/// One serial stream per Home. A send must commit its request ID before
/// transport starts, and sign-out must finish after all in-flight writes.
final class TimelineStore {
  enum Field: String, CaseIterable { case message, document }

  private struct Edit: Codable {
    let checkpoint: UUID?
    let text: String?
  }

  private let io = DispatchQueue(label: "Mew.Timeline", qos: .userInitiated)
  // Only accessed on io. A crash after replacing the timeline but before
  // removing old edits cannot resurrect a sent message or discarded draft.
  private var checkpoint: UUID?

  func restore(from url: URL) throws -> Timeline {
    try io.sync {
      var timeline = try read(Timeline.self, from: url) ?? Timeline()
      checkpoint = timeline.checkpoint
      for field in Field.allCases {
        guard let edit = try read(Edit.self, from: url.appendingPathExtension(field.rawValue)),
          edit.checkpoint == checkpoint
        else { continue }
        switch field {
        case .message: timeline.draft = edit.text ?? ""
        case .document: timeline.documentDraft = edit.text
        }
      }
      return timeline
    }
  }

  func enqueue(
    _ field: Field, text: String?, at url: URL,
    onFailure: @escaping () -> Void
  ) -> DispatchWorkItem {
    let item = DispatchWorkItem { [self] in
      do {
        try write(
          Edit(checkpoint: checkpoint, text: text), to: url.appendingPathExtension(field.rawValue))
      } catch { onFailure() }
    }
    io.async(execute: item)
    return item
  }

  func saveProgress(_ timeline: Timeline, at url: URL, onFailure: @escaping () -> Void) {
    io.async { [self] in
      do { try commit(timeline, to: url) } catch { onFailure() }
    }
  }

  func save(_ timeline: Timeline, at url: URL) throws {
    try io.sync { try commit(timeline, to: url) }
  }

  func clear(at url: URL) throws {
    try io.sync {
      for field in Field.allCases { try remove(url.appendingPathExtension(field.rawValue)) }
      try remove(url)
      checkpoint = nil
    }
  }

  private func commit(_ value: Timeline, to url: URL) throws {
    var timeline = value
    timeline.checkpoint = UUID()
    try write(timeline, to: url)
    checkpoint = timeline.checkpoint
    for field in Field.allCases { try? remove(url.appendingPathExtension(field.rawValue)) }
  }

  private func remove(_ url: URL) throws {
    do { try FileManager.default.removeItem(at: url) } catch CocoaError.fileNoSuchFile {}
  }

  private func read<T: Decodable>(_ type: T.Type, from url: URL) throws -> T? {
    do { return try JSONDecoder().decode(type, from: Data(contentsOf: url)) } catch CocoaError
      .fileReadNoSuchFile
    { return nil }
  }

  private func write<T: Encodable>(_ value: T, to url: URL) throws {
    try FileManager.default.createDirectory(
      at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try JSONEncoder().encode(value).write(to: url, options: [.atomic, .completeFileProtection])
    var file = url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try file.setResourceValues(values)
  }
}
