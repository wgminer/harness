import XCTest
@testable import HarnessMobile

final class TodoistToolTests: XCTestCase {
    override func tearDown() {
        StubProtocol.respond = nil
    }

    func testWithoutTokenReturnsError() async {
        let out = await TodoistTool.execute(name: "todoist_list_tasks", args: [:], token: nil)
        XCTAssertTrue((out["error"] as? String ?? "").contains("not connected"))
    }

    func testShapesTasksAndFlagsMorePages() throws {
        let out = TodoistTool.listPayload([
            "results": [
                ["id": "1", "content": "Ship it", "description": String(repeating: "x", count: 300),
                 "priority": 4, "labels": [String](), "due": ["date": "2026-08-02", "string": "today"], "extra": 1],
                ["content": "no id"],
            ],
            "next_cursor": "abc",
        ], key: "tasks", shape: TodoistTool.shapeTask)
        XCTAssertEqual(out["hasMore"] as? Bool, true)
        let tasks = try XCTUnwrap(out["tasks"] as? [[String: Any]])
        XCTAssertEqual(tasks.count, 1)
        XCTAssertEqual((tasks[0]["description"] as? String)?.count, 281)
        XCTAssertEqual(tasks[0]["due"] as? [String: String], ["date": "2026-08-02", "string": "today"])
        XCTAssertNil(tasks[0]["labels"])
        XCTAssertNil(tasks[0]["extra"])
    }

    func testFilterUsesFilterEndpoint() {
        let filtered = TodoistTool.tasksQuery(["filter": "today | overdue", "project_id": "p1"])
        XCTAssertEqual(filtered.path, "/tasks/filter")
        XCTAssertEqual(filtered.query["query"], "today | overdue")
        XCTAssertEqual(TodoistTool.tasksQuery(["project_id": "p1"]).path, "/tasks")
    }

    func testNewTasksAreCheckedBeforeAnyIsSent() throws {
        XCTAssertThrowsError(try TodoistTool.newTaskBodies(["tasks": [[String: Any]]()]))
        XCTAssertThrowsError(try TodoistTool.newTaskBodies(["tasks": [["content": "ok"], ["content": " "]]]))
        let bodies = try TodoistTool.newTaskBodies([
            "tasks": [["content": " Call Sam ", "due_string": "friday", "project_id": "", "priority": 9]],
        ])
        XCTAssertEqual(
            bodies as NSArray,
            [["content": "Call Sam", "due_string": "friday", "priority": 4]] as NSArray
        )
    }

    func testAddReportsCreatedAndFailedTasks() async {
        StubProtocol.respond = { request, body in
            XCTAssertEqual(request.url?.path, "/api/v1/tasks")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer test-token")
            return body.contains("Bad") ? (400, #"{"error":"Invalid date"}"#) : (200, #"{"id":"7","content":"Good"}"#)
        }
        let out = await TodoistTool.execute(
            name: "todoist_add_tasks",
            args: ["tasks": [["content": "Bad"], ["content": "Good"]]],
            token: "test-token",
            session: StubProtocol.session
        )
        XCTAssertEqual((out["created"] as? [[String: Any]])?.first?["id"] as? String, "7")
        XCTAssertEqual(
            out["failed"] as? [[String: String]],
            [["content": "Bad", "error": "Todoist error (400): Invalid date"]]
        )
    }

    /// Stop lands while the second of three tasks is on its way.
    func testStoppingReportsWhatWasAndWasNotAdded() async {
        let secondSent = expectation(description: "second task sent")
        StubProtocol.respond = { _, body in
            guard body.contains("Two") else { return (200, #"{"id":"1","content":"One"}"#) }
            secondSent.fulfill()
            Thread.sleep(forTimeInterval: 0.3)
            return (200, #"{"id":"2","content":"Two"}"#)
        }
        let work = Task {
            await TodoistTool.execute(
                name: "todoist_add_tasks",
                args: ["tasks": [["content": "One"], ["content": "Two"], ["content": "Three"]]],
                token: "test-token",
                session: StubProtocol.session
            )
        }
        await fulfillment(of: [secondSent], timeout: 5)
        work.cancel()
        let out = await work.value
        XCTAssertEqual((out["created"] as? [[String: Any]])?.compactMap { $0["content"] as? String }, ["One"])
        XCTAssertEqual(out["unconfirmed"] as? [[String: String]], [["content": "Two"]])
        XCTAssertEqual(out["notAdded"] as? [[String: String]], [["content": "Three"]])
        XCTAssertNil(out["failed"])

        let outcome = ToolCallOutcome(ToolCallRecord(toolName: "todoist_add_tasks", payload: out))
        XCTAssertEqual(outcome.state, .stopped)
        XCTAssertEqual(outcome.title, "Stopped after adding 1 of 3 tasks")
        XCTAssertEqual(outcome.detail, "Added: One. Not added: Three. May have been added: Two.")
    }

    @MainActor
    func testSavingATokenOffersTheTools() throws {
        try XCTSkipIf(KeychainStore.hasTodoistToken, "Leaves a real token on this device alone")
        defer { try? KeychainStore.saveTodoistToken("") }
        let names = {
            Set(AssistantToolDefinitions.openAITools(in: FileManager.default.temporaryDirectory).compactMap {
                ($0["function"] as? [String: Any])?["name"] as? String
            })
        }
        XCTAssertFalse(names().contains("todoist_add_tasks"))
        try KeychainStore.saveTodoistToken(" test-token ")
        XCTAssertEqual(KeychainStore.loadTodoistToken(), "test-token")
        XCTAssertTrue(names().contains("todoist_add_tasks"))
    }

    @MainActor
    func testToolsAndPromptFollowTheToken() {
        let dir = FileManager.default.temporaryDirectory
        let offered = { (on: Bool) in
            Set(AssistantToolDefinitions.openAITools(in: dir, includeTodoist: on).compactMap {
                ($0["function"] as? [String: Any])?["name"] as? String
            })
        }
        XCTAssertTrue(offered(true).isSuperset(of: ChatToolDefinitions.todoistToolNames))
        XCTAssertTrue(offered(false).isDisjoint(with: ChatToolDefinitions.todoistToolNames))

        let base = SystemPromptSettings.defaults.ios
        let disconnected = SystemPromptSettings.iosPrompt(base: base, includeWebSearch: true)
        XCTAssertFalse(disconnected.contains("todoist_"))
        XCTAssertTrue(disconnected.contains("Settings > Todoist"))
        XCTAssertTrue(disconnected.contains("(harness://settings/todoist)"))
        let prompt = SystemPromptSettings.iosPrompt(base: base, includeWebSearch: true, includeTodoist: true)
        for name in ChatToolDefinitions.todoistToolNames {
            XCTAssertTrue(prompt.contains(name))
        }
    }
}

private final class StubProtocol: URLProtocol {
    static var respond: ((URLRequest, String) -> (Int, String))?

    static var session: URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        return URLSession(configuration: config)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var body = Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 {
                body.append(contentsOf: buffer[0 ..< count])
            }
            stream.close()
        }
        let (status, reply) = Self.respond?(request, String(decoding: body, as: UTF8.self)) ?? (500, "{}")
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(reply.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}
