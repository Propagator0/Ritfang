//! Your choices, kept in ~/.config/is.ritfang.app/settings.json.

use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// None means the normal place.
    pub backup_folder: Option<PathBuf>,
}

/// Broken or missing settings mean the normal ones. They must never stop you
/// from opening your writing.
pub fn load(app: &AppHandle) -> Settings {
    path(app)
        .and_then(|p| fs::read(p).ok())
        .and_then(|json| serde_json::from_slice(&json).ok())
        .unwrap_or_default()
}

pub fn save(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let path = path(app).ok_or("There is no place to keep settings.")?;
    let json = serde_json::to_vec_pretty(settings).map_err(|e| e.to_string())?;
    let folder = path.parent().expect("settings.json is in a folder");
    fs::create_dir_all(folder).and_then(|_| fs::write(&path, json)).map_err(|e| e.to_string())
}

fn path(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join("settings.json"))
}

/// Where backups go right now, and whether that is only a stand-in because the
/// folder you chose isn't there (an unplugged drive, for example).
pub fn backup_root(app: &AppHandle) -> Result<(PathBuf, bool), String> {
    let chosen = load(app).backup_folder;
    if let Some(folder) = chosen.as_ref().filter(|f| f.is_dir()) {
        return Ok((folder.clone(), false));
    }
    let data = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    Ok((data.join("backups"), chosen.is_some()))
}
