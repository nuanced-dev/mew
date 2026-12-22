import Foundation
import Security

struct Session: Codable {
  let token: String
  var file = UUID().uuidString
  private static let directory = URL.applicationSupportDirectory
  var url: URL { Self.directory.appending(path: file) }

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

  func clearToken(_ fixture: Bool) throws {
    guard SecItemDelete(Self.query(fixture) as CFDictionary) == errSecSuccess else {
      throw Failure.storage
    }
  }
}

enum Failure: Error, Equatable { case invalid, storage, expired, accessLost(Int), http(Int) }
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

  func request(_ path: String, _ body: Object? = nil, token: String? = nil) async throws
    -> Object
  {
    guard let url = URL(string: origin + (path.hasPrefix("/api/canvas/") ? path : "/api/mew/v1" + path)) else { throw Failure.invalid }
    var request = URLRequest(url: url, timeoutInterval: 20)
    request.httpShouldHandleCookies = false
    if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
    if let body {
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
    }
    #if DEBUG
      if fixture { return try mock.handle(request) }
    #endif
    let (data, response) = try await http.data(for: request)
    let status = Self.status(for: path, response: response)
    // A proxy challenge or generic JSON error does not establish revocation.
    if [401, 403, 404].contains(status),
      let detail = (try? JSONSerialization.jsonObject(with: data) as? Object)?["error"] as? String {
      if status == 401 && ["Session is invalid.", "Pair Mew to continue."].contains(detail) {
        throw Failure.expired
      }
      if path == "/sessions" && ((status == 404 && detail == "Session unavailable.")
        || (status == 403 && detail == "Permission denied.")) {
        throw Failure.accessLost(status)
      }
    }
    guard (200..<300).contains(status) else { throw Failure.http(status) }
    if status == 204 { return [:] }
    guard let value = try JSONSerialization.jsonObject(with: data) as? Object else {
      throw Failure.invalid
    }
    return value
  }

  static func status(for path: String, response: URLResponse) -> Int {
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    // A missing route on older servers must not clear a saved session like a JSON revocation.
    guard path == "/sessions", status == 404 else { return status }
    let mime = response.mimeType?.lowercased() ?? ""
    return mime.hasSuffix("/json") || mime.hasSuffix("+json") ? status : 501
  }
}
