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
        XCTAssertEqual(search.title, "Searching the web")
        XCTAssertEqual(search.detail, "ferry")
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
