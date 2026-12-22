import XCTest

final class MarkdownTests: XCTestCase {
  func testFormattingAndUnformattingDoNotSplitEmoji() {
    let source = "Notes 🧑🏽‍💻 today"
    let range = (source as NSString).range(of: "🧑🏽‍💻")
    let bold = MarkdownAction.bold.edit(in: source, selection: range)
    let result = (source as NSString).replacingCharacters(in: bold.range, with: bold.replacement)
    XCTAssertEqual(result, "Notes **🧑🏽‍💻** today")
    let plain = MarkdownAction.bold.edit(in: result, selection: bold.selection)
    XCTAssertEqual(
      (result as NSString).replacingCharacters(in: plain.range, with: plain.replacement), source)
    XCTAssertEqual(plain.selection, range)
  }

  func testLinkSelectsURLAndListsPreserveLineBreak() {
    let link = MarkdownAction.link.edit(in: "Mew", selection: NSRange(location: 0, length: 3))
    XCTAssertEqual((link.replacement as NSString).substring(with: link.selection), "https://")
    let rows = "One\nTwo\nThree"
    let list = MarkdownAction.list.edit(in: rows, selection: NSRange(location: 1, length: 5))
    XCTAssertEqual(
      (rows as NSString).replacingCharacters(in: list.range, with: list.replacement),
      "- One\n- Two\nThree")
    let checked = MarkdownAction.check.edit(in: "", selection: NSRange(location: 0, length: 0))
    XCTAssertEqual(checked.replacement, "- [ ] ")
    XCTAssertEqual(checked.selection, NSRange(location: 6, length: 0))
  }

  func testPreviewKeepsSourceInCodeFences() {
    let input =
      "# Plan\n\n- [x] Test\n- [ ] Release\n> Quote\n1. One\n---\n~~~swift\n  # Code\n~~~\nEnd"
    XCTAssertEqual(
      MarkdownBlock.parse(input),
      [
        .heading(1, "Plan"), .item("☑", "Test"), .item("☐", "Release"), .quote("Quote"),
        .item("1.", "One"),
        .rule, .code("  # Code"), .text("End"),
      ])
  }
}
