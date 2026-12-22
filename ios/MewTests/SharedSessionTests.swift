import XCTest

final class SharedSessionTests: XCTestCase {
  @MainActor func testMissingRouteAndRevokedSessionHaveDifferentStatuses() throws {
    let url = try XCTUnwrap(URL(string: "https://example.invalid/sessions"))
    for (code, mime, expected) in [
      (404, nil, 501),
      (404, "text/html; charset=utf-8", 501),
      (404, "application/json; charset=utf-8", 404),
      (404, "Application/Problem+JSON", 404),
      (403, "text/html", 403),
      (401, "application/json", 401),
      (503, nil, 503),
    ] as [(Int, String?, Int)] {
      let response = try XCTUnwrap(
        HTTPURLResponse(
          url: url, statusCode: code, httpVersion: nil,
          headerFields: mime.map { ["Content-Type": $0] }))
      XCTAssertEqual(Cloud.status(for: "/sessions", response: response), expected)
      XCTAssertEqual(Cloud.status(for: "/runs", response: response), code)
    }
  }

  @MainActor func testSnapshotUsesExactUTF8BytesAndEnforcesByteLimit() {
    XCTAssertEqual(
      SharedSessions.snapshotDigest("Café ☕\n"),
      "5a08ea192444ce2087fdd1918036468fdc81d40376be492a2c61cd862c0a5b3c")
    XCTAssertNil(SharedSessions.snapshotDigest(""))
    let boundary = String(repeating: "🌐", count: 4096)
    XCTAssertEqual(
      SharedSessions.snapshotDigest(boundary),
      "f374e6c4b3c98395200cfa14d55956ce35bfca376c18c05262ac891410512ba1")
    XCTAssertNil(SharedSessions.snapshotDigest(boundary + "a"))
  }
}
