import QuartzCore
import UIKit
import XCTest

final class MewUITests: XCTestCase {
  @MainActor func capture(_ name: String) {
    let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    image.name = name
    image.lifetime = .keepAlways
    add(image)
  }

  @MainActor private func auditHome(_ app: XCUIApplication) throws {
    try app.performAccessibilityAudit(
      for: [.contrast, .hitRegion, .sufficientElementDescription, .trait])
  }

  @MainActor private func rotate(_ app: XCUIApplication, to orientation: UIDeviceOrientation) {
    XCUIDevice.shared.orientation = orientation
    // The device orientation can change before the app's controls have moved.
    let window = app.windows.firstMatch
    let rotated = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        let frame = window.frame
        return orientation.isLandscape ? frame.width > frame.height : frame.height > frame.width
      }, object: window)
    XCTAssertEqual(XCTWaiter.wait(for: [rotated], timeout: 8), .completed)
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
    let name = app.buttons["projectPicker"].label
    XCTAssertTrue(name.contains("pacific-northwest"))
    capture("large")
    try auditHome(app)
    app.buttons["projectPicker"].tap()
    let details = app.descendants(matching: .any)["Selected project URL"].firstMatch
    XCTAssertTrue(details.waitForExistence(timeout: 5))
    if app.windows.firstMatch.frame.width < 500 {
      // The underlying composer exposes the same full destination.
      let choice = app.cells.buttons.matching(NSPredicate(format: "label == %@", name)).firstMatch
      XCTAssertTrue(choice.waitForExistence(timeout: 5))
      XCTAssertTrue(choice.isSelected)
      XCTAssertTrue(choice.isHittable)
      let caption = UIFont.preferredFont(forTextStyle: .caption1)
      let body = UIFont.preferredFont(forTextStyle: .body)
      XCTAssertGreaterThanOrEqual(choice.frame.height, caption.lineHeight + 2 * body.lineHeight)
      try app.performAccessibilityAudit(for: [.textClipped, .contrast])
      capture("wrappedProject")
    }
    details.tap()
    app.swipeUp()
    let address = app.descendants(matching: .any).matching(
      NSPredicate(
        format: "label BEGINSWITH 'https://github.com/' AND label ENDSWITH 'pacific-northwest'")
    ).firstMatch
    XCTAssertTrue(address.waitForExistence(timeout: 5))
    capture("projectAddress")
    app.buttons["Cancel"].firstMatch.tap()
    let use = app.buttons["Use project"]
    XCTAssertTrue(use.waitForNonExistence(timeout: 5))

    // Check the enabled action on the raised dark sheet. Closing the keyboard
    // must preserve the address for review until an explicit choice.
    app.buttons["projectPicker"].tap()
    let url = app.textFields["Repository URL"]
    XCTAssertTrue(url.waitForExistence(timeout: 6))
    url.tap()
    let typed = "https://github.com/octocat/Docs"
    url.typeText(typed)
    XCTAssertTrue(use.isEnabled && use.isHittable)
    XCTAssertEqual(url.value as? String, typed)
    capture("projectReadyDark")
    try auditHome(app)
    app.buttons["Dismiss keyboard"].firstMatch.tap()
    let preview = app.buttons["Edit repository URL"]
    XCTAssertTrue(preview.waitForExistence(timeout: 5))
    XCTAssertEqual(preview.value as? String, typed)
    let clear = app.buttons["Clear address"]
    XCTAssertTrue(clear.waitForExistence(timeout: 5))
    XCTAssertTrue(use.isHittable && clear.isHittable)
    XCTAssertFalse(details.exists)
    capture("projectReviewDark")
    try auditHome(app)
    clear.tap()
    XCTAssertTrue(clear.waitForNonExistence(timeout: 5))
    XCTAssertTrue(details.waitForExistence(timeout: 5))
    XCTAssertFalse(use.isEnabled)
    capture("projectListRestored")
    try auditHome(app)
    app.buttons["Cancel"].firstMatch.tap()
    XCTAssertTrue(use.waitForNonExistence(timeout: 5))
    XCTAssertEqual(app.buttons["projectPicker"].label, name)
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

  @MainActor func testPinnedProjectLeavesRoomForRecoveryAndCancel() throws {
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
    try auditHome(app)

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
    try auditHome(app)
    retry.tap()
    let cancel = app.buttons["Cancel"].firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 6))
    XCTAssertTrue(cancel.isHittable)
    XCTAssertTrue(app.buttons["activeWork"].isHittable)
    XCTAssertFalse(summary.exists)
    capture("pinnedRunning")
    try auditHome(app)

    app.buttons["activeWork"].tap()
    let done = app.buttons["Done"].firstMatch
    XCTAssertTrue(done.waitForExistence(timeout: 5))
    XCTAssertTrue(done.isHittable)
    capture("darkWork")
    try auditHome(app)
    done.tap()
    XCTAssertTrue(done.waitForNonExistence(timeout: 5))
    XCTAssertTrue(cancel.isHittable)

    // Sending replaces the editor. An earlier run must still be reachable
    // if the next request times out in landscape.
    let next = "Check the report"
    field.tap()
    field.typeText(next)
    defer { XCUIDevice.shared.orientation = .portrait }
    rotate(app, to: .landscapeLeft)
    // Reopening the keyboard can resize the transcript twice, first as
    // the controls move inline and then as the keyboard takes its space.
    app.buttons["Dismiss keyboard"].tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
    field.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, next)
    XCTAssertTrue(cancel.isHittable)
    XCTAssertGreaterThanOrEqual(cancel.frame.minY, 0)
    XCTAssertLessThanOrEqual(cancel.frame.maxY, field.frame.minY)
    capture("reopenedKeyboard")
    app.buttons["Send cloud run"].tap()
    XCTAssertTrue(retry.waitForExistence(timeout: 6))
    XCTAssertTrue(app.buttons["activeWork"].isHittable)
    XCTAssertTrue(cancel.isHittable)
    if UIDevice.current.userInterfaceIdiom == .phone {
      XCTAssertTrue(app.buttons["Navigation"].isHittable)
    }
    XCTAssertTrue(retry.isHittable && app.buttons["Dismiss"].isHittable)
    capture("pendingWhileRunning")
    try auditHome(app)
    rotate(app, to: .portrait)
    XCTAssertTrue(cancel.isHittable && app.buttons["activeWork"].isHittable)
    XCTAssertTrue(retry.isHittable && app.buttons["Dismiss"].isHittable)
    capture("pendingPortrait")
    try auditHome(app)
    app.buttons["Dismiss"].tap()
    let restore = app.buttons["Return to draft"]
    XCTAssertTrue(restore.waitForExistence(timeout: 5))
    restore.tap()
    XCTAssertTrue(field.waitForExistence(timeout: 6))
    XCTAssertEqual(field.value as? String, next)
    XCTAssertTrue(cancel.isHittable)
    cancel.tap()
    XCTAssertTrue(summary.waitForExistence(timeout: 6))
    XCTAssertEqual(field.value as? String, next)
    XCTAssertTrue(summary.isHittable)
    XCTAssertFalse(app.buttons["activeWork"].exists)
    let confirmation = app.staticTexts["Cancelled"]
    XCTAssertTrue(confirmation.waitForExistence(timeout: 4))
    XCTAssertLessThanOrEqual(confirmation.frame.maxY, summary.frame.minY)
    capture("pinnedCancelled")
    try auditHome(app)
  }

  @MainActor func testMaximumTextKeepsCancellationAboveTheSharedProject() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = [
      "-fixture", "-exercise", "-interactive", "-pinnedProject", "-largeDark", "-maximumType",
    ]
    app.launch()
    let summary = app.buttons.matching(
      NSPredicate(format: "label CONTAINS 'Compare weather station readings'")
    ).firstMatch
    XCTAssertTrue(summary.waitForExistence(timeout: 12))
    let earlier = app.staticTexts["What does the README say?"]
    XCTAssertTrue(earlier.isHittable)
    capture("maximumHome")
    try auditHome(app)

    let field = app.textFields["composer"]
    field.tap()
    field.typeText("Keep the measurements")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    app.buttons["Send cloud run"].tap()
    let retry = app.buttons["Retry submission"]
    XCTAssertTrue(retry.waitForExistence(timeout: 6))
    // The offline response can arrive while the keyboard is still leaving.
    // Check the final recovery layout as well as the earlier prompt at full size.
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
    let warning = app.staticTexts["Delivery unconfirmed. Retry uses the same request."]
    let dismiss = app.buttons["Dismiss"]
    XCTAssertTrue(warning.isHittable && retry.isHittable && dismiss.isHittable)
    XCTAssertLessThanOrEqual(warning.frame.maxY, retry.frame.minY)
    XCTAssertLessThanOrEqual(retry.frame.maxX, dismiss.frame.minX)
    XCTAssertLessThanOrEqual(dismiss.frame.maxY, app.windows.firstMatch.frame.maxY)
    XCTAssertFalse(summary.exists)
    capture("maximumDelivery")
    try auditHome(app)
    retry.tap()
    let cancel = app.buttons["Cancel"].firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 8))
    XCTAssertTrue(cancel.isHittable)
    XCTAssertLessThanOrEqual(cancel.frame.maxY, app.buttons["activeWork"].frame.minY)
    try auditHome(app)
    cancel.tap()
    XCTAssertTrue(summary.waitForExistence(timeout: 8))
    let status = app.staticTexts["Cancelled"].firstMatch
    XCTAssertTrue(status.isHittable && summary.isHittable)
    XCTAssertLessThanOrEqual(status.frame.maxY, summary.frame.minY)
    capture("maximumCancelled")
    try auditHome(app)
  }

  @MainActor func testDraftSurvivesRotationWithConversationInView() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-fixture", "-exercise", "-interactive", "-longProject"]
    app.launch()
    let reply = app.staticTexts["The README contains one line, Hello World!"]
    XCTAssertTrue(reply.waitForExistence(timeout: 12))
    let field = app.textFields["composer"]
    field.tap()
    field.typeText("Check the project")

    defer { XCUIDevice.shared.orientation = .portrait }
    rotate(app, to: .landscapeLeft)
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    XCTAssertTrue(reply.isHittable)
    XCTAssertLessThan(reply.frame.maxY, field.frame.minY)
    XCTAssertTrue(app.buttons["projectPicker"].isHittable)
    XCTAssertTrue(app.buttons["Send cloud run"].isHittable)
    field.typeText(" introduction")
    XCTAssertEqual(field.value as? String, "Check the project introduction")
    capture("landscapeKeyboard")
    app.buttons["Dismiss keyboard"].tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "Check the project introduction")

    // Relaunch in landscape and verify the draft before changing projects.
    app.terminate()
    app.launchArguments = ["-fixture", "-interactive", "-longProject"]
    app.launch()
    XCTAssertTrue(field.waitForExistence(timeout: 12))
    XCTAssertTrue(reply.waitForExistence(timeout: 5))
    XCTAssertGreaterThan(app.windows.firstMatch.frame.width, app.windows.firstMatch.frame.height)
    XCTAssertEqual(field.value as? String, "Check the project introduction")
    capture("landscapeRestored")

    // A long URL used to push the project action underneath the keyboard.
    let picker = app.buttons["projectPicker"]
    picker.tap()
    let address = app.textFields["Repository URL"]
    XCTAssertTrue(address.waitForExistence(timeout: 5))
    address.tap()
    let keyboard = app.keyboards.firstMatch
    XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
    let project = "octocat/weather-trends-between-the-coast-and-the-mountain-stations"
    address.typeText("https://github.com/" + project)
    let use = app.buttons["Use project"]
    XCTAssertTrue(use.waitForExistence(timeout: 5))
    XCTAssertTrue(use.isHittable)
    XCTAssertLessThanOrEqual(use.frame.maxY, keyboard.frame.minY)
    XCTAssertLessThanOrEqual(address.frame.maxY, keyboard.frame.minY)
    capture("landscapeProject")
    app.buttons["Dismiss keyboard"].firstMatch.tap()
    XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
    let edit = app.buttons["Edit repository URL"]
    XCTAssertTrue(edit.waitForExistence(timeout: 5))
    XCTAssertEqual(edit.value as? String, "https://github.com/" + project)
    capture("landscapeAddress")
    edit.tap()
    XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
    XCTAssertEqual(address.value as? String, "https://github.com/" + project)
    address.typeText("\n")
    XCTAssertTrue(use.waitForNonExistence(timeout: 5))
    XCTAssertEqual(picker.label, project)
    XCTAssertNotEqual(field.value as? String, "Check the project introduction")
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
    let status = lobby.staticTexts["No sessions or invitations yet."]
    XCTAssertTrue(status.waitForExistence(timeout: 6))
    XCTAssertTrue(status.isHittable)
    // The same status area reports a failed restore. Keep it above the introduction.
    let heading = lobby.descendants(matching: .any)["Open a shared project"].firstMatch
    XCTAssertTrue(heading.exists)
    XCTAssertLessThanOrEqual(status.frame.maxY, heading.frame.minY)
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

  @MainActor func testFreshFixtureAfterInterruptedRequest() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-fixture", "-exercise", "-interactive"]
    app.launch()
    let field = app.textFields["composer"]
    XCTAssertTrue(field.waitForExistence(timeout: 12))
    field.tap()
    field.typeText("Review the draft")
    app.buttons["Send cloud run"].tap()
    let retry = app.buttons["Retry submission"]
    XCTAssertTrue(retry.waitForExistence(timeout: 5))
    app.terminate()

    // A new exercise starts with a new request even if the last test
    // stopped before confirming delivery.
    app.launchArguments = ["-fixture", "-exercise"]
    app.launch()
    XCTAssertTrue(app.staticTexts["Cancelled"].waitForExistence(timeout: 12))
    XCTAssertFalse(retry.exists)
    XCTAssertTrue(field.exists)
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

  @MainActor func testCloudFlow() throws {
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
    try auditHome(app)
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
    try auditHome(app)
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
    try auditHome(app)
    active.tap()
    let workItem = app.buttons.matching(
      NSPredicate(format: "label CONTAINS 'Review the README'")
    ).firstMatch
    XCTAssertTrue(workItem.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Done"].firstMatch.isHittable)
    capture("work")
    try auditHome(app)
    workItem.tap()
    XCTAssertTrue(workItem.waitForNonExistence(timeout: 5))
    XCTAssertTrue(cancel.isHittable)
    active.tap()
    XCTAssertTrue(workItem.waitForExistence(timeout: 5))
    workItem.tap()
    XCTAssertTrue(workItem.waitForNonExistence(timeout: 5))
    XCTAssertTrue(cancel.isHittable)
    cancel.tap()
    XCTAssertTrue(active.waitForNonExistence(timeout: 5))
    capture("finished")
    try auditHome(app)
    app.buttons["projectPicker"].tap()
    XCTAssertTrue(app.buttons["Use project"].waitForExistence(timeout: 3))
    capture("projects")
    try auditHome(app)
    let url = app.textFields["Repository URL"]
    // A tap just below the placeholder should focus the editor too.
    url.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
      .withOffset(CGVector(dx: 0, dy: 19)).tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    url.typeText("https://github.com/octocat/Docs")
    let use = app.buttons["Use project"]
    XCTAssertTrue(use.isEnabled && use.isHittable)
    capture("projectReady")
    try auditHome(app)
    use.tap()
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
