import Foundation

struct Submission: Codable {
  var project: String
  var prompt: String
  var requestId = UUID().uuidString
}

struct Run: Identifiable, Codable, Equatable {
  var id: String
  var project: String
  var prompt: String
  var status = "Connecting"
  var progress = ""
  var result = ""
  var failure: String? {
    switch status.lowercased() {
    case "timed_out": return "Run timed out"
    case "expired": return "Run expired"
    case "failed", "error": return "Run failed"
    default: return nil
    }
  }

  var cancelled: Bool { ["cancelled", "canceled"].contains(status.lowercased()) }

  var active: Bool {
    failure == nil && !cancelled
      && !["completed", "complete", "succeeded", "success", "done"].contains(status.lowercased())
  }

  // Repeated polls often return the same snapshot. Publish a change only
  // when there is new content to display and persist.
  func update(status: String, events: [[String: Any]], result: Any?) throws -> Run? {
    var next = self
    next.status = status
    var lines = [Int: String]()
    for event in events {
      lines[event["seq"] as? Int ?? lines.count] =
        event["text"] as? String ?? event["type"] as? String
    }
    next.progress = lines.keys.sorted().compactMap { lines[$0] }.joined(separator: "\n")
    if let result, !(result is NSNull) {
      next.result =
        try result as? String
        ?? String(
          decoding: JSONSerialization.data(
            withJSONObject: result, options: [.prettyPrinted, .sortedKeys, .fragmentsAllowed]),
          as: UTF8.self)
    }
    return next == self ? nil : next
  }
}

struct Timeline: Codable {
  var checkpoint: UUID?
  var runs = [Run]()
  var pending: Submission?
  var project = ""
  var draft = ""
  var documentDraft: String?
  var drafts: [String: String]?
  var savedProjects: [String]?

  mutating func select(_ url: String) {
    guard url != project else { return }
    var other = drafts ?? [:]
    if !project.isEmpty {
      other[project] = draft.isEmpty ? nil : draft
      draft = other.removeValue(forKey: url) ?? ""
    }
    drafts = other
    savedProjects = [url] + (savedProjects ?? []).filter { $0 != url }
    project = url
  }
}
