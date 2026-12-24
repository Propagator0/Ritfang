use crate::{Error, Result};
use std::{
    ffi::OsString,
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
};

/// Replace a file so that there is never a moment when it is half written.
///
/// Writing straight over a file empties it first. A crash right then loses
/// both the old text and the new. So instead:
///   1. write the new text to a hidden file next door,
///   2. ask the disk to really store it (fsync), not just promise to,
///   3. rename it over the old one. Linux does a rename all at once or not at all,
///   4. fsync the folder too, so the rename itself is stored.
pub(crate) fn safe_write(path: &Path, contents: &[u8]) -> Result<()> {
    safe_write_with(path, |file| file.write_all(contents)).map_err(|e| Error::io(path, e))
}

/// The same, for something too big to hold in memory. `fill` writes the contents.
pub(crate) fn safe_write_with(
    path: &Path,
    fill: impl FnOnce(&mut File) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let tmp = temp_path(path);
    let mut file = File::create(&tmp)?;
    fill(&mut file)?;
    file.sync_all()?;
    fs::rename(&tmp, path)?;
    sync_folder(path.parent().expect("project files always sit in a folder"))
}

/// Make a folder if it isn't there, and make sure the disk remembers it.
pub(crate) fn ensure_folder(folder: &Path) -> Result<()> {
    if folder.is_dir() {
        return Ok(());
    }
    if let Some(parent) = folder.parent() {
        ensure_folder(parent)?;
        fs::create_dir(folder).map_err(|e| Error::io(folder, e))?;
        sync_folder(parent).map_err(|e| Error::io(parent, e))?;
    }
    Ok(())
}

pub(crate) fn sync_folder(folder: &Path) -> std::io::Result<()> {
    File::open(folder)?.sync_all()
}

/// `docs/abc.html` is prepared in `docs/.abc.html.tmp`.
fn temp_path(path: &Path) -> PathBuf {
    let mut name = OsString::from(".");
    name.push(path.file_name().expect("safe_write needs a file name"));
    name.push(".tmp");
    path.with_file_name(name)
}

/// Sweep up temp files left behind by a crash between steps 1 and 3.
pub(crate) fn remove_leftovers(folder: &Path) {
    let Ok(entries) = fs::read_dir(folder) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') && name.ends_with(".tmp") {
            let _ = fs::remove_file(entry.path());
        }
    }
}
