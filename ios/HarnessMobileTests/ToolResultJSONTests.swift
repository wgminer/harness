import XCTest
@testable import HarnessMobile

final class ToolResultJSONTests: XCTestCase {
    func testEncodeErrorSerializesErrorKey() {
        let raw = ToolResultJSON.encodeError("tool failed")
        let data = raw.data(using: .utf8)!
        let object = try! JSONSerialization.jsonObject(with: data) as! [String: Any]
        XCTAssertEqual(object["error"] as? String, "tool failed")
    }

    func testMaxToolCallIterationsMatchesRustCap() {
        XCTAssertEqual(OpenAIClient.maxToolCallIterations, 10)
    }
}

final class ToolCallOutcomeTests: XCTestCase {
    private func outcome(_ name: String, _ payload: [String: Any], running: Bool = false) -> ToolCallOutcome {
        ToolCallOutcome(ToolCallRecord(toolName: name, payload: payload, isRunning: running))
    }

    func testRunningSaysWhatItIsDoing() {
        let search = outcome("web_search", ["query": "ferry"], running: true)
        XCTAssertEqual(search.state, .running)
        XCTAssertEqual(search.title, "Searching the web for “ferry”")
        let add = outcome("todoist_add_tasks", ["tasks": [["content": "One"], ["content": "Two"]]], running: true)
        XCTAssertEqual(add.title, "Adding 2 tasks to Todoist")
    }

    func testFailuresAreNotReportedAsDone() {
        let search = outcome("web_search", ["query": "ferry", "results": [Any](), "error": "Timed out"])
        XCTAssertEqual(search.state, .failed)
        XCTAssertEqual(search.title, "Web search failed")
        XCTAssertEqual(search.detail, "Timed out")

        let failed = [["content": "Two", "error": "Invalid date"]]
        let partial = outcome("todoist_add_tasks", ["created": [["content": "One"]], "failed": failed])
        XCTAssertEqual(partial.state, .partial)
        XCTAssertEqual(partial.title, "Added 1 of 2 tasks to Todoist")
        XCTAssertEqual(partial.detail, "Not added: Two. Invalid date")
        XCTAssertEqual(outcome("todoist_add_tasks", ["created": [Any](), "failed": failed]).state, .failed)
    }

    func testOnlyLookupsThatWorkedFold() {
        XCTAssertTrue(outcome("web_search", ["results": [Any]()]).canFold)
        XCTAssertFalse(outcome("web_search", ["error": "Timed out"]).canFold)
        XCTAssertFalse(outcome("web_search", ["stopped": true]).canFold)
        XCTAssertFalse(outcome("todoist_add_tasks", ["created": [["content": "One"]]]).canFold)
    }

    func testLookupsSayWhatTheyFound() {
        XCTAssertEqual(outcome("web_search", ["results": [["title": "A"]]]).title, "Read 1 web result")
        XCTAssertEqual(outcome("web_search", ["query": "ferry", "results": [Any]()]).title, "No web results for “ferry”")
        XCTAssertEqual(outcome("todoist_list_tasks", ["tasks": [Any]()]).title, "No matching tasks in Todoist")
        XCTAssertEqual(
            outcome("todoist_list_tasks", ["tasks": [["content": "A"], ["content": "B"]]]).title,
            "Found 2 tasks in Todoist"
        )
        XCTAssertTrue(outcome("get_datetime", ["formatted": "now"]).isHidden)
        XCTAssertFalse(outcome("get_datetime", ["error": "Invalid timezone"]).isHidden)
    }

    func testWebResultsOnlyLinkToWebPages() {
        let call = ToolCallRecord(toolName: "web_search", payload: ["results": [
            ["title": "Good", "url": "https://ferry.example/times"],
            ["title": "Bad", "url": "harness://record"],
        ]])
        let results = ToolCallOutcome.results(call)
        XCTAssertEqual(results[0].target, .web(URL(string: "https://ferry.example/times")!))
        XCTAssertEqual(results[0].detail, "ferry.example")
        XCTAssertNil(results[1].target)
    }

    func testReceiptListsEveryTask() {
        let rows = ToolCallOutcome.taskRows(ToolCallRecord(toolName: "todoist_add_tasks", payload: [
            "created": [["id": "7", "content": "One"]],
            "unconfirmed": [["content": "Two"]],
            "failed": [["content": "Three", "error": "Invalid date"]],
            "notAdded": [["content": "Four"]],
        ]))
        XCTAssertEqual(rows.map(\.title), ["One", "Two", "Three", "Four"])
        XCTAssertEqual(rows.map(\.detail), [nil, "May have been added", "Not added. Invalid date", "Not added"])
        XCTAssertEqual(rows[0].url?.absoluteString, "https://app.todoist.com/app/task/7")
        XCTAssertNil(rows[1].url)
    }

    func testProblemsOfferTheRightFix() {
        let rejected = outcome("todoist_add_tasks", ["error": "Todoist rejected the API token. Check it in Settings."])
        XCTAssertEqual(rejected.fix, .openTodoistSettings)
        XCTAssertFalse(rejected.isReceipt)
        XCTAssertEqual(
            outcome("web_search", ["query": "ferry", "error": "Timed out"]).fix,
            .ask(label: "Search again", message: "Search the web again for “ferry”.")
        )
        XCTAssertEqual(
            outcome("todoist_add_tasks", ["created": [["content": "One"]], "failed": [["content": "Two"]]]).fix,
            .ask(label: "Try again", message: "Try adding this to Todoist again: Two")
        )
        XCTAssertNil(outcome("web_search", ["stopped": true]).fix)
    }

    func testDueDatesReadNaturally() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-30T22:00:00Z"))
        let due = { ToolCallOutcome.dueText($0, now: now, calendar: calendar) }
        XCTAssertEqual(due("2026-12-30"), "Today")
        XCTAssertEqual(due("2026-12-31"), "Tomorrow")
        XCTAssertEqual(due("2027-01-02"), "Saturday")
        XCTAssertEqual(due("2027-01-09"), "Jan 9")
        // 02:00 UTC on the 1st is still the evening of the 31st in New York.
        XCTAssertEqual(due("2027-01-01T02:00:00Z")?.hasPrefix("Tomorrow, 9:00"), true)
        XCTAssertNil(due("whenever"))
    }

    func testOlderCallsKeepTheirLabel() {
        let old = outcome("note_create", ["id": "n1"])
        XCTAssertEqual(old.state, .done)
        XCTAssertEqual(old.title, "Created note")
    }

    func testSummaryKeepsTheOrderToolsRan() {
        let calls = ["web_search", "get_datetime", "web_search"].map { ToolCallRecord(toolName: $0, payload: nil) }
        XCTAssertEqual(ToolCallLabels.summarize(calls), "Searched the web (2), Checked date & time")
    }

    func testCutOffRepliesTellTheModelWhatWasAdded() throws {
        let call = ToolCallRecord(toolName: "todoist_add_tasks", payload: ["created": [["content": "One"]]])
        XCTAssertFalse(call.isCutOff)
        let saved = try JSONDecoder().decode(
            ToolCallRecord.self,
            from: JSONEncoder().encode(call.markedCutOff)
        )
        XCTAssertTrue(saved.isCutOff)
        XCTAssertEqual(
            ToolCallOutcome.interruptedNote([saved]),
            "[This reply was cut off. Todoist: Added: One.]"
        )
    }

    func testLiveFieldsAreNotSaved() throws {
        let live = ToolCallRecord(toolName: "web_search", payload: ["query": "a"], callId: "1", isRunning: true)
        let json = String(decoding: try JSONEncoder().encode(live), as: UTF8.self)
        XCTAssertFalse(json.contains("callId"))
        XCTAssertFalse(json.contains("isRunning"))
    }

    @MainActor
    func testStoppedLookupIsNotSavedAsAnError() {
        let payload = ChatService.stoppedPayload(
            name: "web_search", args: ["query": "ferry"], result: ["error": "cancelled"]
        )
        XCTAssertNil(payload["error"])
        XCTAssertEqual(outcome("web_search", payload).title, "Stopped searching the web")
    }
}
