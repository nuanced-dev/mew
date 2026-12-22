#if DEBUG
  import Foundation

  @MainActor
  final class Fixture {
    let repo =
      CommandLine.arguments.contains("-longProject")
      ? "https://github.com/example-research-and-development/field-observations-and-seasonal-climate-trends-across-the-pacific-northwest"
      : "https://github.com/octocat/Hello-World"
    var cancelled = false
    var offline = false
    var sessionErrors: [String: Failure] = [:]
    var requestID: String?
    let sharedProject = UUID().uuidString.lowercased()
    private let ownedProject = UUID().uuidString.lowercased()

    func handle(_ request: URLRequest) throws -> Object {
      let base = "https://app.nuanced.dev/api/mew/v1"
      guard let url = request.url?.absoluteString, url.hasPrefix(base) else {
        throw Failure.invalid
      }
      let path = String(url.dropFirst(base.count))
      if path == "/sessions" {
        guard !offline, request.httpMethod == "POST",
          request.value(forHTTPHeaderField: "Authorization") == "Bearer fixture",
          request.value(forHTTPHeaderField: "Content-Type") == "application/json",
          let bytes = request.httpBody,
          let data = try JSONSerialization.jsonObject(with: bytes) as? Object
        else { throw Failure.invalid }
        if let op = data["op"] as? String, let failure = sessionErrors[op] { throw failure }
        if CommandLine.arguments.contains("-sessionRetry") {
          let project = "00000000-0000-4000-8000-000000000001"
          let room = "00000000-0000-4000-8000-000000000002"
          switch data["op"] as? String {
          case "projects":
            return ["projects": [["projectId": project, "name": "Weather", "role": "member"]]]
          case "list":
            return ["sessions": [["sessionId": room, "title": "Station checks",
              "accepted": true, "role": "member"]]]
          case "project": return ["projectId": project, "revision": 1, "history": []]
          case "history": return ["execute": false, "events": []]
          case "presence": return ["online": true]
          case "read": return ["messages": [], "people": [], "cursor": 0, "more": false]
          case "message":
            guard let id = data["requestId"] as? String, data["text"] as? String == "Compare readings",
              data["sessionId"] as? String == room, data["projectId"] as? String == project
            else { throw Failure.invalid }
            let key = "fixture.sessionRetry"
            if let first = UserDefaults.standard.string(forKey: key) {
              guard id == first else { throw Failure.invalid }
              return ["cursor": 1]
            }
            UserDefaults.standard.set(id, forKey: key)
            throw Failure.invalid
          default: throw Failure.invalid
          }
        }
        switch data["op"] as? String {
        case "projects":
          return [
            "projects": [
              ["projectId": sharedProject, "name": "Weather stations", "role": "member"],
              ["projectId": ownedProject, "name": "Tide charts", "role": "owner"],
            ]
          ]
        case "list":
          guard let id = data["projectId"] as? String, id == sharedProject || id == ownedProject
          else { throw Failure.invalid }
          return ["sessions": []]
        case "project":
          guard CommandLine.arguments.contains("-pinnedProject"),
            data["projectId"] as? String == sharedProject,
            (data["request"] as? Object)?["task"] as? String == "recover"
          else { throw Failure.invalid }
        default: throw Failure.invalid
        }
        return [
          "history": [
            [
              "record": [
                "kind": "goal", "text": "Compare weather station readings from the past decade",
              ]
            ],
            [
              "record": [
                "kind": "decision", "text": "Include the Arctic and Pacific Northwest samples",
              ]
            ],
            ["record": ["kind": "checkpoint", "command": "Quarterly report"]],
          ]
        ]
      }
      let body = try request.httpBody.map {
        try JSONDecoder().decode([String: String].self, from: $0)
      }
      let post = path.hasPrefix("/pair/") || path.hasSuffix("/cancel") || body != nil
      guard request.httpMethod == (post ? "POST" : "GET"),
        !post || request.value(forHTTPHeaderField: "Content-Type") == "application/json"
      else { throw Failure.invalid }
      let token = request.value(forHTTPHeaderField: "Authorization")
      if offline { throw URLError(.notConnectedToInternet) }
      switch path {
      case "/pair/start":
        return [
          "code": "MEW-123", "pollToken": "poll", "verificationUrl": "https://app.nuanced.dev/",
        ]
      case "/pair/poll" where body?["pollToken"] == "poll":
        return ["status": "ready", "token": "fixture"]
      default: guard token == "Bearer fixture" else { throw Failure.invalid }
      }
      switch path {
      case "/runs" where body != nil:
        guard body?["project"] == repo, body?["prompt"] != nil, let id = body?["requestId"] else {
          throw Failure.invalid
        }
        if requestID == nil || (CommandLine.arguments.contains("-interactive") && requestID != id) {
          requestID = id
          throw URLError(.timedOut)
        }
        guard id == requestID else { throw Failure.invalid }
        return ["id": "new:1"]
      case "/runs" where CommandLine.arguments.contains("-firstUse"): return ["runs": []]
      case "/runs":
        return ["runs": [["id": "old", "project": repo, "prompt": "What does the README say?"]]]
      case "/runs/old" where CommandLine.arguments.contains("-failure"):
        return [
          "status": "failed", "result": "The repository is unavailable. Check its URL.",
          "events": [["seq": 1, "text": "Opening the repository…"]],
        ]
      case "/runs/old":
        return ["status": "completed", "result": "The README contains one line, **Hello World!**"]
      case "/runs/new%3A1":
        return [
          "status": cancelled ? "cancelled" : "running",
          "events": [["seq": 1, "text": "Reading README.md…"]],
        ]
      case "/runs/new%3A1/cancel":
        cancelled = true
        return [:]
      default: throw Failure.invalid
      }
    }
  }

  extension Home {
    private func exerciseOutbox() async throws {
      let owner = Session(token: "fixture"), other = Session(token: "fixture")
      session = owner
      defer {
        sharedPin = ""
        try? owner.clearOutbox()
        try? other.clearOutbox()
      }
      func id() -> String { UUID().uuidString.lowercased() }
      let project = id(), room = id(), writer = id()
      let keys = [project + ":" + room, project + ":" + id(), id() + ":" + id()]
      let write: Object = ["writer": writer, "value": ["draft": "local", "body": ["requestId": id()]]]
      for key in keys {
        _ = try sharedCache(owner, key, ["writer": writer])
        _ = try sharedCache(owner, key, write)
        _ = try other.sessionCache(key, write: write)
      }
      func check(_ remaining: [Bool]) throws {
        for (index, key) in keys.enumerated() {
          let exists = try owner.sessionCache(key)["value"] is Object
          let isolated = try other.sessionCache(key)["value"] is Object
          precondition(exists == remaining[index] && isolated)
        }
      }
      sharedPin = keys[1]
      for failure in [Failure.http(501), .http(404), .http(503), .http(403), .invalid] {
        cloud.mock.sessionErrors = ["project": failure]
        await refreshSharedProject()
        try check([true, true, true])
        precondition(sharedPin == keys[1])
      }
      cloud.mock.sessionErrors = ["read": .accessLost(404)]
      let read: Object = ["op": "read", "projectId": project, "sessionId": room]
      _ = try? await accountRequest("/sessions", read, owner: owner)
      try check([false, true, true])
      precondition(sharedPin == keys[1])
      precondition((try? sharedCache(owner, keys[0], write)) == nil)
      _ = try sharedCache(owner, keys[0], ["writer": id()])
      precondition((try? sharedCache(owner, keys[0], write)) == nil)
      _ = try owner.sessionCache(keys[0], write: write)
      cloud.mock.sessionErrors = ["project": .accessLost(404), "list": .accessLost(404)]
      await refreshSharedProject()
      try check([false, false, true])
      precondition(sharedPin.isEmpty && (try? sharedCache(owner, keys[1], write)) == nil)
      _ = try sharedCache(owner, keys[2], write)
      cloud.mock.sessionErrors = ["projects": .expired]
      _ = try? await accountRequest("/sessions", ["op": "projects"], owner: owner)
      try check([false, false, false])
      precondition((try? sharedCache(owner, keys[2], write)) == nil)
    }

    func exercise() async {
      guard cloud.fixture else { return }
      if CommandLine.arguments.contains("-sessionRetry") {
        try! await Home().exerciseOutbox()
        UserDefaults.standard.removeObject(forKey: "fixture.sessionRetry")
      }
      var projects = Timeline()
      projects.select(cloud.mock.repo)
      projects.draft = "First project"
      projects.select("https://github.com/octocat/Docs")
      precondition(projects.draft.isEmpty)
      projects.select(cloud.mock.repo)
      precondition(projects.draft == "First project")
      if session != nil { logout() }
      await pair()
      await refresh()
      if CommandLine.arguments.contains("-failure") {
        precondition(timeline.runs.first?.failure != nil)
        return
      }
      precondition(session != nil && timeline.runs.first?.status == "completed")
      timeline.draft = "Suggest a short introduction for this project."
      await send()
      precondition(timeline.pending != nil)
      let recovered = Home()
      recovered.restore()
      precondition(recovered.timeline.pending?.requestId == timeline.pending?.requestId)
      timeline = recovered.timeline
      cloud.mock.offline = true
      await refresh()
      precondition(problem == "Reconnecting…")
      cloud.mock.offline = false
      await refresh()
      precondition(problem == nil)
      await send()
      await refresh()
      precondition(timeline.pending == nil && timeline.runs.last?.progress == "Reading README.md…")
      await cancel("new:1")
      await refresh()
      precondition(timeline.runs.last?.status == "cancelled")
      if CommandLine.arguments.contains("-interactive") {
        timeline.runs.removeLast()
        cloud.mock.cancelled = false
        cloud.mock.requestID = nil
        save()
      }
      if CommandLine.arguments.contains("-pinnedProject") {
        sharedPin = cloud.mock.sharedProject + ":" + UUID().uuidString.lowercased()
        await refreshSharedProject()
      }
      let report =
        "MEW PASS pairing, list, result, timeout, Keychain restore, reconnect, retry, progress, cancel"
      try! report.write(
        to: URL.cachesDirectory.appending(path: "exercise.txt"), atomically: true, encoding: .utf8)
    }
  }
#endif
