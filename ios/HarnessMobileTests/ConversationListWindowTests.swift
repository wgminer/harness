import XCTest
@testable import HarnessMobile

final class LongPullTrackerTests: XCTestCase {
    func testFiresOncePastTheThresholdAndCountsOnlyTravelPastTheTop() {
        var tracker = LongPullTracker()
        // Scrolling back up to the top does not count toward the pull.
        XCTAssertFalse(tracker.update(fingerY: 400, isPastTop: false))
        XCTAssertFalse(tracker.update(fingerY: 410, isPastTop: true))
        XCTAssertTrue(tracker.isPulling)
        XCTAssertFalse(tracker.update(fingerY: 409 + LongPullTracker.threshold, isPastTop: true))
        XCTAssertTrue(tracker.update(fingerY: 410 + LongPullTracker.threshold, isPastTop: true))
        XCTAssertFalse(tracker.update(fingerY: 500 + LongPullTracker.threshold, isPastTop: true))
        tracker.end()
        XCTAssertFalse(tracker.isPulling)
    }
}

final class ConversationListWindowTests: XCTestCase {
    func testDefaultsMatchDesktopSidebarWindow() {
        XCTAssertEqual(ConversationListWindow.pageSize, 25)
    }

    func testVisibleItemsPrefixesWhenNotSearching() {
        let items = Array(1...25)
        XCTAssertEqual(
            ConversationListWindow.visibleItems(items, limit: 20, searching: false),
            Array(1...20)
        )
    }

    func testVisibleItemsShowsAllWhileSearching() {
        let items = Array(1...25)
        XCTAssertEqual(
            ConversationListWindow.visibleItems(items, limit: 20, searching: true),
            items
        )
    }

    func testShowsMoreOnlyWhenTruncatedAndNotSearching() {
        XCTAssertTrue(
            ConversationListWindow.showsMoreControl(totalCount: 25, visibleCount: 20, searching: false)
        )
        XCTAssertFalse(
            ConversationListWindow.showsMoreControl(totalCount: 25, visibleCount: 20, searching: true)
        )
        XCTAssertFalse(
            ConversationListWindow.showsMoreControl(totalCount: 20, visibleCount: 20, searching: false)
        )
    }

    func testNextLimitCapsAtTotal() {
        XCTAssertEqual(ConversationListWindow.nextLimit(current: 25, totalCount: 60), 50)
        XCTAssertEqual(ConversationListWindow.nextLimit(current: 50, totalCount: 60), 60)
    }
}
