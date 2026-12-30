//! Todoist tools for chat, over the Todoist API v1 with a personal token.
//! Mirrored on iOS in `ios/HarnessMobile/Chat/TodoistTool.swift`.

use std::time::Duration;

use reqwest::{Client, RequestBuilder};
use serde_json::{json, Map, Value};
use tokio_util::sync::CancellationToken;

use crate::credentials::{get_credential, CredentialKey};

const API_BASE: &str = "https://api.todoist.com/api/v1";
const PAGE_LIMIT: &str = "200";
const DESCRIPTION_MAX_CHARS: usize = 280;
const MAX_NEW_TASKS: usize = 50;
const TIMEOUT: Duration = Duration::from_secs(30);

pub async fn execute(name: &str, args: &Value, cancel: &CancellationToken) -> Value {
    let Some(token) = get_credential(CredentialKey::TodoistApiToken) else {
        return json!({ "error": "Todoist is not connected. Add an API token in System → Connections." });
    };
    execute_at(API_BASE, token.trim(), name, args, cancel).await
}

async fn execute_at(base: &str, token: &str, name: &str, args: &Value, cancel: &CancellationToken) -> Value {
    let client = Client::new();
    if name == "todoist_add_tasks" {
        return add_tasks(&client, base, token, args, cancel)
            .await
            .unwrap_or_else(|error| json!({ "error": error }));
    }
    tokio::select! {
        found = look_up(&client, base, token, name, args) => found.unwrap_or_else(|error| json!({ "error": error })),
        _ = cancel.cancelled() => json!({ "stopped": true }),
    }
}

async fn look_up(client: &Client, base: &str, token: &str, name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "todoist_list_projects" => {
            let request = client.get(format!("{base}/projects")).query(&[("limit", PAGE_LIMIT)]);
            send(request, token).await.map(|raw| list_payload(&raw, "projects", shape_project))
        }
        "todoist_list_tasks" => {
            let (path, query) = tasks_query(args);
            let request = client.get(format!("{base}{path}")).query(&query);
            send(request, token).await.map(|raw| list_payload(&raw, "tasks", shape_task))
        }
        _ => Err(format!("Unknown Todoist tool: {name}")),
    }
}

async fn send(request: RequestBuilder, token: &str) -> Result<Value, String> {
    let response = request
        .bearer_auth(token)
        .timeout(TIMEOUT)
        .send()
        .await
        .map_err(|err| err.to_string())?;
    let status = response.status();
    let raw: Value = response.json().await.unwrap_or(Value::Null);
    if status.is_success() {
        return Ok(raw);
    }
    if matches!(status.as_u16(), 401 | 403) {
        return Err("Todoist rejected the API token. Check it in Settings.".into());
    }
    let detail = text(&raw, "error").or_else(|| text(&raw, "message"));
    Err(format!(
        "Todoist error ({}): {}",
        status.as_u16(),
        detail.as_deref().unwrap_or("request failed")
    ))
}

fn tasks_query(args: &Value) -> (&'static str, Vec<(&'static str, String)>) {
    let mut query = vec![("limit", PAGE_LIMIT.to_string())];
    if let Some(filter) = text(args, "filter") {
        query.push(("query", filter));
        return ("/tasks/filter", query);
    }
    if let Some(project_id) = text(args, "project_id") {
        query.push(("project_id", project_id));
    }
    ("/tasks", query)
}

/// Each task is its own request, so one bad task does not lose the others.
/// Adds tasks one at a time. Stop ends it between tasks; a task already on its way may still land.
/// The payload has the same shape as `TodoistTool.swift` on iOS.
async fn add_tasks(
    client: &Client,
    base: &str,
    token: &str,
    args: &Value,
    cancel: &CancellationToken,
) -> Result<Value, String> {
    let bodies = new_task_bodies(args)?;
    let mut created = Vec::new();
    let mut failed = Vec::new();
    let mut not_added = Vec::new();
    let mut unconfirmed = Vec::new();
    for body in bodies {
        if cancel.is_cancelled() {
            not_added.push(json!({ "content": body["content"] }));
            continue;
        }
        let sent = tokio::select! {
            sent = send(client.post(format!("{base}/tasks")).json(&body), token) => sent,
            _ = cancel.cancelled() => {
                unconfirmed.push(json!({ "content": body["content"] }));
                continue;
            }
        };
        match sent {
            Ok(raw) => created.push(shape_task(&raw).unwrap_or_else(|| json!({ "content": body["content"] }))),
            Err(error) => failed.push(json!({ "content": body["content"], "error": error })),
        }
    }
    let mut out = json!({ "created": created });
    if !failed.is_empty() {
        out["failed"] = json!(failed);
    }
    if !not_added.is_empty() || !unconfirmed.is_empty() {
        out["stopped"] = json!(true);
    }
    if !not_added.is_empty() {
        out["notAdded"] = json!(not_added);
    }
    if !unconfirmed.is_empty() {
        out["unconfirmed"] = json!(unconfirmed);
    }
    Ok(out)
}

fn new_task_bodies(args: &Value) -> Result<Vec<Value>, String> {
    let tasks = args.get("tasks").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    if tasks.is_empty() {
        return Err("todoist_add_tasks requires at least one task".into());
    }
    if tasks.len() > MAX_NEW_TASKS {
        return Err(format!("Add at most {MAX_NEW_TASKS} tasks per call. Nothing was added."));
    }
    tasks
        .iter()
        .map(|task| {
            let content = text(task, "content").ok_or("Every task needs content. Nothing was added.")?;
            let mut body = Map::from_iter([("content".to_string(), json!(content))]);
            for key in ["description", "due_string", "project_id"] {
                if let Some(value) = text(task, key) {
                    body.insert(key.into(), json!(value));
                }
            }
            if let Some(priority) = task.get("priority").and_then(Value::as_i64) {
                body.insert("priority".into(), json!(priority.clamp(1, 4)));
            }
            Ok(Value::Object(body))
        })
        .collect()
}

fn list_payload(raw: &Value, key: &str, shape: fn(&Value) -> Option<Value>) -> Value {
    let rows = raw.get("results").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    let mut out = json!({ key: rows.iter().filter_map(shape).collect::<Vec<_>>() });
    if text(raw, "next_cursor").is_some() {
        out["hasMore"] = json!(true);
    }
    out
}

fn shape_project(raw: &Value) -> Option<Value> {
    Some(json!({ "id": text(raw, "id")?, "name": text(raw, "name").unwrap_or_default() }))
}

/// Only the fields the model needs, so a long list stays small.
fn shape_task(raw: &Value) -> Option<Value> {
    let mut out = Map::from_iter([
        ("id".to_string(), json!(text(raw, "id")?)),
        ("content".to_string(), json!(text(raw, "content").unwrap_or_default())),
    ]);
    if let Some(description) = text(raw, "description") {
        let mut short: String = description.chars().take(DESCRIPTION_MAX_CHARS).collect();
        if short.len() < description.len() {
            short.push('…');
        }
        out.insert("description".into(), json!(short));
    }
    if let Some(project_id) = text(raw, "project_id") {
        out.insert("projectId".into(), json!(project_id));
    }
    if let Some(priority) = raw.get("priority").and_then(Value::as_i64) {
        out.insert("priority".into(), json!(priority));
    }
    if let Some(labels) = raw.get("labels").and_then(Value::as_array).filter(|l| !l.is_empty()) {
        out.insert("labels".into(), json!(labels));
    }
    if let Some(due) = raw.get("due").filter(|due| due.is_object()) {
        out.insert("due".into(), json!({ "date": due["date"], "string": due["string"] }));
    }
    Some(Value::Object(out))
}

/// A trimmed, non-empty string field.
fn text(raw: &Value, key: &str) -> Option<String> {
    let value = raw.get(key)?.as_str()?.trim();
    (!value.is_empty()).then(|| value.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn shapes_a_task_and_flags_more_pages() {
        let raw = json!({
            "results": [
                { "id": "1", "content": "Ship it", "description": "x".repeat(300), "project_id": "p1",
                  "labels": [], "priority": 4, "due": { "date": "2026-08-02", "string": "today" }, "extra": 1 },
                { "content": "no id" }
            ],
            "next_cursor": "abc"
        });
        let out = list_payload(&raw, "tasks", shape_task);
        assert_eq!(out["hasMore"], json!(true));
        assert_eq!(out["tasks"].as_array().unwrap().len(), 1);
        let task = &out["tasks"][0];
        assert_eq!(task["due"], json!({ "date": "2026-08-02", "string": "today" }));
        assert_eq!(task["description"].as_str().unwrap().chars().count(), DESCRIPTION_MAX_CHARS + 1);
        assert!(task.get("labels").is_none() && task.get("extra").is_none());
    }

    #[test]
    fn a_filter_uses_the_filter_endpoint() {
        let (path, query) = tasks_query(&json!({ "filter": "today | overdue", "project_id": "p1" }));
        assert_eq!(path, "/tasks/filter");
        assert!(query.contains(&("query", "today | overdue".into())));
        assert_eq!(tasks_query(&json!({ "project_id": "p1" })).0, "/tasks");
    }

    #[test]
    fn new_tasks_are_checked_before_any_is_sent() {
        assert!(new_task_bodies(&json!({ "tasks": [] })).is_err());
        assert!(new_task_bodies(&json!({ "tasks": [{ "content": "ok" }, { "content": " " }] })).is_err());
        assert_eq!(
            new_task_bodies(&json!({ "tasks": [{ "content": " Call Sam ", "due_string": "friday", "project_id": "", "priority": 9 }] })).unwrap(),
            vec![json!({ "content": "Call Sam", "due_string": "friday", "priority": 4 })]
        );
    }

    #[tokio::test]
    async fn add_reports_created_and_failed_tasks() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            loop {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                let mut buf = [0u8; 4096];
                while !request.ends_with(b"}") {
                    let n = socket.read(&mut buf).await.unwrap();
                    if n == 0 {
                        break;
                    }
                    request.extend_from_slice(&buf[..n]);
                }
                let request = String::from_utf8_lossy(&request).to_string();
                assert!(request.starts_with("POST /tasks "));
                assert!(request.to_lowercase().contains("authorization: bearer test-token"));
                let (status, body) = if request.contains("Bad") {
                    ("400 Bad Request", r#"{"error":"Invalid date"}"#)
                } else {
                    ("200 OK", r#"{"id":"7","content":"Good"}"#)
                };
                let reply = format!(
                    "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                socket.write_all(reply.as_bytes()).await.unwrap();
            }
        });
        let args = json!({ "tasks": [{ "content": "Bad" }, { "content": "Good" }] });
        let out = execute_at(&base, "test-token", "todoist_add_tasks", &args, &CancellationToken::new()).await;
        assert_eq!(out["created"], json!([{ "id": "7", "content": "Good" }]));
        assert_eq!(out["failed"], json!([{ "content": "Bad", "error": "Todoist error (400): Invalid date" }]));
    }

    #[tokio::test]
    async fn stop_leaves_the_rest_of_the_tasks_unsent() {
        // Accepts the first task and never answers, so Stop lands while it is on its way.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let cancel = CancellationToken::new();
        let stop = cancel.clone();
        let server = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            stop.cancel();
            let another = tokio::time::timeout(Duration::from_millis(300), listener.accept()).await;
            drop(socket);
            another.is_ok()
        });
        let args = json!({ "tasks": [{ "content": "First" }, { "content": "Second" }] });
        let out = execute_at(&base, "test-token", "todoist_add_tasks", &args, &cancel).await;
        assert_eq!(
            out,
            json!({
                "created": [],
                "stopped": true,
                "unconfirmed": [{ "content": "First" }],
                "notAdded": [{ "content": "Second" }],
            })
        );
        assert!(!server.await.unwrap(), "a second task was sent after Stop");
    }
}
