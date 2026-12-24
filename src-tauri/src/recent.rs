//! The "recent projects" list, kept in ~/.config/is.ritfang.app/recent.json.
//! It is only a convenience, so problems here are ignored: a broken list must
//! never stop you from opening your writing.

use ritfang_core::Project;
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Serialize, Deserialize)]
pub struct Recent {
    title: String,
    folder: PathBuf,
}

/// Newest first. Projects that have been moved or deleted are left out.
pub fn list(app: &AppHandle) -> Vec<Recent> {
    let mut all = load(app);
    all.retain(|r| r.folder.join("project.json").is_file());
    all
}

pub fn remember(app: &AppHandle, project: &Project) {
    let Some(path) = path(app) else { return };
    let mut all = load(app);
    all.retain(|r| r.folder != project.folder());
    all.insert(
        0,
        Recent { title: project.manifest().title.clone(), folder: project.folder().to_owned() },
    );
    all.truncate(12);
    if let (Some(folder), Ok(json)) = (path.parent(), serde_json::to_vec_pretty(&all)) {
        let _ = fs::create_dir_all(folder);
        let _ = fs::write(path, json);
    }
}

fn load(app: &AppHandle) -> Vec<Recent> {
    path(app)
        .and_then(|p| fs::read(p).ok())
        .and_then(|json| serde_json::from_slice(&json).ok())
        .unwrap_or_default()
}

fn path(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join("recent.json"))
}
