import XCTest

final class ProjectNameTests: XCTestCase {
  func testCompactDestinationsDistinguishForksAndCommonRepositoryPrefixes() {
    let base = "https://github.com/"
    let field = ProjectName(base + "research/field-observations-spring-pacific")
    let winter = ProjectName(base + "research/field-observations-winter-pacific")
    let repositories = [field, winter]
    XCTAssertEqual(field.compact(among: [field]).destination, field.repository)
    XCTAssertEqual(field.compact(among: repositories).destination, "…spring-pacific")
    XCTAssertEqual(winter.compact(among: repositories).destination, "…winter-pacific")

    let forks = [
      "research-east/weather", "research-west/weather", "research-east/climate",
      "research-west/climate",
    ].map { ProjectName(base + $0) }
    XCTAssertEqual(forks[0].compact(among: forks).destination, "…east/weather")
    XCTAssertEqual(forks[1].compact(among: forks).destination, "…west/weather")
    XCTAssertEqual(Set(forks.map { $0.compact(among: forks).destination }).count, forks.count)

    let groups = ["coast-east", "coast-west", "alpine-east", "alpine-west"].map {
      ProjectName(base + "research/" + $0)
    }
    XCTAssertEqual(Set(groups.map { $0.compact(among: groups).destination }).count, groups.count)
  }
}

final class RunUpdateTests: XCTestCase {
  private let run = Run(id: "1", project: "A", prompt: "Read", status: "running")

  func testAllTerminalSpellingsLeaveActiveWork() {
    for status in [
      "Completed", "complete", "succeeded", "success", "done", "Cancelled", "canceled",
      "timed_out", "expired", "failed", "error",
    ] {
      var item = run
      item.status = status
      XCTAssertFalse(item.active, status)
      XCTAssertEqual(item.cancelled, ["Cancelled", "canceled"].contains(status), status)
      XCTAssertEqual(
        item.failure != nil, ["timed_out", "expired", "failed", "error"].contains(status), status)
    }
    XCTAssertTrue(run.active)
  }

  func testIdenticalPollIsIgnoredButNewProgressAndCancellationArrive() throws {
    XCTAssertNil(try run.update(status: "running", events: [], result: nil))
    let events: [[String: Any]] = [
      ["seq": 2, "text": "Read"], ["seq": 1, "type": "Open"],
    ]
    let reading = try XCTUnwrap(run.update(status: "running", events: events, result: nil))
    XCTAssertEqual(reading.progress, "Open\nRead")
    XCTAssertNil(try reading.update(status: "running", events: events.reversed(), result: nil))
    let stopped = try XCTUnwrap(reading.update(status: "cancelled", events: events, result: nil))
    XCTAssertTrue(stopped.cancelled)
    XCTAssertFalse(stopped.active)
    XCTAssertEqual(stopped.progress, reading.progress)
  }

  func testPartialAndFinalResultsSurviveRepeatedPolls() throws {
    let partial = try XCTUnwrap(run.update(status: "running", events: [], result: "Partial"))
    XCTAssertNil(try partial.update(status: "running", events: [], result: NSNull()))
    XCTAssertNil(try partial.update(status: "running", events: [], result: "Partial"))
    let finished = try XCTUnwrap(
      partial.update(status: "completed", events: [], result: ["b": 2, "a": 1]))
    XCTAssertFalse(finished.active)
    XCTAssertNil(try finished.update(status: "completed", events: [], result: ["a": 1, "b": 2]))
    XCTAssertEqual(
      try JSONDecoder().decode([String: Int].self, from: Data(finished.result.utf8)),
      ["a": 1, "b": 2])
  }
}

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
