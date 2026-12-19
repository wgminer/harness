//! Remote format 2: every synced file is its own content-addressed object, and an
//! index object lists them. A sync transfers only the files whose hash differs.

use std::collections::{BTreeMap, HashSet};
use std::io::{Read, Write};
use std::sync::LazyLock;

use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};

const CONTRACT_JSON: &str = include_str!("../../../resources/contracts/syncRemoteFormat.json");

/// Object naming shared with iOS via `resources/contracts/syncRemoteFormat.json`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteFormat {
    pub manifest_version: i32,
    pub file_prefix: String,
    file_suffix: String,
    index_prefix: String,
    index_suffix: String,
    pub retired_keep_ms: i64,
}

pub static REMOTE_FORMAT: LazyLock<RemoteFormat> = LazyLock::new(|| {
    serde_json::from_str(CONTRACT_JSON).expect("syncRemoteFormat.json is valid")
});

/// Object holding the file whose uncompressed contents hash to `hash`.
pub fn file_object_name(hash: &str) -> String {
    format!("{}{hash}{}", REMOTE_FORMAT.file_prefix, REMOTE_FORMAT.file_suffix)
}

/// Inverse of [`file_object_name`].
pub fn hash_from_file_object_name(name: &str) -> Option<&str> {
    name.strip_prefix(REMOTE_FORMAT.file_prefix.as_str())?
        .strip_suffix(REMOTE_FORMAT.file_suffix.as_str())
}

pub fn index_object_name(hash: &str) -> String {
    format!("{}{hash}{}", REMOTE_FORMAT.index_prefix, REMOTE_FORMAT.index_suffix)
}

/// An object the current index no longer uses. It stays for `retiredKeepMs` so a
/// device still reading an older index can finish.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RetiredObject {
    pub name: String,
    pub at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteIndex {
    pub version: i32,
    /// Synced path to the hash of its contents.
    pub files: BTreeMap<String, String>,
    #[serde(default)]
    pub retired: Vec<RetiredObject>,
}

impl RemoteIndex {
    /// Index for `files`, plus the object names that are now old enough to delete.
    pub fn succeeding(
        previous: Option<(&str, &RemoteIndex)>,
        files: BTreeMap<String, String>,
        now: i64,
    ) -> (Self, Vec<String>) {
        let in_use: HashSet<String> = files.values().map(|hash| file_object_name(hash)).collect();
        let mut retired = Vec::new();
        let mut expired = Vec::new();
        if let Some((previous_hash, previous)) = previous {
            let mut seen = HashSet::new();
            let newly_retired = previous
                .files
                .values()
                .map(|hash| file_object_name(hash))
                .chain([index_object_name(previous_hash)])
                .map(|name| RetiredObject { name, at: now });
            for object in previous.retired.iter().cloned().chain(newly_retired) {
                if in_use.contains(&object.name) || !seen.insert(object.name.clone()) {
                    continue;
                }
                if now - object.at > REMOTE_FORMAT.retired_keep_ms {
                    expired.push(object.name);
                } else {
                    retired.push(object);
                }
            }
        }
        let index = Self {
            version: REMOTE_FORMAT.manifest_version,
            files,
            retired,
        };
        (index, expired)
    }

    pub fn encode(&self) -> Result<Vec<u8>, String> {
        gzip(&serde_json::to_vec(self).map_err(|e| e.to_string())?)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, String> {
        let index: Self = serde_json::from_slice(&gunzip(bytes)?).map_err(|e| e.to_string())?;
        if index.version != REMOTE_FORMAT.manifest_version {
            return Err(format!("Unsupported sync index version: {}", index.version));
        }
        // An empty index would delete every local file on a pull.
        if index.files.is_empty() {
            return Err("The sync index lists no files.".into());
        }
        Ok(index)
    }
}

pub fn gzip(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(bytes).map_err(|e| e.to_string())?;
    encoder.finish().map_err(|e| e.to_string())
}

pub fn gunzip(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    GzDecoder::new(bytes)
        .read_to_end(&mut out)
        .map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn files(rows: &[(&str, &str)]) -> BTreeMap<String, String> {
        rows.iter().map(|(p, h)| (p.to_string(), h.to_string())).collect()
    }

    #[test]
    fn object_names_match_the_documented_layout() {
        assert_eq!(file_object_name("abc"), "files/abc.gz");
        assert_eq!(hash_from_file_object_name("files/abc.gz"), Some("abc"));
        assert_eq!(hash_from_file_object_name("bundle.json.gz"), None);
        assert_eq!(index_object_name("abc"), "index-abc.json.gz");
    }

    #[test]
    fn replaced_objects_are_kept_for_a_day_then_expire() {
        let keep = REMOTE_FORMAT.retired_keep_ms;
        let (first, _) = RemoteIndex::succeeding(None, files(&[("a", "h1"), ("b", "h2")]), 0);
        let (second, expired) =
            RemoteIndex::succeeding(Some(("i1", &first)), files(&[("a", "h3"), ("b", "h2")]), 10);
        assert!(expired.is_empty());
        let names: Vec<_> = second.retired.iter().map(|o| o.name.as_str()).collect();
        assert_eq!(names, vec!["files/h1.gz", "index-i1.json.gz"]);

        // h1 is in use again, so only the old index expires.
        let (third, expired) = RemoteIndex::succeeding(
            Some(("i2", &second)),
            files(&[("a", "h1"), ("b", "h2")]),
            keep + 11,
        );
        assert_eq!(expired, vec!["index-i1.json.gz"]);
        let names: Vec<_> = third.retired.iter().map(|o| o.name.as_str()).collect();
        assert_eq!(names, vec!["files/h3.gz", "index-i2.json.gz"]);
    }

    #[test]
    fn rejects_an_empty_index() {
        let (index, _) = RemoteIndex::succeeding(None, BTreeMap::new(), 0);
        assert!(RemoteIndex::decode(&index.encode().unwrap()).is_err());
    }
}
