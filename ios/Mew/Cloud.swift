import Foundation
import Security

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
  var active: Bool {
    ![
      "completed", "complete", "succeeded", "success", "failed", "error", "cancelled", "canceled",
      "done", "expired", "timed_out",
    ].contains(status.lowercased())
  }
}

struct Timeline: Codable {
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

struct Session: Codable {
  let token: String
  var file = UUID().uuidString
  var url: URL { URL.applicationSupportDirectory.appending(path: file) }

  static func query(_ fixture: Bool) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Bundle.main.bundleIdentifier!,
      kSecAttrAccount as String: fixture ? "fixture" : "cloud",
    ]
  }

  static func read(_ fixture: Bool) throws -> Session? {
    var query = query(fixture)
    query[kSecReturnData as String] = true
    var value: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = value as? Data else { throw Failure.storage }
    return try JSONDecoder().decode(Session.self, from: data)
  }

  func save(_ fixture: Bool) throws {
    var item = Self.query(fixture)
    item[kSecValueData as String] = try JSONEncoder().encode(self)
    item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw Failure.storage }
  }

  func clear(_ fixture: Bool) throws {
    if FileManager.default.fileExists(atPath: url.path) {
      try FileManager.default.removeItem(at: url)
    }
    guard SecItemDelete(Self.query(fixture) as CFDictionary) == errSecSuccess else {
      throw Failure.storage
    }
  }
}

enum Failure: Error { case invalid, storage, expired }
typealias Object = [String: Any]

final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

@MainActor
final class Cloud {
  let origin = "https://app.nuanced.dev"
  private let http = URLSession(
    configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
  #if DEBUG
    let fixture = ProcessInfo.processInfo.arguments.contains("-fixture")
    let mock = Fixture()
  #else
    let fixture = false
  #endif

  static func path(_ id: String) throws -> String {
    guard id.wholeMatch(of: /[a-zA-Z0-9_:-][a-zA-Z0-9_.:-]*/) != nil else { throw Failure.invalid }
    return "/runs/" + id.replacingOccurrences(of: ":", with: "%3A")
  }

  func request(_ path: String, _ body: [String: String]? = nil, token: String? = nil) async throws
    -> Object
  {
    guard let url = URL(string: origin + "/api/mew/v1" + path) else { throw Failure.invalid }
    var request = URLRequest(url: url, timeoutInterval: 20)
    request.httpShouldHandleCookies = false
    if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
    if let body {
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONEncoder().encode(body)
    }
    #if DEBUG
      if fixture { return try mock.handle(request) }
    #endif
    let (data, response) = try await http.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    if status == 401 { throw Failure.expired }
    guard (200..<300).contains(status) else { throw Failure.invalid }
    if status == 204 { return [:] }
    guard let value = try JSONSerialization.jsonObject(with: data) as? Object else {
      throw Failure.invalid
    }
    return value
  }
}
