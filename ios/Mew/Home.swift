import SwiftUI

@MainActor @Observable
final class Home {
  let cloud = Cloud()
  private let store = TimelineStore()
  @ObservationIgnored private var writes: [TimelineStore.Field: DispatchWorkItem] = [:]
  var session: Session?
  // Keep the Codable snapshot as a value. In-place edits should only invalidate
  // their editor, while project switches, sends and restores update all readers.
  @ObservationIgnored private var snapshot = Timeline()
  var timeline: Timeline {
    get {
      access(keyPath: \.timeline)
      return snapshot
    }
    set { withMutation(keyPath: \.timeline) { snapshot = newValue } }
  }

  var message: String {
    access(keyPath: \.message)
    return timeline.draft
  }

  var pairing: (code: String, url: URL)?
  var busy = false
  var problem: String?
  var refreshing = false
  var loaded = false
  var projects: [String] {
    var items = [String]()
    var seen = Set<String>()
    for item in [timeline.project] + (timeline.savedProjects ?? [])
      + timeline.runs.reversed().map(\.project)
    where !item.isEmpty && seen.insert(item).inserted { items.append(item) }
    return items
  }
  var valid: Bool {
    Self.validProject(timeline.project)
  }
  static func validProject(_ url: String) -> Bool {
    return url.wholeMatch(of: /https:\/\/github\.com\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+/) != nil
      && !url.hasSuffix("/.") && !url.hasSuffix("/..")
  }

  func restore() {
    do {
      session = try Session.read(cloud.fixture)
      timeline = try session.map { try store.restore(from: $0.url) } ?? Timeline()
      loaded = true
      problem = nil
    } catch { problem = "Couldn’t open saved Home. Unlock and retry." }
  }

  func edit(_ field: TimelineStore.Field, text: String?) {
    guard let session, loaded else { return }
    switch field {
    case .message:
      let value = text ?? ""
      guard snapshot.draft != value else { return }
      withMutation(keyPath: \.message) { snapshot.draft = value }
    case .document:
      guard snapshot.documentDraft != text else { return }
      snapshot.documentDraft = text
    }
    // Replace work that hasn't started. Already running writes finish in order.
    writes[field]?.cancel()
    writes[field] = store.enqueue(
      field, text: text, at: session.url, onFailure: saveFailure(for: session.file))
  }

  private func saveFailure(for file: String) -> () -> Void {
    { [weak self] in
      Task { @MainActor in
        if self?.session?.file == file { self?.problem = "Changes couldn’t be saved." }
      }
    }
  }

  func persist() throws {
    guard let session, loaded else { throw Failure.storage }
    try store.save(timeline, at: session.url)
  }

  func save() {
    do { try persist() } catch { problem = "Changes couldn’t be saved." }
  }

  func logout() {
    do {
      if let session {
        try store.clear(at: session.url)
        try session.clearToken(cloud.fixture)
      }
      writes.removeAll()
      session = nil
      timeline = Timeline()
      problem = nil
      loaded = true
    } catch { problem = "Couldn’t clear saved Home." }
  }

  func pair() async {
    guard !busy, session == nil else { return }
    busy = true
    problem = nil
    defer {
      pairing = nil
      busy = false
    }
    do {
      let data = try await cloud.request("/pair/start", [:])
      guard let code = data["code"] as? String, !code.isEmpty,
        let poll = data["pollToken"] as? String, !poll.isEmpty,
        let raw = data["verificationUrl"] as? String, let url = URL(string: raw),
        url.scheme == "https", url.host == "app.nuanced.dev", url.user == nil,
        url.password == nil, url.port == nil || url.port == 443
      else { throw Failure.invalid }
      pairing = (code, url)
      while true {
        try await Task.sleep(for: .seconds(2))
        let response = try await cloud.request("/pair/poll", ["pollToken": poll])
        try Task.checkCancellation()
        if response["status"] as? String == "pending" { continue }
        guard response["status"] as? String == "ready",
          let token = response["token"] as? String, !token.isEmpty
        else { throw Failure.invalid }
        try Task.checkCancellation()
        let account = Session(token: token)
        try account.save(cloud.fixture)
        session = account
        return
      }
    } catch { if !Task.isCancelled { problem = "Pairing failed. Start again." } }
  }

  func send() async {
    guard !busy, let owner = session else { return }
    if timeline.pending == nil {
      guard valid, !timeline.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        return
      }
      timeline.pending = Submission(project: timeline.project, prompt: timeline.draft)
      timeline.draft = ""
    }
    guard let item = timeline.pending else { return }
    busy = true
    defer { busy = false }
    do { try persist() } catch {
      problem = "Couldn’t save the request. Retry when storage is available."
      return
    }
    do {
      let response = try await cloud.request(
        "/runs",
        [
          "project": item.project, "prompt": item.prompt,
          "requestId": item.requestId,
        ], token: owner.token)
      guard let id = response["id"] as? String else { throw Failure.invalid }
      _ = try Cloud.path(id)
      if !timeline.runs.contains(where: { $0.id == id }) {
        timeline.runs.append(Run(id: id, project: item.project, prompt: item.prompt))
      }
      timeline.pending = nil
      problem = nil
      save()
    } catch Failure.expired {
      problem = "Session expired. Sign out and pair again."
    } catch {
      // The pending request itself presents the retry UI after an uncertain POST.
    }
  }

  func cancel(_ id: String) async {
    guard let owner = session else { return }
    do { _ = try await cloud.request(Cloud.path(id) + "/cancel", [:], token: owner.token) } catch {
      if session?.file == owner.file { problem = "Cancellation unconfirmed." }
    }
  }

  func refresh() async {
    guard !refreshing, loaded, let owner = session else { return }
    refreshing = true
    defer { refreshing = false }
    do {
      let response = try await cloud.request("/runs", token: owner.token)
      guard session?.file == owner.file else { return }
      guard let rows = response["runs"] as? [Object] else { throw Failure.invalid }
      let initialCount = timeline.runs.count
      for row in rows.reversed() {
        guard let id = row["id"] as? String, (try? Cloud.path(id)) != nil,
          !timeline.runs.contains(where: { $0.id == id }),
          let project = row["project"] as? String
        else { continue }
        timeline.runs.append(Run(id: id, project: project, prompt: row["prompt"] as? String ?? id))
      }
      if timeline.project.isEmpty && timeline.draft.isEmpty {
        timeline.project = projects.first ?? ""
      }
      var failed = false
      var updated = false
      for run in timeline.runs.reversed() where run.active {
        guard session?.file == owner.file, !Task.isCancelled else { return }
        do {
          let data = try await cloud.request(Cloud.path(run.id), token: owner.token)
          guard session?.file == owner.file,
            let i = timeline.runs.firstIndex(where: { $0.id == run.id }),
            let status = data["status"] as? String
          else { throw Failure.invalid }
          updated = true
          var events = [Int: String]()
          for event in data["events"] as? [Object] ?? [] {
            events[event["seq"] as? Int ?? events.count] =
              event["text"] as? String ?? event["type"] as? String
          }
          timeline.runs[i].progress = events.keys.sorted().compactMap { events[$0] }.joined(
            separator: "\n")
          timeline.runs[i].status = status
          if let result = data["result"], !(result is NSNull) {
            timeline.runs[i].result =
              try result as? String
              ?? String(
                decoding: try JSONSerialization.data(
                  withJSONObject: result, options: [.prettyPrinted, .fragmentsAllowed]),
                as: UTF8.self)
          }
        } catch { failed = true }
      }
      guard session?.file == owner.file, !Task.isCancelled else { return }
      if updated || timeline.runs.count != initialCount {
        store.saveProgress(timeline, at: owner.url, onFailure: saveFailure(for: owner.file))
      }
      if failed { throw Failure.invalid }
      if problem == "Reconnecting…"
        || problem == "Cancellation unconfirmed." && !timeline.runs.contains(where: \.active)
      {
        problem = nil
      }
    } catch {
      if session?.file == owner.file && !Task.isCancelled {
        problem =
          (error as? Failure) == .expired
          ? "Session expired. Sign out and pair again." : "Reconnecting…"
      }
    }
  }
}
