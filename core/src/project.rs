use crate::{
    Error, Result, Thought,
    safe_write::{ensure_folder, remove_leftovers, safe_write, sync_folder},
    tree::{self, Place},
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{
    collections::{BTreeMap, HashSet},
    fs::{self, File, TryLockError},
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub type NodeId = Uuid;

/// Goes up only when an older Ritfang would misread the project.
///   1  the seed
///   2  trash. (Version 1 would have put trashed text back in the binder.)
///   3  indents and tab stops in the text, which version 2 would have dropped
///      without a word, and kinds, colors and status, which it can't read.
const FORMAT: u32 = 3;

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
    /// The yellow note stuck to this branch in the overview.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub sticky: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<Color>,
    /// Everything inside shows a weaker version of the color, unless it has its
    /// own. Said once here and not copied to each of them, so what you move in
    /// later joins them, and what you move out doesn't stay painted.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub color_inside: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<Status>,
    /// How many words you want this to have, counting everything inside it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<u32>,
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
    Code,
    Research,
    Person,
    Place,
    Idea,
}

/// Only names. What they look like is up to the interface, which has a light and
/// a dark version of each.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Color {
    Red,
    Orange,
    Yellow,
    Green,
    Teal,
    Blue,
    Purple,
    Pink,
}

/// How far along the writing is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Draft,
    FirstDraft,
    Revised,
    Done,
}

/// What project.json holds. The order of `binder` is the order on screen.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub format: u32,
    pub id: Uuid,
    pub title: String,
    /// The sticky note on the project itself.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub sticky: String,
    /// How many words the whole book should have.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<u32>,
    /// How many you want to write in a day.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub day_goal: Option<u32>,
    /// What a color stands for in this book, like "The thieves" for orange.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub color_names: BTreeMap<Color, String>,
    /// Stray thoughts that don't belong to anything yet.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inbox: Vec<Thought>,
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
                sticky: String::new(),
                goal: None,
                day_goal: None,
                color_names: BTreeMap::new(),
                inbox: Vec::new(),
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

    /// The note on a branch in the overview. None is the project itself.
    pub fn set_sticky(&mut self, id: Option<NodeId>, text: &str) -> Result<()> {
        self.change(|m| {
            let sticky = match id {
                Some(id) => &mut m.find_mut(id).ok_or(Error::NoSuchDocument)?.sticky,
                None => &mut m.sticky,
            };
            *sticky = text.to_owned();
            Ok(())
        })
    }

    pub fn set_kind(&mut self, ids: &[NodeId], kind: Kind) -> Result<()> {
        self.for_each(ids, |n| n.kind = kind)
    }

    pub fn set_status(&mut self, ids: &[NodeId], status: Option<Status>) -> Result<()> {
        self.for_each(ids, |n| n.status = status)
    }

    pub fn set_goal(&mut self, ids: &[NodeId], goal: Option<u32>) -> Result<()> {
        self.for_each(ids, |n| n.goal = goal.filter(|g| *g > 0))
    }

    /// The goals that aren't about one document: for the whole book, and for a day.
    pub fn set_big_goals(&mut self, book: Option<u32>, day: Option<u32>) -> Result<()> {
        self.change(|m| {
            m.goal = book.filter(|g| *g > 0);
            m.day_goal = day.filter(|g| *g > 0);
            Ok(())
        })
    }

    /// Say what a color stands for. An empty name takes it back.
    pub fn name_color(&mut self, color: Color, name: &str) -> Result<()> {
        self.change(|m| {
            match name.trim() {
                "" => m.color_names.remove(&color),
                name => m.color_names.insert(color, name.to_owned()),
            };
            Ok(())
        })
    }

    /// Color these, or with `inside` everything in them as well. Then whatever
    /// colors the things inside had are gone: you asked for one color.
    pub fn set_color(&mut self, ids: &[NodeId], color: Option<Color>, inside: bool) -> Result<()> {
        fn clear(nodes: &mut [Node]) {
            for n in nodes {
                (n.color, n.color_inside) = (None, false);
                clear(&mut n.children);
            }
        }
        self.for_each(ids, |n| {
            (n.color, n.color_inside) = (color, inside && color.is_some());
            if inside {
                clear(&mut n.children);
            }
        })
    }

    /// Do the same to several nodes: all of them, or none if one is unknown.
    fn for_each(&mut self, ids: &[NodeId], edit: impl Fn(&mut Node)) -> Result<()> {
        self.change(|m| {
            for id in ids {
                edit(m.find_mut(*id).ok_or(Error::NoSuchDocument)?);
            }
            Ok(())
        })
    }

    /// The project's own name. The folder keeps the name it was made with, so
    /// nothing that points to it breaks.
    pub fn rename_project(&mut self, title: &str) -> Result<()> {
        let title = title.trim();
        if title.is_empty() {
            return Err(Error::EmptyTitle);
        }
        self.change(|m| {
            m.title = title.to_owned();
            Ok(())
        })
    }

    /// Move nodes, with everything inside them, so they stand next to each other
    /// in the order given. All of them move or none do. Also works on things in
    /// the trash, which is how dragging them back out works.
    pub fn move_nodes(&mut self, ids: &[NodeId], place: Place) -> Result<()> {
        if ids == place.target().as_slice() {
            return Ok(()); // next to itself is where it already is
        }
        self.change(|m| {
            let ids = m.outermost(ids)?;
            // Work out the spot before taking anything away, while the neighbor it
            // is named after is sure to be there. It may be one of those moving.
            let (parent, mut index) = tree::spot(&m.binder, place)?;
            if let Some(p) = parent
                && ids.iter().any(|id| m.find(*id).is_some_and(|n| tree::contains(n, p)))
            {
                return Err(Error::InsideItself);
            }
            // Everything that leaves from above the spot shifts it up by one.
            index -= tree::children(&m.binder, parent)[..index]
                .iter()
                .filter(|n| ids.contains(&n.id))
                .count();
            let nodes: Vec<Node> = ids.iter().filter_map(|id| m.take(*id)).collect();
            tree::children_mut(&mut m.binder, parent).splice(index..index, nodes);
            tree::check_depth(&m.binder)
        })
    }

    /// Move nodes to the trash. Nothing is deleted.
    pub fn trash(&mut self, ids: &[NodeId]) -> Result<()> {
        self.change(|m| {
            let mut going = Vec::new();
            for id in m.outermost(ids)? {
                // What's in the trash already just stays there.
                if let Some((parent, index)) = tree::locate(&m.binder, id) {
                    going.push((id, parent, index));
                }
            }
            for (at, (id, parent, index)) in going.into_iter().enumerate() {
                let node = tree::take(&mut m.binder, id).expect("we just found it");
                m.trash.insert(at, Trashed { parent, index, node });
            }
            Ok(())
        })
    }

    /// Make several documents into one. The first one gets the text, notes, synopses
    /// and sticky notes of all of them, in the order given, their word goals added up,
    /// and whatever was inside the others. The others go to the trash with their own text still in them, and
    /// the first gets a snapshot of how it was. So nothing here is ever lost.
    pub fn merge(&mut self, ids: &[NodeId]) -> Result<NodeId> {
        let [first, rest @ ..] = ids else { return Err(Error::NoSuchDocument) };
        if rest.is_empty() || ids.iter().any(|id| tree::find(&self.manifest.binder, *id).is_none())
        {
            return Err(Error::NoSuchDocument);
        }
        // Read everything before changing anything. If one can't be read, we stop
        // here and nothing has happened.
        let texts = ids.iter().map(|id| self.read_document(*id)).collect::<Result<Vec<_>>>()?;
        let notes = ids.iter().map(|id| self.read_notes(*id)).collect::<Result<Vec<_>>>()?;

        let blank = |t: &&String| !matches!(t.trim(), "" | "<p></p>");
        let mut text = String::new();
        for t in texts.iter().filter(blank) {
            text.push_str(t.trim_end_matches('\n'));
            text.push('\n');
        }
        let all_notes = join(&notes, "\n\n");

        if blank(&&texts[0]) {
            self.take_snapshot(*first, "Before merging")?;
        }
        // Text first, binder second, as always. A crash in between leaves some
        // text in two places, which beats leaving it in none.
        self.write_notes(*first, &all_notes)?;
        self.write_document(*first, &text)?;
        let done = self.change(|m| {
            let node = m.find(*first).ok_or(Error::NoSuchDocument)?;
            let mut synopses = vec![node.synopsis.clone()];
            let mut stickies = vec![node.sticky.clone()];
            let mut goal = node.goal;
            for (nth, id) in rest.iter().enumerate() {
                let (parent, index) = tree::locate(&m.binder, *id).ok_or(Error::NoSuchDocument)?;
                let mut node = tree::take(&mut m.binder, *id).expect("we just found it");
                synopses.push(node.synopsis.clone());
                stickies.push(node.sticky.clone());
                goal = match (goal, node.goal) {
                    (Some(a), Some(b)) => Some(a.saturating_add(b)),
                    (a, b) => a.or(b),
                };
                // Its children go where it stood if it was inside the first one,
                // and otherwise after the first one's own.
                let children = std::mem::take(&mut node.children);
                let to = tree::children_mut(&mut m.binder, Some(*first));
                let at = if parent == Some(*first) { index } else { to.len() };
                to.splice(at..at, children);
                m.trash.insert(nth, Trashed { parent, index, node });
            }
            let node = m.find_mut(*first).ok_or(Error::NoSuchDocument)?;
            node.synopsis = join(&synopses, "\n");
            node.sticky = join(&stickies, "\n");
            node.goal = goal;
            tree::check_depth(&m.binder)
        });
        if let Err(e) = done {
            // Refused, or the binder couldn't be saved: take the text back out.
            let _ = self.write_document(*first, &texts[0]);
            let _ = self.write_notes(*first, &notes[0]);
            return Err(e);
        }
        Ok(*first)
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

    pub(crate) fn document_path(&self, id: NodeId) -> PathBuf {
        self.folder.join("docs").join(format!("{id}.html"))
    }

    pub(crate) fn check(&self, id: NodeId) -> Result<()> {
        if self.manifest.contains(id) { Ok(()) } else { Err(Error::NoSuchDocument) }
    }

    /// Change a copy of the manifest, save it, and only then keep it. If the
    /// change is refused or the save fails, everything stays as it was.
    pub(crate) fn change(&mut self, edit: impl FnOnce(&mut Manifest) -> Result<()>) -> Result<()> {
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
    pub(crate) fn new(id: NodeId, title: &str) -> Self {
        Node {
            id,
            title: title.trim().to_owned(),
            kind: Kind::Text,
            synopsis: String::new(),
            sticky: String::new(),
            color: None,
            color_inside: false,
            status: None,
            goal: None,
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

    fn find(&self, id: NodeId) -> Option<&Node> {
        tree::find(&self.binder, id).or_else(|| {
            self.trash.iter().find_map(|t| tree::find(std::slice::from_ref(&t.node), id))
        })
    }

    /// Leave out whatever is inside something else on the list: it comes along
    /// anyway. An unknown id is an error.
    fn outermost(&self, ids: &[NodeId]) -> Result<Vec<NodeId>> {
        let nodes = ids
            .iter()
            .map(|id| self.find(*id).ok_or(Error::NoSuchDocument))
            .collect::<Result<Vec<_>>>()?;
        let mut kept: Vec<NodeId> = Vec::new();
        for id in ids {
            let inside = nodes.iter().any(|n| n.id != *id && tree::contains(n, *id));
            if !inside && !kept.contains(id) {
                kept.push(*id);
            }
        }
        Ok(kept)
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

/// Join the parts that have something in them.
fn join(parts: &[String], between: &str) -> String {
    let parts: Vec<&str> = parts.iter().map(|p| p.trim_end()).filter(|p| !p.is_empty()).collect();
    parts.join(between)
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
