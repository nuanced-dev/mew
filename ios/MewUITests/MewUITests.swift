import QuartzCore
import XCTest

final class MewUITests: XCTestCase {
  @MainActor func capture(_ name: String) {
    let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    image.name = name
    image.lifetime = .keepAlways
    add(image)
  }

  @MainActor func testLargeTextAndReducedMotion() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-fixture", "-exercise", "-largeDark", "-reduceMotion"]
    app.launch()
    XCTAssertTrue(
      app.staticTexts["Suggest a short introduction for this project."].waitForExistence(
        timeout: 12))
    capture("large")
    try app.performAccessibilityAudit(for: [.sufficientElementDescription, .trait])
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

  @MainActor func testCloudFlow() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-fixture", "-exercise", "-interactive"]
    app.launch()
    XCTAssertTrue(app.staticTexts["What does the README say?"].waitForExistence(timeout: 12))
    let field = app.descendants(matching: .any)["composer"].firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 3))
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
    capture("running")
    active.tap()
    capture("work")
    app.buttons["Done"].firstMatch.tap()
    app.buttons["Cancel"].firstMatch.tap()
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
    if app.buttons["Navigation"].exists { app.buttons["Navigation"].tap() }
    XCTAssertTrue(app.buttons["Documents"].waitForExistence(timeout: 4))
    app.buttons["Documents"].tap()
    let editor = app.textViews.firstMatch
    XCTAssertTrue(editor.waitForExistence(timeout: 4))
    editor.tap()
    editor.typeText("A **short** note")
    app.buttons["Close"].tap()
    app.buttons["Keep draft"].tap()
    XCTAssertTrue(app.buttons["Close"].waitForNonExistence(timeout: 4))
    if app.buttons["Navigation"].exists { app.buttons["Navigation"].tap() }
    XCTAssertTrue(app.buttons["Documents"].waitForExistence(timeout: 4))
    app.buttons["Documents"].tap()
    XCTAssertTrue(app.buttons["Preview"].waitForExistence(timeout: 4))
    app.buttons["Preview"].tap()
    XCTAssertTrue(app.staticTexts["A short note"].waitForExistence(timeout: 3))
    capture("document")
    app.buttons["Close"].tap()
    app.buttons["Discard"].tap()
    XCTAssertTrue(app.buttons["Close"].waitForNonExistence(timeout: 4))
    if app.buttons["Navigation"].exists { app.buttons["Navigation"].tap() }
    XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 4))
    app.buttons["Settings"].tap()
    XCTAssertTrue(app.buttons["Refresh runs"].waitForExistence(timeout: 4))
    capture("settings")
    app.buttons["Done"].firstMatch.tap()
  }
}
