//! Moves files between this device and the remote: downloads what it lacks, uploads
//! what the remote lacks.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use base64::Engine;
use futures_util::{stream, StreamExt, TryStreamExt};

use crate::paths::sync_rel_to_disk;
use crate::sync::bundle::{
    atomic_write_file, compute_content_revision_from_bundle, hash_bundle_bytes, list_scoped_files,
    parse_bundle, redact_settings_json_bytes, BundleDocument, DEFAULT_SYNC_SCOPES,
};
use crate::sync::remote_index::{
    file_object_name, gunzip, gzip, hash_from_file_object_name, index_object_name, RemoteIndex,
    REMOTE_FORMAT,
};
use crate::sync::remote_store::{BackupManifest, RemoteBackupStore, RemoteManifest};

/// Another device wrote the manifest while this one was pushing.
pub const REMOTE_CHANGED_DURING_SYNC: &str = "remote_changed_during_sync";
const CONCURRENT_TRANSFERS: usize = 24;

pub struct PushRevisions {
    pub revision: String,
    pub content_revision: String,
}

pub async fn load_local_files(local_data_dir: &Path) -> std::io::Result<HashMap<String, Vec<u8>>> {
    let mut out = HashMap::new();
    for rel in list_scoped_files(local_data_dir, DEFAULT_SYNC_SCOPES).await? {
        let data = tokio::fs::read(sync_rel_to_disk(local_data_dir, &rel)).await?;
        out.insert(rel, data);
    }
    Ok(out)
}

async fn load_bundle(store: &RemoteBackupStore, manifest: &BackupManifest) -> Result<BundleDocument, String> {
    let bytes = store.read_bundle(&manifest.bundle_hash).await?;
    if hash_bundle_bytes(&bytes) != manifest.bundle_hash {
        return Err("Remote bundle hash does not match its manifest.".into());
    }
    parse_bundle(&bytes)
}

/// The index with this hash, from the copy on disk when that is the same one.
async fn load_index(store: &RemoteBackupStore, hash: &str, cache: &Path) -> Result<RemoteIndex, String> {
    if let Ok(bytes) = tokio::fs::read(cache).await {
        if hash_bundle_bytes(&bytes) == hash {
            return RemoteIndex::decode(&bytes);
        }
    }
    let bytes = store
        .get(&index_object_name(hash))
        .await?
        .ok_or("The sync index is missing from the remote.")?;
    if hash_bundle_bytes(&bytes) != hash {
        return Err("The sync index does not match its manifest.".into());
    }
    let index = RemoteIndex::decode(&bytes)?;
    write_index_cache(cache, &bytes).await;
    Ok(index)
}

/// Best effort: a missing cache only costs one more download.
async fn write_index_cache(cache: &Path, bytes: &[u8]) {
    if let Some(parent) = cache.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    let _ = atomic_write_file(cache, bytes).await;
}

fn is_bundle_format(manifest: &BackupManifest) -> bool {
    manifest.version < REMOTE_FORMAT.manifest_version
}

pub async fn read_remote_content_revision(
    store: &RemoteBackupStore,
    manifest: &BackupManifest,
) -> Result<String, String> {
    if let Some(content_revision) = &manifest.content_revision {
        return Ok(content_revision.clone());
    }
    if !is_bundle_format(manifest) {
        return Err("The sync manifest has no content revision.".into());
    }
    Ok(compute_content_revision_from_bundle(&load_bundle(store, manifest).await?))
}

/// Every remote file. Contents this device already has are taken from `local_files`;
/// only the rest is downloaded.
pub async fn load_remote_files(
    store: &RemoteBackupStore,
    manifest: &BackupManifest,
    index_cache: &Path,
    local_files: &HashMap<String, Vec<u8>>,
) -> Result<HashMap<String, Vec<u8>>, String> {
    if is_bundle_format(manifest) {
        return load_bundle(store, manifest)
            .await?
            .entries
            .into_iter()
            .map(|entry| {
                let data = base64::engine::general_purpose::STANDARD
                    .decode(&entry.contents)
                    .map_err(|e| e.to_string())?;
                Ok((entry.path, data))
            })
            .collect();
    }

    let index = load_index(store, &manifest.bundle_hash, index_cache).await?;
    let mut out = HashMap::new();
    let mut missing: Vec<(String, String)> = Vec::new();
    for (path, hash) in index.files {
        match local_files.get(&path) {
            Some(data) if hash_bundle_bytes(data) == hash => {
                out.insert(path, data.clone());
            }
            _ => missing.push((path, hash)),
        }
    }
    let downloaded: Vec<(String, Vec<u8>)> = stream::iter(missing)
        .map(|(path, hash)| async move {
            let packed = store
                .get(&file_object_name(&hash))
                .await?
                .ok_or_else(|| format!("{path} is missing from the remote."))?;
            let data = gunzip(&packed)?;
            if hash_bundle_bytes(&data) != hash {
                return Err(format!("{path} does not match the sync index."));
            }
            Ok::<_, String>((path, data))
        })
        .buffer_unordered(CONCURRENT_TRANSFERS)
        .try_collect()
        .await?;
    out.extend(downloaded);
    Ok(out)
}

/// Upload the files the remote lacks, then point the manifest at a new index.
/// Fails with [`REMOTE_CHANGED_DURING_SYNC`] when another device got there first.
pub async fn push_files(
    store: &RemoteBackupStore,
    local_data_dir: &Path,
    index_cache: &Path,
    revisions: PushRevisions,
    now: i64,
    replacing: Option<&RemoteManifest>,
) -> Result<(), String> {
    let previous = match replacing {
        Some(remote) if !is_bundle_format(&remote.manifest) => {
            let hash = remote.manifest.bundle_hash.clone();
            let index = load_index(store, &hash, index_cache).await?;
            Some((hash, index))
        }
        _ => None,
    };
    let present: HashSet<String> = match &previous {
        Some((_, index)) => index.files.values().cloned().collect(),
        // First push in this format: pick up where an interrupted one left off.
        None => store
            .list(&REMOTE_FORMAT.file_prefix)
            .await?
            .iter()
            .filter_map(|name| hash_from_file_object_name(name).map(str::to_string))
            .collect(),
    };

    let mut files = BTreeMap::new();
    let mut uploads: HashMap<String, Vec<u8>> = HashMap::new();
    for rel in list_scoped_files(local_data_dir, DEFAULT_SYNC_SCOPES)
        .await
        .map_err(|e| e.to_string())?
    {
        let mut data = tokio::fs::read(sync_rel_to_disk(local_data_dir, &rel))
            .await
            .map_err(|e| e.to_string())?;
        if rel == "settings/settings.json" {
            data = redact_settings_json_bytes(&data);
        }
        let hash = hash_bundle_bytes(&data);
        if !present.contains(&hash) {
            uploads.insert(hash.clone(), data);
        }
        files.insert(rel, hash);
    }
    stream::iter(uploads)
        .map(|(hash, data)| async move { store.put(&file_object_name(&hash), &gzip(&data)?).await })
        .buffer_unordered(CONCURRENT_TRANSFERS)
        .try_collect::<Vec<()>>()
        .await?;

    let (index, expired) =
        RemoteIndex::succeeding(previous.as_ref().map(|(hash, index)| (hash.as_str(), index)), files, now);
    let index_bytes = index.encode()?;
    let index_hash = hash_bundle_bytes(&index_bytes);
    store.put(&index_object_name(&index_hash), &index_bytes).await?;

    let manifest = BackupManifest {
        version: REMOTE_FORMAT.manifest_version,
        revision: revisions.revision,
        content_revision: Some(revisions.content_revision),
        updated_at: now,
        bundle_hash: index_hash,
    };
    if !store.write_manifest(&manifest, replacing).await? {
        return Err(REMOTE_CHANGED_DURING_SYNC.into());
    }
    write_index_cache(index_cache, &index_bytes).await;
    // Only the device whose manifest won deletes, and only objects retired a day ago.
    for name in expired {
        let _ = store.delete(&name).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::bundle::{apply_local_changes, plan_local_changes};
    use std::path::PathBuf;
    use tempfile::TempDir;

    struct Device {
        _dir: TempDir,
        data: PathBuf,
        cache: PathBuf,
    }

    impl Device {
        fn new(files: &[(&str, &str)]) -> Self {
            let dir = TempDir::new().unwrap();
            let device = Self {
                data: dir.path().join(".harness"),
                cache: dir.path().join(".harness/sync/remote-index.json.gz"),
                _dir: dir,
            };
            for (rel, text) in files {
                device.write(rel, text);
            }
            device
        }

        fn write(&self, rel: &str, text: &str) {
            let abs = sync_rel_to_disk(&self.data, rel);
            std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
            std::fs::write(abs, text).unwrap();
        }

        fn read(&self, rel: &str) -> Option<String> {
            std::fs::read_to_string(sync_rel_to_disk(&self.data, rel)).ok()
        }

        async fn push(&self, store: &RemoteBackupStore, now: i64, replacing: Option<&RemoteManifest>) -> Result<(), String> {
            let revisions = PushRevisions {
                revision: format!("r{now}"),
                content_revision: format!("c{now}"),
            };
            push_files(store, &self.data, &self.cache, revisions, now, replacing).await
        }

        async fn pull(&self, store: &RemoteBackupStore) -> Result<(), String> {
            let remote = store.read_manifest().await?.unwrap();
            let local = load_local_files(&self.data).await.unwrap();
            let files = load_remote_files(store, &remote.manifest, &self.cache, &local).await?;
            let changes = plan_local_changes(&local, &files, DEFAULT_SYNC_SCOPES);
            apply_local_changes(&self.data, &files, &changes).await.unwrap();
            Ok(())
        }
    }

    const NOTE: &str = "app-state/notes/n1.md";
    const CHAT: &str = "app-state/messages_conv_1.json";

    #[tokio::test]
    async fn a_second_push_uploads_only_the_changed_file() {
        let store = RemoteBackupStore::in_memory();
        let mac = Device::new(&[(NOTE, "one"), (CHAT, "[]")]);
        mac.push(&store, 1, None).await.unwrap();
        let before = store.list("files/").await.unwrap();
        assert_eq!(before.len(), 2);

        mac.write(NOTE, "two");
        let remote = store.read_manifest().await.unwrap();
        mac.push(&store, 2, remote.as_ref()).await.unwrap();
        let after = store.list("files/").await.unwrap();
        let added: Vec<_> = after.iter().filter(|name| !before.contains(name)).collect();
        assert_eq!(added, vec![&file_object_name(&hash_bundle_bytes(b"two"))]);
    }

    #[tokio::test]
    async fn pull_fetches_only_what_differs_and_removes_deleted_files() {
        let store = RemoteBackupStore::in_memory();
        let mac = Device::new(&[(NOTE, "new"), (CHAT, "[1]")]);
        mac.push(&store, 1, None).await.unwrap();

        // The shared file's object is gone, so needing to download it would fail.
        store.delete(&file_object_name(&hash_bundle_bytes(b"[1]"))).await.unwrap();
        let other = Device::new(&[(NOTE, "old"), (CHAT, "[1]"), ("app-state/notes/gone.md", "x")]);
        other.pull(&store).await.unwrap();
        assert_eq!(other.read(NOTE).as_deref(), Some("new"));
        assert_eq!(other.read(CHAT).as_deref(), Some("[1]"));
        assert_eq!(other.read("app-state/notes/gone.md"), None);

        let empty = Device::new(&[]);
        assert!(empty.pull(&store).await.unwrap_err().contains("missing from the remote"));
    }

    #[tokio::test]
    async fn the_later_of_two_racing_pushes_is_refused() {
        let store = RemoteBackupStore::in_memory();
        let mac = Device::new(&[(NOTE, "base")]);
        mac.push(&store, 1, None).await.unwrap();
        let seen = store.read_manifest().await.unwrap();

        let phone = Device::new(&[(NOTE, "phone")]);
        phone.push(&store, 2, seen.as_ref()).await.unwrap();
        mac.write(NOTE, "mac");
        assert_eq!(
            mac.push(&store, 3, seen.as_ref()).await,
            Err(REMOTE_CHANGED_DURING_SYNC.to_string())
        );
        assert_eq!(store.read_manifest().await.unwrap().unwrap().manifest.revision, "r2");
        // An empty-remote push cannot replace an existing backup either.
        assert!(mac.push(&store, 4, None).await.is_err());
    }

    #[tokio::test]
    async fn reads_a_bundle_backup_and_replaces_it_with_the_new_format() {
        let store = RemoteBackupStore::in_memory();
        let entry = |path: &str, text: &str| {
            serde_json::json!({
                "path": path,
                "contents": base64::engine::general_purpose::STANDARD.encode(text),
                "size": text.len(),
            })
        };
        let bundle = gzip(
            &serde_json::to_vec(&serde_json::json!({
                "version": 1,
                "entries": [entry(CHAT, "[2]"), entry(NOTE, "# Two")],
            }))
            .unwrap(),
        )
        .unwrap();
        store.put("bundle.json.gz", &bundle).await.unwrap();
        let old = BackupManifest {
            version: 1,
            revision: "old".into(),
            content_revision: None,
            updated_at: 1,
            bundle_hash: hash_bundle_bytes(&bundle),
        };
        assert!(store.write_manifest(&old, None).await.unwrap());

        let mac = Device::new(&[("app-state/messages_conv_old.json", "[]")]);
        mac.pull(&store).await.unwrap();
        assert_eq!(mac.read(CHAT).as_deref(), Some("[2]"));
        assert_eq!(mac.read(NOTE).as_deref(), Some("# Two"));
        assert_eq!(mac.read("app-state/messages_conv_old.json"), None);

        let remote = store.read_manifest().await.unwrap();
        mac.push(&store, 2, remote.as_ref()).await.unwrap();
        let fresh = Device::new(&[]);
        fresh.pull(&store).await.unwrap();
        assert_eq!(fresh.read(NOTE).as_deref(), Some("# Two"));
        // The old bundle stays as a fallback copy.
        assert!(store.get("bundle.json.gz").await.unwrap().is_some());
    }
}
