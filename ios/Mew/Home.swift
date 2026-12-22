import SwiftUI

@MainActor @Observable
final class Home {
  let cloud = Cloud()
  var session: Session?
  var timeline = Timeline()
  var pairing: (code: String, url: URL)?
  var busy = false
  var problem: String?
  var refreshing = false
  var loaded = false
  var projects: [String] {
    var items = [String]()
    for item in [timeline.project] + (timeline.savedProjects ?? [])
      + timeline.runs.reversed().map(\.project)
    where !item.isEmpty && !items.contains(item) { items.append(item) }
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
      if let session, FileManager.default.fileExists(atPath: session.url.path) {
        timeline = try JSONDecoder().decode(Timeline.self, from: Data(contentsOf: session.url))
      }
      loaded = true
      problem = nil
    } catch { problem = "Couldn’t open saved Home. Unlock and retry." }
  }

  func persist() throws {
    guard let session, loaded else { throw Failure.storage }
    try FileManager.default.createDirectory(
      at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
    try JSONEncoder().encode(timeline).write(
      to: session.url, options: [.atomic, .completeFileProtection])
    var url = session.url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try url.setResourceValues(values)
  }

  func save() {
    do { try persist() } catch { problem = "Changes couldn’t be saved." }
  }

  func logout() {
    do {
      try session?.clear(cloud.fixture)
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
      if updated || timeline.runs.count != initialCount { save() }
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
