import CryptoKit
import SwiftUI
import WebKit

// One protected file per conversation. Session.file is the local account
// identity, never a bearer or a server-provided path.
extension Session {
  private var outbox: URL { url.appendingPathExtension("sessions") }

  func clearOutbox() throws {
    do { try FileManager.default.removeItem(at: outbox) } catch CocoaError.fileNoSuchFile {}
  }

  func clearProjectOutbox(_ project: String) throws {
    guard UUID(uuidString: project) != nil else { throw Failure.invalid }
    let files: [URL]
    do {
      files = try FileManager.default.contentsOfDirectory(at: outbox, includingPropertiesForKeys: nil)
    } catch CocoaError.fileReadNoSuchFile { return }
    for file in files where file.lastPathComponent.hasPrefix(project.lowercased() + "_") {
      try FileManager.default.removeItem(at: file)
    }
  }

  func sessionCache(_ key: String, write: Object? = nil) throws -> Object {
    let ids = key.split(separator: ":", omittingEmptySubsequences: false)
    guard ids.count == 2, ids.allSatisfy({ UUID(uuidString: String($0)) != nil }),
      key.wholeMatch(of: /[a-f0-9-]{36}:[a-f0-9-]{36}/) != nil else { throw Failure.invalid }
    let file = outbox.appendingPathComponent(key.replacingOccurrences(of: ":", with: "_"))
    if let write {
      if write["value"] is NSNull {
        do { try FileManager.default.removeItem(at: file) } catch CocoaError.fileNoSuchFile {}
      } else {
        guard let value = write["value"] as? Object else { throw Failure.invalid }
        let bytes = try JSONSerialization.data(withJSONObject: value)
        guard bytes.count <= 1_000_000 else { throw Failure.storage }
        var folder = outbox
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try folder.setResourceValues(flags)
        try bytes.write(to: file, options: [.atomic, .completeFileProtection])
      }
      return ["value": true]
    }
    do {
      let bytes = try Data(contentsOf: file)
      guard let value = try JSONSerialization.jsonObject(with: bytes) as? Object else { throw Failure.invalid }
      return ["value": value]
    } catch CocoaError.fileReadNoSuchFile { return ["value": NSNull()] }
  }
}

// Only the bundled conversation can call this bridge. Credentials stay in Cloud.
struct SharedSessions: UIViewRepresentable {
  let home: Home
  let close: () -> Void

  static func snapshotDigest(_ text: String) -> String? {
    guard !text.isEmpty, text.utf8.count <= 16_384 else { return nil }
    return SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  @MainActor final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    let home: Home
    let owner: String?
    let close: () -> Void

    init(_ view: SharedSessions) {
      home = view.home
      owner = home.session?.file
      close = view.close
    }

    func userContentController(
      _ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
      replyHandler: @escaping (Any?, String?) -> Void
    ) {
      guard message.frameInfo.isMainFrame, let data = message.body as? Object,
        let session = home.session, session.file == owner
      else { replyHandler(["status": 401], nil); return }
      if let key = data["sessionCache"] as? String {
        do {
          replyHandler(try home.sharedCache(session, key, data), nil)
        } catch { replyHandler(["error": true], nil) }
        return
      }
      if let text = data["snapshotText"] as? String {
        replyHandler(SharedSessions.snapshotDigest(text), nil)
        return
      }
      if data["restore"] as? Bool == true {
        replyHandler(home.sharedPin, nil)
        return
      }
      if let pin = data["pin"] as? String {
        guard pin.isEmpty || pin.wholeMatch(of: /[a-f0-9-]{36}:[a-f0-9-]{36}/) != nil else {
          replyHandler(nil, "Invalid project")
          return
        }
        home.sharedPin = pin
        replyHandler(true, nil)
        return
      }
      if data["close"] as? Bool == true {
        replyHandler(true, nil)
        close()
        return
      }
      guard let body = data["body"] as? Object else { replyHandler(nil, "Missing request"); return }
      Task {
        do {
          let value: Object
          switch body["op"] as? String {
          case "discoverProjects":
            let list = try await home.accountRequest("/api/canvas/projects", ["op": "list"], owner: session)
            guard let projects = list["projects"] as? [Object] else { throw Failure.invalid }
            value = ["projects": projects.map { item -> Object in
              let ref = (item["source"] as? Object)?["ref"] as? String
              let name = item["name"] as? String
              return ["id": item["id"] ?? "", "role": item["role"] ?? "",
                      "name": name?.isEmpty == false ? name ?? "" : ref ?? "Shared project"]
            }]
          case "discoverMembers":
            let list = try await home.accountRequest("/api/canvas/sharing",
              ["op": "project-status", "projectId": body["projectId"] ?? ""], owner: session)
            guard let roster = list["roster"] as? [Object], let you = list["you"] as? String else { throw Failure.invalid }
            value = ["members": roster.filter { $0["id"] as? String != you }.map { item -> Object in
              let handle = (item["githubLogin"] as? String).map { "@" + $0 }
              return ["id": item["id"] ?? "", "name": handle ?? (item["name"] as? String ?? "Member")]
            }]
          default:
            value = try await home.accountRequest("/sessions", body, owner: session)
          }
          guard home.session?.file == owner else { throw Failure.expired }
          replyHandler(["value": value], nil)
        } catch Failure.expired {
          replyHandler(["status": 401], nil)
        } catch Failure.http(let status) {
          replyHandler(["status": status], nil)
        } catch { replyHandler(["status": 0], nil) }
      }
    }
  }

  func makeCoordinator() -> Bridge { Bridge(self) }

  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.userContentController.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "sessions")
    let web = WKWebView(frame: .zero, configuration: config)
    web.scrollView.contentInsetAdjustmentBehavior = .never
    let html = """
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-local'; script-src 'nonce-local'; form-action 'none'">
      <style nonce="local">body{margin:0;font:-apple-system-body}\(Self.resource("css", "run-review"))\(Self.resource("css"))</style>
      <body><script nonce="local">\(Self.resource("js"))
      \(Self.resource("js", "run-review"))</script></body>
      """
    web.loadHTMLString(html, baseURL: nil)
    return web
  }

  private static func resource(_ ext: String, _ name: String = "sessions") -> String {
    guard let url = Bundle.main.url(forResource: name, withExtension: ext),
      let source = try? String(contentsOf: url, encoding: .utf8)
    else { preconditionFailure("Missing \(name)." + ext) }
    return source
  }

  func updateUIView(_ web: WKWebView, context: Context) {}
}

extension Home {
  // A sheet can outlive a Home refresh. Only its current read grants write access.
  func sharedCache(_ owner: Session, _ key: String, _ data: Object) throws -> Object {
    guard session?.file == owner.file else { throw Failure.expired }
    if data["discard"] as? Bool == true {
      sharedWriters[key] = nil
      return try owner.sessionCache(key, write: ["value": NSNull()])
    }
    guard let writer = data["writer"] as? String, UUID(uuidString: writer) != nil else { throw Failure.invalid }
    if data["value"] != nil {
      guard sharedWriters[key] == writer else { throw Failure.invalid }
      return try owner.sessionCache(key, write: data)
    }
    let result = try owner.sessionCache(key)
    sharedWriters[key] = writer
    return result
  }

  func revokeShared(_ owner: Session, project: String? = nil, room: String? = nil) {
    guard session?.file == owner.file else { return }
    func matches(_ key: String) -> Bool {
      guard let project else { return true }
      if let room { return key == project + ":" + room }
      return key.hasPrefix(project + ":")
    }
    sharedWriters = sharedWriters.filter { !matches($0.key) }
    if matches(sharedPin) { sharedPin = "" }
    do {
      if let project, let room {
        _ = try owner.sessionCache(project + ":" + room, write: ["value": NSNull()])
      } else if let project {
        try owner.clearProjectOutbox(project)
      } else {
        try owner.clearOutbox()
      }
    } catch { problem = "Could not clear shared drafts. Check storage or sign out." }
  }

  func accountRequest(_ path: String, _ body: Object? = nil, owner: Session) async throws -> Object {
    do {
      return try await cloud.request(path, body, token: owner.token)
    } catch Failure.expired {
      revokeShared(owner)
      throw Failure.expired
    } catch Failure.accessLost(let status) {
      guard path == "/sessions", session?.file == owner.file,
        let project = body?["projectId"] as? String, UUID(uuidString: project) != nil,
        let op = body?["op"] as? String else { throw Failure.http(status) }
      // Only list checks project membership independently of room membership.
      // A write, receipt or worker denial says nothing about access to the room.
      if op == "list", status == 404 {
        revokeShared(owner, project: project)
      } else if (op == "read" || (op == "project" && (body?["request"] as? Object)?["task"] as? String == "recover")),
        [403, 404].contains(status), let room = body?["sessionId"] as? String {
        revokeShared(owner, project: project, room: room)
        _ = try? await accountRequest("/sessions", ["op": "list", "projectId": project], owner: owner)
      }
      throw Failure.http(status)
    }
  }

  var sharedPin: String {
    get {
      guard let session else { return "" }
      return UserDefaults.standard.string(forKey: "shared." + session.file) ?? ""
    }
    set {
      guard let session else { return }
      let key = "shared." + session.file
      if newValue.isEmpty {
        UserDefaults.standard.removeObject(forKey: key)
      } else {
        UserDefaults.standard.set(newValue, forKey: key)
      }
      sharedSummary = nil
    }
  }

  func refreshSharedProject() async {
    let pin = sharedPin
    let pair = pin.split(separator: ":").map(String.init)
    guard let owner = session, pair.count == 2 else { return }
    do {
      let value = try await accountRequest("/sessions", [
        "op": "project", "sessionId": pair[1], "projectId": pair[0],
        "request": ["task": "recover"]
      ], owner: owner)
      guard owner.file == session?.file, pin == sharedPin else { return }
      let records = (value["history"] as? [Object] ?? []).compactMap { $0["record"] as? Object }
      func latest(_ kind: String) -> Object? {
        records.last { $0["kind"] as? String == kind }
      }
      let point = latest("checkpoint")?["command"] as? String
      sharedSummary = [
        latest("goal")?["text"] as? String ?? "Shared project",
        latest("decision")?["text"] as? String,
        point.map { "Resume " + $0 }
      ].compactMap { $0 }.joined(separator: " · ")
    } catch {
      guard owner.file == session?.file, pin == sharedPin else { return }
      switch error as? Failure {
      case .expired, .http(403), .http(404): sharedSummary = nil
      case .http(405), .http(501): sharedSummary = nil
      case .http(400): sharedSummary = "Shared sessions"
      default: sharedSummary = "Reconnect to shared project"
      }
    }
  }
}
