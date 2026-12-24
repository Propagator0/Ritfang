//! Snapshots: older versions of one document, kept because you asked.
//!
//! Each is an ordinary HTML file named after the moment it was taken, such as
//! `snapshots/<id>/2026-12-24T04-38-56.123Z.html`. The name you gave it is the
//! file's `<title>`.

use crate::{
    Error, NodeId, Project, Result,
    project::HEADER,
    safe_write::{ensure_folder, safe_write},
    search::{escape, unescape},
};
use jiff::Timestamp;
use serde::Serialize;
use std::{fs, path::PathBuf};

// No colons in file names: Windows and many USB sticks refuse them.
const FILE_TIME: &str = "%Y-%m-%dT%H-%M-%S%.3fZ";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Snapshot {
    /// Its file name without `.html`.
    pub key: String,
    pub taken: Timestamp,
    pub label: String,
}

impl Project {
    /// Keep a copy of the document as it is on the disk right now.
    pub fn take_snapshot(&self, id: NodeId, label: &str) -> Result<Snapshot> {
        let html = self.read_document(id)?;
        let folder = self.snapshots_folder(id);
        ensure_folder(&folder)?;

        let mut taken = Timestamp::now();
        let (key, path) = loop {
            let key = taken.strftime(FILE_TIME).to_string();
            let path = folder.join(format!("{key}.html"));
            if !path.exists() {
                break (key, path);
            }
            taken += jiff::Span::new().milliseconds(1); // two in the same instant
        };
        let label = label.split_whitespace().collect::<Vec<_>>().join(" ");
        safe_write(&path, format!("{HEADER}<title>{}</title>\n{html}", escape(&label)).as_bytes())?;
        Ok(Snapshot { key, taken, label })
    }

    /// Newest first.
    pub fn snapshots(&self, id: NodeId) -> Result<Vec<Snapshot>> {
        self.check(id)?;
        let mut all = Vec::new();
        let Ok(entries) = fs::read_dir(self.snapshots_folder(id)) else { return Ok(all) };
        for path in entries.flatten().map(|e| e.path()) {
            let Some(key) = path.file_name().and_then(|n| n.to_str()?.strip_suffix(".html")) else {
                continue;
            };
            let Some(taken) = parse_key(key) else { continue };
            let label = fs::read_to_string(&path).map(|t| split(&t).0).unwrap_or_default();
            all.push(Snapshot { key: key.to_owned(), taken, label });
        }
        all.sort_by(|a, b| b.key.cmp(&a.key));
        Ok(all)
    }

    pub fn read_snapshot(&self, id: NodeId, key: &str) -> Result<String> {
        let path = self.snapshot_path(id, key)?;
        let text = fs::read_to_string(&path).map_err(|e| Error::io(&path, e))?;
        Ok(split(&text).1)
    }

    /// Put an old version back. What you had until now becomes a snapshot itself,
    /// so going back is never a one-way trip. Returns the text.
    pub fn restore_snapshot(&self, id: NodeId, key: &str) -> Result<String> {
        let old = self.read_snapshot(id, key)?;
        if self.read_document(id)? != old {
            self.take_snapshot(id, "Before going back")?;
            self.write_document(id, &old)?;
        }
        Ok(old)
    }

    pub fn delete_snapshot(&self, id: NodeId, key: &str) -> Result<()> {
        let path = self.snapshot_path(id, key)?;
        fs::remove_file(&path).map_err(|e| Error::io(&path, e))
    }

    fn snapshot_path(&self, id: NodeId, key: &str) -> Result<PathBuf> {
        self.check(id)?;
        // Only a real moment in time gets through, so a key can't be a path to
        // somewhere else.
        parse_key(key).ok_or(Error::NoSuchSnapshot)?;
        let path = self.snapshots_folder(id).join(format!("{key}.html"));
        if path.is_file() { Ok(path) } else { Err(Error::NoSuchSnapshot) }
    }
}

fn parse_key(key: &str) -> Option<Timestamp> {
    let (date, time) = key.split_once('T')?;
    let taken: Timestamp = format!("{date}T{}", time.replace('-', ":")).parse().ok()?;
    (taken.strftime(FILE_TIME).to_string() == key).then_some(taken)
}

/// Take a snapshot file apart: its label and its text.
fn split(file: &str) -> (String, String) {
    let body = file.strip_prefix(HEADER).unwrap_or(file);
    match body.strip_prefix("<title>").and_then(|b| b.split_once("</title>\n")) {
        Some((label, html)) => (unescape(label), html.to_owned()),
        None => (String::new(), body.to_owned()),
    }
}
