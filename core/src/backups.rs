//! Backups: the whole project in one zip file, kept somewhere else.
//!
//! ```text
//! <backup folder>/Tina 5a9612dd/
//!   2026-12-24 04.38.56.zip
//! ```
//!
//! A zip opens in Dolphin or Ark, so you can always get your writing out by hand,
//! with or without Ritfang.

use crate::{
    Error, Manifest, Project, Result,
    project::folder_name,
    safe_write::{ensure_folder, remove_leftovers, safe_write, safe_write_with},
};
use jiff::{Span, ZonedDateTime, civil::Date};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashSet},
    fs::{self, File},
    io::{self, BufWriter, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;
use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions};

const FILE_TIME: &str = "%Y-%m-%d %H.%M.%S";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Backup {
    pub file: PathBuf,
    /// Local time, as in the file name.
    pub taken: jiff::civil::DateTime,
    pub bytes: u64,
}

impl Project {
    /// Make a backup under `root`, unless nothing has changed since the last one.
    /// Returns the new file, or None if there was nothing new.
    pub fn back_up(&self, root: &Path) -> Result<Option<PathBuf>> {
        // A backup inside the project would be in the next backup, and that one
        // in the next...
        let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_owned());
        if real(root).starts_with(real(self.folder())) {
            return Err(Error::BackupInsideProject);
        }
        ensure_folder(root)?;
        let folder = self.backup_folder(root);
        ensure_folder(&folder)?;
        remove_leftovers(&folder);

        let files = self.files().map_err(|e| Error::io(self.folder(), e))?;
        let earlier = self.backups(root);
        if let Some(last) = earlier.first()
            && self.same_as(&files, &last.file)
        {
            return Ok(None);
        }

        let now = ZonedDateTime::now();
        let path = folder.join(format!("{}.zip", now.strftime(FILE_TIME)));
        safe_write_with(&path, |out| {
            let mut zip = ZipWriter::new(BufWriter::new(out));
            for (name, source) in &files {
                zip.start_file(name.as_str(), SimpleFileOptions::default().large_file(true))?;
                io::copy(&mut File::open(source)?, &mut zip)?;
            }
            zip.finish()?.flush()
        })
        .map_err(|e| Error::io(&path, e))?;

        // Only now that the new one is safe, clear out some old ones.
        let all = self.backups(root);
        let dates: Vec<Date> = all.iter().map(|b| b.taken.date()).collect();
        for i in too_many(&dates, now.date()) {
            let _ = fs::remove_file(&all[i].file);
        }
        Ok(Some(path))
    }

    /// This project's backups, newest first.
    pub fn backups(&self, root: &Path) -> Vec<Backup> {
        let Ok(entries) = fs::read_dir(self.backup_folder(root)) else { return Vec::new() };
        let mut all: Vec<Backup> = entries
            .flatten()
            .filter_map(|e| {
                // Anything not named like a backup is yours, and is left alone.
                let name = e.file_name().into_string().ok()?;
                let time = name.strip_suffix(".zip")?;
                let taken = jiff::civil::DateTime::strptime(FILE_TIME, time).ok()?;
                Some(Backup { file: e.path(), taken, bytes: e.metadata().ok()?.len() })
            })
            .collect();
        all.sort_by_key(|b| std::cmp::Reverse(b.taken));
        all
    }

    /// `<root>/Tina 5a9612dd`. The id keeps two projects with the same name apart.
    pub fn backup_folder(&self, root: &Path) -> PathBuf {
        let id = self.manifest().id.simple().to_string();
        let end = format!(" {}", &id[..8]);
        // If the title has changed since, stay with the folder that's there.
        let there = fs::read_dir(root).ok().and_then(|entries| {
            let mut names = entries.flatten().filter(|e| e.path().is_dir());
            names.find(|e| e.file_name().to_string_lossy().ends_with(&end))
        });
        if let Some(entry) = there {
            return entry.path();
        }
        let title = folder_name(&self.manifest().title).unwrap_or_default();
        root.join(format!("{}{end}", title.trim_end_matches(".ritfang")))
    }

    /// Every file in the project: its name inside the zip, and where it is.
    fn files(&self) -> io::Result<BTreeMap<String, PathBuf>> {
        fn walk(dir: &Path, prefix: &str, into: &mut BTreeMap<String, PathBuf>) -> io::Result<()> {
            for entry in fs::read_dir(dir)? {
                let entry = entry?;
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') {
                    continue; // the lock, and files still being written
                }
                let path = entry.path();
                if path.is_dir() {
                    walk(&path, &format!("{prefix}{name}/"), into)?;
                } else {
                    into.insert(format!("{prefix}{name}"), path);
                }
            }
            Ok(())
        }
        let mut files = BTreeMap::new();
        walk(self.folder(), "", &mut files)?;
        Ok(files)
    }

    /// Is this exactly what's in the zip? Every zip lists a checksum for each
    /// file, so nothing needs to be unpacked.
    fn same_as(&self, files: &BTreeMap<String, PathBuf>, zip: &Path) -> bool {
        let Ok(mut zip) =
            File::open(zip).map_err(drop).and_then(|f| ZipArchive::new(f).map_err(drop))
        else {
            return false; // unreadable, so certainly make a new one
        };
        zip.len() == files.len()
            && files.iter().all(|(name, path)| {
                zip.by_name(name).is_ok_and(|z| {
                    fs::metadata(path).is_ok_and(|m| m.len() == z.size())
                        && fs::read(path).is_ok_and(|b| crc32fast::hash(&b) == z.crc32())
                })
            })
    }
}

/// Which backups to throw away. Keeps the 10 newest, then one a day for a month,
/// then one a month for ever. `dates` goes from newest to oldest.
fn too_many(dates: &[Date], today: Date) -> Vec<usize> {
    let month_ago = today.saturating_sub(Span::new().days(30));
    let mut days = HashSet::new();
    let mut months = HashSet::new();
    let mut extra = Vec::new();
    for (i, date) in dates.iter().enumerate() {
        let first_of_day = days.insert(*date);
        let first_of_month = months.insert((date.year(), date.month()));
        let keep = i < 10 || first_of_month || (first_of_day && *date >= month_ago);
        if !keep {
            extra.push(i);
        }
    }
    extra
}

/// Unpack a backup as a new project in `parent`. It never touches the original:
/// the copy gets its own folder, its own id, and the date in its title.
pub fn restore_backup(zip_file: &Path, parent: &Path) -> Result<PathBuf> {
    let not = |why: String| Error::NotABackup { path: zip_file.to_owned(), why };
    let file = File::open(zip_file).map_err(|e| Error::io(zip_file, e))?;
    let mut zip = ZipArchive::new(file).map_err(|e| not(e.to_string()))?;

    let mut manifest: Manifest = {
        let inside =
            zip.by_name("project.json").map_err(|_| not("no project.json inside".into()))?;
        serde_json::from_reader(inside).map_err(|e| not(e.to_string()))?
    };
    manifest.id = Uuid::new_v4();
    let when = zip_file.file_stem().unwrap_or_default().to_string_lossy();
    let title = format!("{} (backup {when})", manifest.title);

    ensure_folder(parent)?;
    let (title, folder) = (1..100)
        .find_map(|n| {
            let title = if n == 1 { title.clone() } else { format!("{title} {n}") };
            let folder = parent.join(folder_name(&title)?);
            fs::create_dir(&folder).is_ok().then_some((title, folder))
        })
        .ok_or_else(|| Error::AlreadyExists(parent.to_owned()))?;
    manifest.title = title;

    for i in 0..zip.len() {
        let mut inside = zip.by_index(i).map_err(|e| not(e.to_string()))?;
        // enclosed_name refuses tricks like "../../.bashrc".
        let Some(name) = inside.enclosed_name() else { continue };
        if inside.is_dir() || name == Path::new("project.json") {
            continue;
        }
        let target = folder.join(name);
        ensure_folder(target.parent().expect("it is inside our folder"))?;
        let mut out = File::create(&target).map_err(|e| Error::io(&target, e))?;
        io::copy(&mut inside, &mut out)
            .and_then(|_| out.sync_all())
            .map_err(|e| Error::io(&target, e))?;
    }
    // Last, so a half-unpacked folder is never mistaken for a project.
    let json = serde_json::to_vec_pretty(&manifest).expect("a manifest is always valid JSON");
    safe_write(&folder.join("project.json"), &json)?;
    Ok(folder)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_backups_thin_out() {
        let today: Date = "2026-12-24".parse().unwrap();
        // Three a day for 400 days.
        let dates: Vec<Date> =
            (0..1200).map(|i| today.saturating_sub(Span::new().days(i / 3))).collect();
        let gone: HashSet<usize> = too_many(&dates, today).into_iter().collect();
        let kept: Vec<Date> =
            (0..dates.len()).filter(|i| !gone.contains(i)).map(|i| dates[i]).collect();
        assert_eq!(kept[..10], dates[..10]);
        assert!((0..30).all(|d| kept.contains(&today.saturating_sub(Span::new().days(d)))));
        assert!((45..60).contains(&kept.len()), "{}", kept.len());
        assert_eq!(kept.last().unwrap().strftime("%Y-%m").to_string(), "2025-11");
        // Thinning again changes nothing.
        assert!(too_many(&kept, today).is_empty());
    }
}
