import XCTest

final class TimelineStoreTests: XCTestCase {
  private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
  private var url: URL { folder.appending(path: "fixture") }
  private let store = TimelineStore()

  override func tearDownWithError() throws {
    if FileManager.default.fileExists(atPath: folder.path) {
      try FileManager.default.removeItem(at: folder)
    }
  }

  private func edit(_ field: TimelineStore.Field, _ value: String?) {
    _ = store.enqueue(field, text: value, at: url) { XCTFail("Unexpected draft write failure") }
  }

  func testEditsSurviveRelaunchWithoutAFullSave() throws {
    edit(.message, "Draft before choosing a project")
    edit(.document, "Text 🌿")
    // Reading on the same serial queue waits for the enqueued edits only.
    _ = try store.restore(from: url)
    XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
    let restored = try TimelineStore().restore(from: url)
    XCTAssertEqual(restored.draft, "Draft before choosing a project")
    XCTAssertEqual(restored.documentDraft, "Text 🌿")
    for field in TimelineStore.Field.allCases {
      let path = url.appendingPathExtension(field.rawValue)
      XCTAssertEqual(
        try path.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    }
  }

  func testUpgradeAndStaleEditsCannotReviveSubmittedText() throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    try Data(#"{"runs":[],"project":"old","draft":"existing draft"}"#.utf8).write(to: url)
    var timeline = try store.restore(from: url)
    XCTAssertEqual(timeline.draft, "existing draft")
    edit(.message, "Send me")
    timeline = try store.restore(from: url)
    let message = url.appendingPathExtension("message")
    let before = try Data(contentsOf: message)
    timeline.pending = Submission(project: timeline.project, prompt: timeline.draft)
    timeline.draft = ""
    try store.save(timeline, at: url)
    // Simulate termination between replacing the full snapshot and pruning the journal.
    try before.write(to: message)
    let restored = try TimelineStore().restore(from: url)
    XCTAssertEqual(restored.draft, "")
    XCTAssertEqual(restored.pending?.prompt, "Send me")
    XCTAssertEqual(restored.pending?.requestId, timeline.pending?.requestId)
  }

  func testProgressProjectSwitchAndClearingRespectWriteOrder() throws {
    var timeline = Timeline()
    timeline.select("A")
    timeline.draft = "First"
    try store.save(timeline, at: url)
    edit(.message, "Unsaved")
    timeline = try store.restore(from: url)
    timeline.select("B")
    store.saveProgress(timeline, at: url) { XCTFail("Unexpected save failure") }
    edit(.message, "Another draft")
    edit(.document, "Temporary")
    edit(.document, nil)
    var restored = try store.restore(from: url)
    XCTAssertEqual(restored.project, "B")
    XCTAssertEqual(restored.draft, "Another draft")
    XCTAssertNil(restored.documentDraft)
    restored.select("A")
    XCTAssertEqual(restored.draft, "Unsaved")
    edit(.message, "Queued before sign-out")
    try store.clear(at: url)
    XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath: folder.path).isEmpty)
  }

  func testWriteFailureIsReported() throws {
    try Data().write(to: folder)
    let reported = expectation(description: "Report a non-writable draft location")
    _ = store.enqueue(.message, text: "Test", at: url) { reported.fulfill() }
    wait(for: [reported], timeout: 3)
  }
}
