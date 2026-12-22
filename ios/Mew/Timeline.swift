import Foundation

struct ProjectName: Equatable {
  let owner: String
  let repository: String

  init(_ url: String) {
    let parts = url.split(separator: "/")
    owner = parts.dropLast().last.map(String.init) ?? ""
    repository = parts.last.map(String.init) ?? ""
  }

  // The picker and accessibility label always show the full name. When space
  // runs out, put the distinguishing part before the truncation point.
  func compact(among projects: [ProjectName]) -> (
    owner: String, repository: String, destination: String
  ) {
    let others = projects.filter { $0 != self }
    let forks = others.filter { $0.repository == repository }
    let user = distinctPart(owner, among: forks.map(\.owner))
    let repo = distinctPart(repository, among: others.map(\.repository))
    return (user, repo, forks.isEmpty ? repo : user + "/" + repo)
  }

  private func distinctPart(_ name: String, among others: [String]) -> String {
    let shared =
      others.lazy.filter { $0 != name }.map { name.commonPrefix(with: $0).count }.max() ?? 0
    guard shared >= 5, shared < name.count else { return name }
    let head = name.prefix(shared)
    let start = head.suffix(3).lastIndex(where: { "-_.".contains($0) })
    let index = start.map { name.index(after: $0) } ?? head.endIndex
    let tail = name[index...]
    // Two different groups of projects may have the same distinguishing suffix.
    // Keep the original prefix in that case (e.g. coast-east and alpine-east).
    if others.contains(where: { $0 != name && $0.hasSuffix(tail) }) { return name }
    return "…" + tail
  }
}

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

  private enum State: Equatable {
    case active, completed, cancelled
    case failed(String)
  }

  private var state: State {
    switch status.lowercased() {
    case "timed_out": return .failed("Run timed out")
    case "expired": return .failed("Run expired")
    case "failed", "error": return .failed("Run failed")
    case "cancelled", "canceled": return .cancelled
    case "completed", "complete", "succeeded", "success", "done": return .completed
    default: return .active
    }
  }

  var failure: String? {
    if case .failed(let reason) = state { return reason }
    return nil
  }
  var cancelled: Bool { state == .cancelled }
  var active: Bool { state == .active }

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
