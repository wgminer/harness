use s3::bucket::Bucket;
use s3::creds::Credentials;
use s3::error::S3Error;
use s3::region::Region;
use serde::{Deserialize, Serialize};

use crate::sync::remote_index::REMOTE_FORMAT;

/// Format 1 fixed key, from before bundles were content-addressed. Read only.
pub const LEGACY_BUNDLE_OBJECT_NAME: &str = "bundle.json.gz";
pub const MANIFEST_OBJECT_NAME: &str = "manifest.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    pub version: i32,
    pub revision: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_revision: Option<String>,
    pub updated_at: i64,
    /// Format 2: hash of the index object. Format 1: hash of the bundle. The field keeps
    /// its name so format 1 clients stop with an error instead of seeing an empty remote.
    pub bundle_hash: String,
}

#[derive(Debug, Clone)]
pub struct R2Config {
    pub account_id: String,
    pub bucket: String,
    pub prefix: String,
    pub access_key_id: String,
    pub secret_access_key: String,
}

pub fn normalize_r2_prefix(prefix: &str) -> String {
    let trimmed = prefix.trim().trim_start_matches('/');
    if trimmed.is_empty() {
        return "harness/".into();
    }
    if trimmed.ends_with('/') {
        trimmed.to_string()
    } else {
        format!("{trimmed}/")
    }
}

pub fn r2_endpoint(account_id: &str) -> String {
    format!("https://{}.r2.cloudflarestorage.com", account_id.trim())
}

/// Content-addressed object name for a bundle hash (`bundle-<sha256>.json.gz`).
pub fn content_addressed_bundle_object_name(bundle_hash: &str) -> String {
    format!("bundle-{bundle_hash}.json.gz")
}

fn object_key(prefix: &str, name: &str) -> String {
    format!("{}{name}", normalize_r2_prefix(prefix))
}

fn is_not_found_error(err: &str) -> bool {
    err.contains("404") || err.contains("NoSuchKey") || err.contains("Not Found")
}

/// The manifest plus the ETag that lets a later write fail if another device wrote first.
#[derive(Debug, Clone)]
pub struct RemoteManifest {
    pub manifest: BackupManifest,
    pub etag: Option<String>,
}

enum Backend {
    S3(Box<Bucket>),
    #[cfg(test)]
    Memory(std::sync::Mutex<std::collections::BTreeMap<String, Vec<u8>>>),
}

pub struct RemoteBackupStore {
    backend: Backend,
    prefix: String,
}

impl RemoteBackupStore {
    pub fn new(config: R2Config) -> Result<Self, String> {
        let endpoint = r2_endpoint(&config.account_id);
        let region = Region::Custom {
            region: "auto".into(),
            endpoint,
        };
        let credentials = Credentials::new(
            Some(config.access_key_id.trim()),
            Some(config.secret_access_key.as_str()),
            None,
            None,
            None,
        )
        .map_err(|e| e.to_string())?;

        let bucket = Bucket::new(config.bucket.trim(), region, credentials)
            .map_err(|e| e.to_string())?
            .with_path_style();

        Ok(Self {
            backend: Backend::S3(bucket),
            prefix: normalize_r2_prefix(&config.prefix),
        })
    }

    #[cfg(test)]
    pub fn in_memory() -> Self {
        Self {
            backend: Backend::Memory(Default::default()),
            prefix: normalize_r2_prefix(""),
        }
    }

    fn key(&self, name: &str) -> String {
        object_key(&self.prefix, name)
    }

    async fn get_with_etag(&self, name: &str) -> Result<Option<(Vec<u8>, Option<String>)>, String> {
        match &self.backend {
            Backend::S3(bucket) => match bucket.get_object(self.key(name)).await {
                Ok(data) => {
                    let etag = data
                        .headers()
                        .into_iter()
                        .find(|(key, _)| key.eq_ignore_ascii_case("etag"))
                        .map(|(_, value)| value);
                    Ok(Some((data.to_vec(), etag)))
                }
                Err(err) => {
                    let msg = err.to_string();
                    if is_not_found_error(&msg) {
                        Ok(None)
                    } else {
                        Err(msg)
                    }
                }
            },
            #[cfg(test)]
            Backend::Memory(objects) => Ok(objects.lock().unwrap().get(&self.key(name)).map(|bytes| {
                (bytes.clone(), Some(crate::sync::bundle::hash_bundle_bytes(bytes)))
            })),
        }
    }

    /// `None` when the object does not exist.
    pub async fn get(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        Ok(self.get_with_etag(name).await?.map(|(bytes, _)| bytes))
    }

    pub async fn put(&self, name: &str, bytes: &[u8]) -> Result<(), String> {
        match &self.backend {
            Backend::S3(bucket) => bucket
                .put_object_with_content_type(self.key(name), bytes, "application/gzip")
                .await
                .map(|_| ())
                .map_err(|e| e.to_string()),
            #[cfg(test)]
            Backend::Memory(objects) => {
                objects.lock().unwrap().insert(self.key(name), bytes.to_vec());
                Ok(())
            }
        }
    }

    pub async fn delete(&self, name: &str) -> Result<(), String> {
        match &self.backend {
            Backend::S3(bucket) => bucket
                .delete_object(self.key(name))
                .await
                .map(|_| ())
                .map_err(|e| e.to_string()),
            #[cfg(test)]
            Backend::Memory(objects) => {
                objects.lock().unwrap().remove(&self.key(name));
                Ok(())
            }
        }
    }

    /// Names (without the configured prefix) of every object starting with `name_prefix`.
    pub async fn list(&self, name_prefix: &str) -> Result<Vec<String>, String> {
        let keys: Vec<String> = match &self.backend {
            Backend::S3(bucket) => bucket
                .list(self.key(name_prefix), None)
                .await
                .map_err(|e| e.to_string())?
                .into_iter()
                .flat_map(|page| page.contents)
                .map(|object| object.key)
                .collect(),
            #[cfg(test)]
            Backend::Memory(objects) => objects.lock().unwrap().keys().cloned().collect(),
        };
        let wanted = self.key(name_prefix);
        Ok(keys
            .into_iter()
            .filter(|key| key.starts_with(&wanted))
            .filter_map(|key| key.strip_prefix(&self.prefix).map(str::to_string))
            .collect())
    }

    pub async fn read_manifest(&self) -> Result<Option<RemoteManifest>, String> {
        let Some((bytes, etag)) = self.get_with_etag(MANIFEST_OBJECT_NAME).await? else {
            return Ok(None);
        };
        // An unreadable manifest is an error, not an empty remote: treating it as empty
        // would push over whatever is there.
        let manifest: BackupManifest = serde_json::from_slice(&bytes)
            .map_err(|e| format!("The sync manifest could not be read: {e}"))?;
        if manifest.version > REMOTE_FORMAT.manifest_version {
            return Err("This backup was written by a newer Harness. Update this app to sync.".into());
        }
        Ok(Some(RemoteManifest { manifest, etag }))
    }

    /// Write the manifest only if it is still the one `replacing` describes (or still
    /// absent). Returns false when another device wrote first.
    pub async fn write_manifest(
        &self,
        manifest: &BackupManifest,
        replacing: Option<&RemoteManifest>,
    ) -> Result<bool, String> {
        let bytes = serde_json::to_vec_pretty(manifest).map_err(|e| e.to_string())?;
        match &self.backend {
            Backend::S3(bucket) => {
                let (header, value) = match replacing {
                    None => ("if-none-match", "*"),
                    Some(RemoteManifest { etag: Some(etag), .. }) => ("if-match", etag.as_str()),
                    Some(_) => return Err("The sync manifest has no ETag.".into()),
                };
                let mut conditional = bucket.as_ref().clone();
                conditional
                    .extra_headers_mut()
                    .insert(header, value.parse().map_err(|_| "Invalid manifest ETag.")?);
                let result = conditional
                    .put_object_with_content_type(
                        self.key(MANIFEST_OBJECT_NAME),
                        &bytes,
                        "application/json",
                    )
                    .await;
                match result {
                    Ok(_) => Ok(true),
                    Err(S3Error::HttpFailWithBody(409 | 412, _)) => Ok(false),
                    Err(err) => Err(err.to_string()),
                }
            }
            #[cfg(test)]
            Backend::Memory(objects) => {
                let mut objects = objects.lock().unwrap();
                let key = self.key(MANIFEST_OBJECT_NAME);
                let current = objects.get(&key).map(|b| crate::sync::bundle::hash_bundle_bytes(b));
                if current != replacing.and_then(|r| r.etag.clone()) {
                    return Ok(false);
                }
                objects.insert(key, bytes);
                Ok(true)
            }
        }
    }

    /// Format 1: the whole library as one object. Falls back to the fixed key that
    /// the oldest clients wrote.
    pub async fn read_bundle(&self, bundle_hash: &str) -> Result<Vec<u8>, String> {
        if let Some(bytes) = self.get(&content_addressed_bundle_object_name(bundle_hash)).await? {
            return Ok(bytes);
        }
        self.get(LEGACY_BUNDLE_OBJECT_NAME)
            .await?
            .ok_or_else(|| "The sync backup is missing its data.".into())
    }

    pub async fn test_connection(&self) -> Result<(), String> {
        self.get(MANIFEST_OBJECT_NAME).await.map(|_| ())
    }
}

pub fn is_r2_config_complete(sync: Option<&serde_json::Value>, has_secret: bool) -> bool {
    if !has_secret {
        return false;
    }
    let Some(sync) = sync else {
        return false;
    };
    let account_id = sync
        .get("accountId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let bucket = sync
        .get("bucket")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let access_key_id = sync
        .get("accessKeyId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    account_id.is_some() && bucket.is_some() && access_key_id.is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_addressed_bundle_name_includes_hash() {
        assert_eq!(
            content_addressed_bundle_object_name("abc123"),
            "bundle-abc123.json.gz"
        );
    }

    #[test]
    fn normalize_prefix_defaults_and_trailing_slash() {
        assert_eq!(normalize_r2_prefix(""), "harness/");
        assert_eq!(normalize_r2_prefix("custom"), "custom/");
        assert_eq!(normalize_r2_prefix("/custom/"), "custom/");
    }

    /// Answers each request with the next status, and records the request heads.
    async fn serve(statuses: Vec<(u16, &'static str)>) -> (String, tokio::task::JoinHandle<Vec<String>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let seen = tokio::spawn(async move {
            let mut heads = Vec::new();
            for (status, body) in statuses {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                let mut chunk = [0u8; 4096];
                let (head, expected) = loop {
                    let n = socket.read(&mut chunk).await.unwrap();
                    assert!(n > 0, "request ended early");
                    request.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&request).to_ascii_lowercase();
                    if let Some((head, _)) = text.split_once("\r\n\r\n") {
                        let length = head
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .map_or(0, |v| v.trim().parse::<usize>().unwrap());
                        break (head.to_string(), head.len() + 4 + length);
                    }
                };
                while request.len() < expected {
                    let n = socket.read(&mut chunk).await.unwrap();
                    request.extend_from_slice(&chunk[..n]);
                }
                heads.push(head);
                let reply = format!(
                    "HTTP/1.1 {status} X\r\nETag: \"v1\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                socket.write_all(reply.as_bytes()).await.unwrap();
                let _ = socket.shutdown().await;
            }
            heads
        });
        (url, seen)
    }

    #[tokio::test]
    async fn manifest_writes_are_conditional_on_what_was_read() {
        let manifest = r#"{"version":2,"revision":"r","updatedAt":1,"bundleHash":"h"}"#;
        let (endpoint, seen) = serve(vec![(200, manifest), (200, ""), (412, ""), (412, "")]).await;
        let region = Region::Custom { region: "auto".into(), endpoint };
        let credentials = Credentials::new(Some("id"), Some("secret"), None, None, None).unwrap();
        let store = RemoteBackupStore {
            backend: Backend::S3(Bucket::new("b", region, credentials).unwrap().with_path_style()),
            prefix: "harness/".into(),
        };

        let read = store.read_manifest().await.unwrap().unwrap();
        assert_eq!(read.etag.as_deref(), Some("\"v1\""));
        assert_eq!(store.write_manifest(&read.manifest, Some(&read)).await, Ok(true));
        assert_eq!(store.write_manifest(&read.manifest, Some(&read)).await, Ok(false));
        assert_eq!(store.write_manifest(&read.manifest, None).await, Ok(false));

        let heads = seen.await.unwrap();
        assert!(heads[1].starts_with("put /b/harness/manifest.json"));
        assert!(heads[1].contains("if-match: \"v1\""));
        assert!(heads[3].contains("if-none-match: *"));
    }
}
