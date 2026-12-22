import QuartzCore
import XCTest

final class MewUITests: XCTestCase {
  @MainActor func capture(_ name: String) {
    let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    image.name = name
    image.lifetime = .keepAlways
    add(image)
  }

  @MainActor private func open(_ name: String, in app: XCUIApplication) {
    let destination = app.descendants(matching: .any)[name].firstMatch
    if app.buttons["Navigation"].exists {
      app.buttons["Navigation"].tap()
    } else if !destination.exists || !destination.isHittable {
      // In portrait, some iPadOS versions initially collapse the sidebar.
      let toggle = app.buttons.matching(
        NSPredicate(format: "label CONTAINS[c] 'sidebar' OR label CONTAINS[c] 'side bar'")
      ).firstMatch
      if toggle.exists { toggle.tap() }
    }
    XCTAssertTrue(destination.waitForExistence(timeout: 8), "Missing destination \(name)")
    destination.tap()
  }

  @MainActor func testLargeTextAndReducedMotion() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-fixture", "-exercise", "-largeDark", "-reduceMotion", "-longProject"]
    app.launch()
    XCTAssertTrue(
      app.staticTexts["Suggest a short introduction for this project."].waitForExistence(
        timeout: 12))
    XCTAssertTrue(app.buttons["projectPicker"].label.contains("pacific-northwest"))
    capture("large")
    try app.performAccessibilityAudit(for: [.sufficientElementDescription, .trait])
    app.buttons["projectPicker"].tap()
    let details = app.descendants(matching: .any)["Selected project URL"].firstMatch
    XCTAssertTrue(details.waitForExistence(timeout: 5))
    details.tap()
    app.swipeUp()
    let address = app.descendants(matching: .any).matching(
      NSPredicate(
        format: "label BEGINSWITH 'https://github.com/' AND label ENDSWITH 'pacific-northwest'")
    ).firstMatch
    XCTAssertTrue(address.waitForExistence(timeout: 5))
    capture("projectAddress")
    app.buttons["Cancel"].firstMatch.tap()
    XCTAssertTrue(app.buttons["Use project"].waitForNonExistence(timeout: 5))
    let field = app.textFields["composer"]
    field.tap()
    field.typeText("Check the next draft")
    capture("largekeyboard")
    app.buttons["Dismiss keyboard"].tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 4))
    app.terminate()
    app.launchArguments = ["-fixture"]
    app.launch()
    XCTAssertTrue(field.waitForExistence(timeout: 6))
    XCTAssertTrue((field.value as? String)?.contains("next draft") == true)
  }

  @MainActor func testPinnedProjectLeavesRoomForRecoveryAndCancel() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = [
      "-fixture", "-exercise", "-interactive", "-pinnedProject", "-longProject", "-largeDark",
    ]
    app.launch()
    let summary = app.buttons.matching(
      NSPredicate(format: "label CONTAINS 'Compare weather station readings'")
    ).firstMatch
    XCTAssertTrue(summary.waitForExistence(timeout: 12))
    XCTAssertTrue(summary.label.contains("Quarterly report"))
    capture("pinned")

    let field = app.textFields["composer"]
    field.tap()
    field.typeText("Review the climate data")
    XCTAssertFalse(summary.exists)
    app.buttons["Send cloud run"].tap()
    let retry = app.buttons["Retry submission"]
    XCTAssertTrue(retry.waitForExistence(timeout: 5))
    XCTAssertFalse(summary.exists)
    XCTAssertTrue(
      app.staticTexts["Delivery unconfirmed. Retry uses the same request."].isHittable)
    XCTAssertTrue(retry.isHittable && app.buttons["Dismiss"].isHittable)
    capture("pinnedRetry")
    retry.tap()
    let cancel = app.buttons["Cancel"].firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 6))
    XCTAssertTrue(cancel.isHittable)
    XCTAssertTrue(app.buttons["activeWork"].isHittable)
    XCTAssertFalse(summary.exists)
    capture("pinnedRunning")
    cancel.tap()
    XCTAssertTrue(summary.waitForExistence(timeout: 6))
    XCTAssertTrue(summary.isHittable)
    XCTAssertFalse(app.buttons["activeWork"].exists)
    let confirmation = app.staticTexts["Cancelled"]
    XCTAssertTrue(confirmation.waitForExistence(timeout: 4))
    XCTAssertLessThanOrEqual(confirmation.frame.maxY, summary.frame.minY)
    capture("pinnedCancelled")
  }

  @MainActor func testSharedSessionsOpensWithoutMovingTheHomeDraft() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-fixture", "-exercise", "-interactive"]
    app.launch()
    let field = app.textFields["composer"]
    XCTAssertTrue(field.waitForExistence(timeout: 12))
    let draft = "Keep this Home draft"
    field.tap()
    field.typeText(draft)
    app.buttons["Dismiss keyboard"].tap()
    open("Shared sessions", in: app)
    let lobby = app.webViews.firstMatch
    XCTAssertTrue(lobby.waitForExistence(timeout: 8))
    let done = lobby.buttons["Done"].firstMatch
    XCTAssertTrue(done.waitForExistence(timeout: 6))
    let project = lobby.buttons["Weather stations · member"]
    XCTAssertTrue(project.waitForExistence(timeout: 6))
    XCTAssertTrue(lobby.buttons["Tide charts · owner"].exists)
    XCTAssertFalse(lobby.descendants(matching: .any)[draft].firstMatch.exists)
    capture("sharedSessions")
    project.tap()
    XCTAssertTrue(lobby.staticTexts["No sessions or invitations yet."].waitForExistence(timeout: 6))
    XCTAssertFalse(lobby.buttons["Create session"].exists)
    capture("memberProject")
    lobby.buttons["All projects"].tap()
    let owned = lobby.buttons["Tide charts · owner"]
    XCTAssertTrue(owned.waitForExistence(timeout: 6))
    owned.tap()
    XCTAssertTrue(lobby.buttons["Create session"].waitForExistence(timeout: 6))
    capture("ownedProject")
    done.tap()
    XCTAssertTrue(lobby.waitForNonExistence(timeout: 6))
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, draft)
  }

  @MainActor func testSharedDraftAndUncertainDeliverySurviveRelaunch() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-fixture", "-exercise", "-interactive", "-sessionRetry"]
    app.launch()
    let web = app.webViews.firstMatch
    let field = web.textViews.firstMatch
    let done = web.buttons["Done"].firstMatch
    let retry = web.buttons["Retry same request"].firstMatch
    XCTAssertTrue(app.textFields["composer"].waitForExistence(timeout: 15))
    open("Shared sessions", in: app)
    let room = web.buttons["Station checks · member"]
    XCTAssertTrue(room.waitForExistence(timeout: 8))
    room.tap()
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    field.tap()
    field.typeText("Compare readings")
    done.tap()
    XCTAssertTrue(web.waitForNonExistence(timeout: 8))
    open("Shared sessions", in: app)
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    XCTAssertEqual(field.value as? String, "Compare readings")
    web.buttons["Send"].firstMatch.tap()
    XCTAssertTrue(retry.waitForExistence(timeout: 8))
    app.terminate()
    app.launchArguments = ["-fixture", "-interactive", "-sessionRetry"]
    app.launch()
    XCTAssertTrue(app.textFields["composer"].waitForExistence(timeout: 12))
    open("Shared sessions", in: app)
    XCTAssertTrue(retry.waitForExistence(timeout: 8))
    XCTAssertEqual(field.value as? String, "Compare readings")
    capture("restoredUnconfirmed")
    retry.tap()
    XCTAssertTrue(retry.waitForNonExistence(timeout: 8))
    done.tap()
    XCTAssertTrue(web.waitForNonExistence(timeout: 8))
    open("Shared sessions", in: app)
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    XCTAssertFalse(retry.exists)
    XCTAssertNotEqual(field.value as? String, "Compare readings")
  }

  @MainActor func testFirstUseAndInterruptedSend() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-fixture", "-firstUse"]
    app.launch()
    let signIn = app.buttons["Sign in to Nuanced"]
    XCTAssertTrue(signIn.waitForExistence(timeout: 6))
    capture("welcome")
    signIn.tap()
    let field = app.textFields["composer"]
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    capture("empty")
    field.tap()
    field.typeText("Check the license")
    app.buttons["Choose project before sending"].tap()
    let url = app.textFields["Repository URL"]
    XCTAssertTrue(url.waitForExistence(timeout: 4))
    url.tap()
    url.typeText("https://github.com/octocat")
    XCTAssertFalse(app.buttons["Use project"].isEnabled)
    url.typeText("/Hello-World")
    app.buttons["Use project"].tap()
    XCTAssertTrue(app.buttons["Use project"].waitForNonExistence(timeout: 4))
    XCTAssertTrue((field.value as? String)?.contains("license") == true)
    app.buttons["Send cloud run"].tap()
    XCTAssertTrue(app.buttons["Retry submission"].waitForExistence(timeout: 5))
    app.terminate()
    app.launchArguments = ["-fixture"]
    app.launch()
    let retry = app.buttons["Retry submission"]
    XCTAssertTrue(retry.waitForExistence(timeout: 6))
    capture("recovered")
    retry.tap()
    XCTAssertTrue(app.buttons["activeWork"].waitForExistence(timeout: 5))
    app.buttons["Cancel"].firstMatch.tap()
    XCTAssertTrue(app.buttons["activeWork"].waitForNonExistence(timeout: 6))
  }

  @MainActor func testHistoryAndFailureRecovery() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-fixture", "-exercise", "-failure"]
    app.launch()
    let review = app.buttons["Run failed · Review request"]
    XCTAssertTrue(review.waitForExistence(timeout: 12))
    capture("failed")
    let field = app.textFields["composer"]
    field.tap()
    field.typeText("Keep this draft")
    app.buttons["Dismiss keyboard"].tap()
    review.tap()
    let append = app.buttons["Append to existing draft"]
    XCTAssertTrue(append.waitForExistence(timeout: 5))
    capture("failureDetails")
    append.tap()
    XCTAssertTrue(append.waitForNonExistence(timeout: 4))
    let text = field.value as? String ?? ""
    XCTAssertTrue(text.hasPrefix("Keep this draft"))
    XCTAssertTrue(text.hasSuffix("What does the README say?"))
    open("History", in: app)
    let row = app.buttons.matching(
      NSPredicate(format: "label CONTAINS 'What does the README say?'")
    ).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 4))
    row.tap()
    let jump = app.buttons["Show in conversation"]
    XCTAssertTrue(jump.waitForExistence(timeout: 4))
    XCTAssertTrue(app.staticTexts["Opening the repository…"].exists)
    capture("history")
    jump.tap()
    XCTAssertTrue(jump.waitForNonExistence(timeout: 4))
    XCTAssertTrue(review.exists)
  }

  @MainActor func testCloudFlow() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-fixture", "-exercise", "-interactive"]
    app.launch()
    XCTAssertTrue(app.staticTexts["What does the README say?"].waitForExistence(timeout: 12))
    let field = app.descendants(matching: .any)["composer"].firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 3))
    XCTAssertFalse(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'Completed'")).firstMatch
        .exists)
    XCTAssertTrue(app.staticTexts["The README contains one line, Hello World!"].exists)
    capture("home")
    field.tap()
    let start = CACurrentMediaTime()
    field.typeText("Review the README")
    print("Typing seconds", CACurrentMediaTime() - start)
    XCTAssertTrue((field.value as? String)?.contains("Review") == true)
    capture("keyboard")
    app.buttons["Send cloud run"].tap()
    let retry = app.buttons["Retry submission"]
    XCTAssertTrue(retry.waitForExistence(timeout: 4))
    XCTAssertTrue(
      app.staticTexts["Delivery unconfirmed. Retry uses the same request."].isHittable)
    XCTAssertGreaterThanOrEqual(retry.frame.height, 44)
    XCTAssertGreaterThanOrEqual(app.buttons["Dismiss"].frame.height, 44)
    capture("retry")
    app.buttons["Dismiss"].tap()
    app.buttons["Return to draft"].tap()
    XCTAssertTrue(field.waitForExistence(timeout: 4))
    XCTAssertTrue((field.value as? String)?.contains("Review") == true)
    app.buttons["Send cloud run"].tap()
    XCTAssertTrue(retry.waitForExistence(timeout: 4))
    retry.tap()
    let active = app.buttons["activeWork"]
    XCTAssertTrue(active.waitForExistence(timeout: 4))
    XCTAssertEqual(app.buttons.matching(identifier: "activeWork").count, 1)
    XCTAssertTrue(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Reading README.md'")).firstMatch
        .exists)
    let cancel = app.buttons["Cancel"].firstMatch
    XCTAssertGreaterThanOrEqual(cancel.frame.height, 44)
    XCTAssertGreaterThanOrEqual(cancel.frame.width, 44)
    capture("running")
    active.tap()
    let workItem = app.buttons.matching(
      NSPredicate(format: "label CONTAINS 'Review the README'")
    ).firstMatch
    XCTAssertTrue(workItem.waitForExistence(timeout: 5))
    capture("work")
    workItem.tap()
    XCTAssertTrue(workItem.waitForNonExistence(timeout: 5))
    XCTAssertTrue(cancel.isHittable)
    cancel.tap()
    XCTAssertTrue(active.waitForNonExistence(timeout: 5))
    capture("finished")
    app.buttons["projectPicker"].tap()
    XCTAssertTrue(app.buttons["Use project"].waitForExistence(timeout: 3))
    capture("projects")
    let url = app.textFields["Repository URL"]
    url.tap()
    url.typeText("https://github.com/octocat/Docs")
    app.buttons["Use project"].tap()
    XCTAssertTrue(app.buttons["Use project"].waitForNonExistence(timeout: 4))
    XCTAssertTrue(app.buttons["projectPicker"].label.contains("octocat/Docs"))
    open("Documents", in: app)
    let editor = app.textViews["Markdown text"]
    XCTAssertTrue(editor.waitForExistence(timeout: 4))
    editor.tap()
    app.buttons["Heading"].tap()
    editor.typeText("Field notes\n\nA **short** note\n\n")
    app.buttons["Bullet list"].tap()
    editor.typeText("Compare the first two samples")
    XCTAssertTrue((editor.value as? String)?.hasPrefix("## Field notes") == true)
    XCTAssertTrue((editor.value as? String)?.contains("- Compare") == true)
    capture("editing")
    app.buttons["Close"].tap()
    XCTAssertTrue(app.buttons["Keep draft"].waitForExistence(timeout: 4))
    capture("keep")
    app.buttons["Keep draft"].tap()
    XCTAssertTrue(app.buttons["Close"].waitForNonExistence(timeout: 4))
    open("Documents", in: app)
    XCTAssertTrue(app.buttons["Preview"].waitForExistence(timeout: 4))
    app.buttons["Preview"].tap()
    XCTAssertTrue(app.staticTexts["A short note"].waitForExistence(timeout: 3))
    XCTAssertTrue(app.staticTexts["Field notes"].exists)
    capture("document")
    app.buttons["Close"].tap()
    XCTAssertTrue(app.buttons["Discard"].waitForExistence(timeout: 4))
    capture("discard")
    app.buttons["Discard"].tap()
    XCTAssertTrue(app.buttons["Close"].waitForNonExistence(timeout: 4))
    app.terminate()
    app.launchArguments = ["-fixture"]
    app.launch()
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    open("Documents", in: app)
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertTrue((editor.value as? String ?? "").isEmpty)
    capture("discarded")
    app.buttons["Close"].tap()
    XCTAssertTrue(app.buttons["Close"].waitForNonExistence(timeout: 4))
    open("Settings", in: app)
    XCTAssertTrue(app.buttons["Refresh runs"].waitForExistence(timeout: 4))
    capture("settings")
    app.buttons["Done"].firstMatch.tap()
  }
}
