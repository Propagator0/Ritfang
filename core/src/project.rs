use crate::{
    Error, Result,
    safe_write::{ensure_folder, remove_leftovers, safe_write, sync_folder},
    tree::{self, Place},
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{
    collections::HashSet,
    fs::{self, File, TryLockError},
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub type NodeId = Uuid;

/// Goes up only when an older Ritfang would misread the project.
///   1  the seed
///   2  trash. (Version 1 would have put trashed text back in the binder.)
const FORMAT: u32 = 2;

/// First lines of every document file. They tell a browser the text is UTF-8,
/// so ð, þ and æ survive if you open one outside Ritfang.
pub(crate) const HEADER: &str = "<!DOCTYPE html>\n<meta charset=\"utf-8\">\n";

/// One thing in the binder. There is no separate "folder" type: any node can
/// have children and text of its own.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Node {
    pub id: NodeId,
    pub title: String,
    #[serde(default)]
    pub kind: Kind,
    /// A few lines about what happens here. It lives in the binder because the
    /// corkboard will show all of them at once.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub synopsis: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<Node>,
    /// Fields this version doesn't know about are kept and written back.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Text,
    Research,
}

/// What project.json holds. The order of `binder` is the order on screen.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub format: u32,
    pub id: Uuid,
    pub title: String,
    pub binder: Vec<Node>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub trash: Vec<Trashed>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// Something in the trash, children and all, and where it used to be.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Trashed {
    /// The node it was inside. None means the top level.
    #[serde(default)]
    pub parent: Option<NodeId>,
    #[serde(default)]
    pub index: usize,
    pub node: Node,
}

/// An open project. The lock is let go when this is dropped, and Linux lets go
/// of it by itself if Ritfang is killed.
#[derive(Debug)]
pub struct Project {
    folder: PathBuf,
    manifest: Manifest,
    _lock: File,
}

impl Project {
    /// Make `<parent>/<title>.ritfang` with one empty document in it.
    pub fn create(parent: &Path, title: &str) -> Result<Self> {
        let title = title.trim();
        let name = folder_name(title).ok_or(Error::EmptyTitle)?;
        fs::create_dir_all(parent).map_err(|e| Error::io(parent, e))?;

        let folder = parent.join(name);
        fs::create_dir(&folder).map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => Error::AlreadyExists(folder.clone()),
            _ => Error::io(&folder, e),
        })?;
        let docs = folder.join("docs");
        fs::create_dir(&docs).map_err(|e| Error::io(&docs, e))?;
        sync_folder(parent).map_err(|e| Error::io(parent, e))?;

        let mut project = Project {
            _lock: lock(&folder)?,
            manifest: Manifest {
                format: FORMAT,
                id: Uuid::new_v4(),
                title: title.to_owned(),
                binder: Vec::new(),
                trash: Vec::new(),
                extra: Map::new(),
            },
            folder,
        };
        project.add_document("Untitled", Place::End)?;
        Ok(project)
    }

    pub fn open(folder: &Path) -> Result<Self> {
        let path = folder.join("project.json");
        if !path.is_file() {
            return Err(Error::NotAProject(folder.to_owned()));
        }
        // Lock before reading, so nobody can change it between the two.
        let lock = lock(folder)?;

        let damaged =
            |why: serde_json::Error| Error::Damaged { path: path.clone(), why: why.to_string() };
        let json = fs::read(&path).map_err(|e| Error::io(&path, e))?;
        let value: Value = serde_json::from_slice(&json).map_err(damaged)?;
        // Check the version before the rest: a newer file may not fit our shapes.
        if let Some(v) = value.get("format").and_then(Value::as_u64)
            && v > FORMAT as u64
        {
            return Err(Error::TooNew(v as u32));
        }
        let manifest = serde_json::from_value(value).map_err(damaged)?;

        let mut project = Project { folder: folder.to_owned(), manifest, _lock: lock };
        remove_leftovers(&project.folder);
        remove_leftovers(&project.folder.join("docs"));
        remove_leftovers(&project.folder.join("notes"));
        project.adopt_strays()?;
        Ok(project)
    }

    pub fn folder(&self) -> &Path {
        &self.folder
    }

    pub fn manifest(&self) -> &Manifest {
        &self.manifest
    }

    /// Add an empty document.
    pub fn add_document(&mut self, title: &str, place: Place) -> Result<NodeId> {
        let node = Node::new(Uuid::new_v4(), title);
        let id = node.id;
        // Text first, binder second. The other way round, a crash in between
        // would leave the binder pointing at a file that doesn't exist.
        safe_write(&self.document_path(id), HEADER.as_bytes())?;
        self.change(|m| tree::insert(&mut m.binder, node, place))?;
        Ok(id)
    }

    pub fn rename(&mut self, id: NodeId, title: &str) -> Result<()> {
        self.change(|m| {
            let node = m.find_mut(id).ok_or(Error::NoSuchDocument)?;
            node.title = title.trim().to_owned();
            Ok(())
        })
    }

    pub fn set_synopsis(&mut self, id: NodeId, text: &str) -> Result<()> {
        self.change(|m| {
            let node = m.find_mut(id).ok_or(Error::NoSuchDocument)?;
            node.synopsis = text.to_owned();
            Ok(())
        })
    }

    /// Move a node, with everything inside it. Also works on something in the
    /// trash, which is how dragging things back out works.
    pub fn move_node(&mut self, id: NodeId, place: Place) -> Result<()> {
        if place.target() == Some(id) {
            return Ok(()); // next to itself is where it already is
        }
        self.change(|m| {
            let node = m.take(id).ok_or(Error::NoSuchDocument)?;
            if place.target().is_some_and(|t| tree::find(&node.children, t).is_some()) {
                return Err(Error::InsideItself);
            }
            tree::insert(&mut m.binder, node, place)
        })
    }

    /// Move a node to the trash. Nothing is deleted.
    pub fn trash(&mut self, id: NodeId) -> Result<()> {
        self.change(|m| {
            let Some((parent, index)) = tree::locate(&m.binder, id) else {
                return if m.contains(id) { Ok(()) } else { Err(Error::NoSuchDocument) };
            };
            let node = tree::take(&mut m.binder, id).expect("we just found it");
            m.trash.insert(0, Trashed { parent, index, node });
            Ok(())
        })
    }

    /// Take something out of the trash and put it back where it was. If that
    /// place is gone, it goes at the end of the binder.
    pub fn put_back(&mut self, id: NodeId) -> Result<()> {
        self.change(|m| {
            let Some(at) = m.trash.iter().position(|t| t.node.id == id) else {
                // Something inside a trashed thing: it has no place of its own.
                let node = m.trash.iter_mut().find_map(|t| tree::take(&mut t.node.children, id));
                m.binder.push(node.ok_or(Error::NoSuchDocument)?);
                return Ok(());
            };
            let Trashed { parent, index, node } = m.trash.remove(at);
            let room = parent
                .filter(|p| tree::depth_of(&m.binder, *p) + tree::height(&node) <= tree::MAX_DEPTH)
                .and_then(|p| tree::find_mut(&mut m.binder, p));
            let siblings = match (parent, room) {
                (Some(_), Some(p)) => &mut p.children,
                (None, _) => &mut m.binder,
                (Some(_), None) => {
                    m.binder.push(node);
                    return Ok(());
                }
            };
            siblings.insert(index.min(siblings.len()), node);
            Ok(())
        })
    }

    /// Delete one thing in the trash, and everything inside it, for good.
    pub fn delete_forever(&mut self, id: NodeId) -> Result<()> {
        self.delete_from_trash(|t| t.node.id == id)
    }

    pub fn empty_trash(&mut self) -> Result<()> {
        self.delete_from_trash(|_| true)
    }

    fn delete_from_trash(&mut self, doomed: impl Fn(&Trashed) -> bool) -> Result<()> {
        let mut ids = HashSet::new();
        self.change(|m| {
            m.trash.retain(|t| {
                let goes = doomed(t);
                if goes {
                    tree::collect_ids(std::slice::from_ref(&t.node), &mut ids);
                }
                !goes
            });
            if ids.is_empty() { Err(Error::NoSuchDocument) } else { Ok(()) }
        })?;
        // The binder forgets first, the files go second. If we die in between,
        // the text comes back as "Recovered", which beats the opposite mistake.
        for id in ids {
            let _ = fs::remove_file(self.document_path(id));
            let _ = fs::remove_file(self.notes_path(id));
            let _ = fs::remove_dir_all(self.snapshots_folder(id));
        }
        Ok(())
    }

    /// The document's text as HTML, without the file header.
    pub fn read_document(&self, id: NodeId) -> Result<String> {
        self.check(id)?;
        let path = self.document_path(id);
        // A missing file is an error on purpose. Showing an empty page instead
        // would look like lost writing, and typing in it would make that true.
        let text = fs::read_to_string(&path).map_err(|e| Error::io(&path, e))?;
        Ok(match text.strip_prefix(HEADER) {
            Some(body) => body.to_owned(),
            None => text,
        })
    }

    /// When this returns Ok, the text is on the disk.
    pub fn write_document(&self, id: NodeId, html: &str) -> Result<()> {
        self.check(id)?;
        safe_write(&self.document_path(id), format!("{HEADER}{html}").as_bytes())
    }

    /// Notes about a document, as plain text. Most documents have none, so here
    /// a missing file is normal.
    pub fn read_notes(&self, id: NodeId) -> Result<String> {
        self.check(id)?;
        let path = self.notes_path(id);
        match fs::read_to_string(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
            other => other.map_err(|e| Error::io(&path, e)),
        }
    }

    pub fn write_notes(&self, id: NodeId, text: &str) -> Result<()> {
        self.check(id)?;
        let path = self.notes_path(id);
        if text.is_empty() && !path.exists() {
            return Ok(());
        }
        ensure_folder(&self.folder.join("notes"))?;
        safe_write(&path, text.as_bytes())
    }

    fn notes_path(&self, id: NodeId) -> PathBuf {
        self.folder.join("notes").join(format!("{id}.txt"))
    }

    pub(crate) fn snapshots_folder(&self, id: NodeId) -> PathBuf {
        self.folder.join("snapshots").join(id.to_string())
    }

    fn document_path(&self, id: NodeId) -> PathBuf {
        self.folder.join("docs").join(format!("{id}.html"))
    }

    pub(crate) fn check(&self, id: NodeId) -> Result<()> {
        if self.manifest.contains(id) { Ok(()) } else { Err(Error::NoSuchDocument) }
    }

    /// Change a copy of the manifest, save it, and only then keep it. If the
    /// change is refused or the save fails, everything stays as it was.
    fn change(&mut self, edit: impl FnOnce(&mut Manifest) -> Result<()>) -> Result<()> {
        let mut next = self.manifest.clone();
        edit(&mut next)?;
        next.format = FORMAT;
        let mut json = serde_json::to_vec_pretty(&next).expect("a manifest is always valid JSON");
        json.push(b'\n');
        safe_write(&self.folder.join("project.json"), &json)?;
        self.manifest = next;
        Ok(())
    }

    /// Document files that the manifest doesn't mention get put back in it, so
    /// text can never sit on the disk without you knowing.
    fn adopt_strays(&mut self) -> Result<()> {
        let docs = self.folder.join("docs");
        let known = self.manifest.ids();

        let mut strays = Vec::new();
        for entry in fs::read_dir(&docs).map_err(|e| Error::io(&docs, e))?.flatten() {
            let path = entry.path();
            if path.extension().is_none_or(|x| x != "html") {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|s| Uuid::try_parse(s.to_str()?).ok()) else {
                continue;
            };
            // An empty one is just a crash while adding a document: nothing to save.
            let has_text = fs::read_to_string(&path).is_ok_and(|t| t.trim() != HEADER.trim());
            if !known.contains(&id) && has_text {
                strays.push(id);
            }
        }
        if strays.is_empty() {
            return Ok(());
        }
        strays.sort();
        self.change(|m| {
            m.binder.extend(strays.into_iter().map(|id| Node::new(id, "Recovered")));
            Ok(())
        })
    }
}

impl Node {
    fn new(id: NodeId, title: &str) -> Self {
        Node {
            id,
            title: title.trim().to_owned(),
            kind: Kind::Text,
            synopsis: String::new(),
            children: Vec::new(),
            extra: Map::new(),
        }
    }
}

/// Looking things up in the binder and the trash together.
impl Manifest {
    fn ids(&self) -> HashSet<NodeId> {
        let mut ids = HashSet::new();
        tree::collect_ids(&self.binder, &mut ids);
        for t in &self.trash {
            tree::collect_ids(std::slice::from_ref(&t.node), &mut ids);
        }
        ids
    }

    fn contains(&self, id: NodeId) -> bool {
        self.ids().contains(&id)
    }

    fn find_mut(&mut self, id: NodeId) -> Option<&mut Node> {
        tree::find_mut(&mut self.binder, id).or_else(|| {
            self.trash
                .iter_mut()
                .find_map(|t| tree::find_mut(std::slice::from_mut(&mut t.node), id))
        })
    }

    fn take(&mut self, id: NodeId) -> Option<Node> {
        if let Some(node) = tree::take(&mut self.binder, id) {
            return Some(node);
        }
        if let Some(at) = self.trash.iter().position(|t| t.node.id == id) {
            return Some(self.trash.remove(at).node);
        }
        self.trash.iter_mut().find_map(|t| tree::take(&mut t.node.children, id))
    }
}

/// Turn a title into a folder name: `Hvað/hvar?` becomes `Hvað-hvar?.ritfang`.
pub(crate) fn folder_name(title: &str) -> Option<String> {
    let clean: String =
        title.chars().map(|c| if c == '/' || c.is_control() { '-' } else { c }).collect();
    // No leading dots: that would make a hidden folder.
    let clean = clean.trim_start_matches(['.', ' ']).trim_end();
    // File names may be 255 bytes at most, and ð counts as two.
    let mut end = clean.len().min(200);
    while !clean.is_char_boundary(end) {
        end -= 1;
    }
    (end > 0).then(|| format!("{}.ritfang", clean[..end].trim_end()))
}

fn lock(folder: &Path) -> Result<File> {
    let path = folder.join(".lock");
    let file = File::create(&path).map_err(|e| Error::io(&path, e))?;
    match file.try_lock() {
        Err(TryLockError::WouldBlock) => Err(Error::InUse),
        // Some network drives can't lock at all. Better to open than to refuse.
        Ok(()) | Err(TryLockError::Error(_)) => Ok(file),
    }
}
