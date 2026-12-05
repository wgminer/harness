import XCTest
@testable import HarnessMobile

final class ChatInputCollapsePolicyTests: XCTestCase {
    func testCollapsedWhenUnfocusedAndNotHeld() {
        XCTAssertTrue(
            ChatInputCollapsePolicy.isCollapsed(
                allowsCollapse: true,
                heldExpanded: false,
                isFocused: false
            )
        )
    }

    func testExpandedWhileFocusedEvenWithHeldFalse() {
        XCTAssertFalse(
            ChatInputCollapsePolicy.isCollapsed(
                allowsCollapse: true,
                heldExpanded: false,
                isFocused: true
            )
        )
    }

    func testExpandedDuringFocusBridge() {
        XCTAssertFalse(
            ChatInputCollapsePolicy.isCollapsed(
                allowsCollapse: true,
                heldExpanded: true,
                isFocused: false
            )
        )
    }

    func testNeverCollapsedWhenCollapseDisallowed() {
        XCTAssertFalse(
            ChatInputCollapsePolicy.isCollapsed(
                allowsCollapse: false,
                heldExpanded: false,
                isFocused: false
            )
        )
    }

    func testCollapsedLabelShowsPlaceholderWhenEmpty() {
        XCTAssertEqual(ChatInputCollapsePolicy.collapsedLabel(draft: ""), "Write a message…")
        XCTAssertEqual(ChatInputCollapsePolicy.collapsedLabel(draft: "   "), "Write a message…")
    }

    func testCollapsedLabelShowsDraftPreview() {
        XCTAssertEqual(ChatInputCollapsePolicy.collapsedLabel(draft: "  hello world  "), "hello world")
    }

    func testReleaseExpandedWheneverUnfocused() {
        XCTAssertTrue(ChatInputCollapsePolicy.shouldReleaseExpanded(isFocused: false))
        XCTAssertFalse(ChatInputCollapsePolicy.shouldReleaseExpanded(isFocused: true))
    }
}
