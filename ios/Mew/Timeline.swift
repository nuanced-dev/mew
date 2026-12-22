import Foundation

struct Submission: Codable {
  var project: String
  var prompt: String
  var requestId = UUID().uuidString
}

struct Run: Identifiable, Codable {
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
