//! Stray thoughts: a line you want to keep but have no place for yet. They wait in
//! the inbox until you throw them away or make a document of them.

use crate::{
    Error, Node, NodeId, Place, Project, Result, project::HEADER, safe_write::safe_write, tree,
};
use jiff::Timestamp;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Thought {
    pub id: Uuid,
    pub text: String,
    /// When you had it.
    pub at: Timestamp,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Project {
    /// Keep a thought, newest first. `at` is for bringing back one you threw away.
    pub fn add_thought(&mut self, text: &str, at: Option<Timestamp>) -> Result<()> {
        let text = text.trim();
        if text.is_empty() {
            return Ok(());
        }
        let at = at.unwrap_or_else(Timestamp::now);
        let new = Thought { id: Uuid::new_v4(), text: text.to_owned(), at, extra: Map::new() };
        self.change(|m| {
            let index = m.inbox.iter().position(|t| t.at <= at).unwrap_or(m.inbox.len());
            m.inbox.insert(index, new);
            Ok(())
        })
    }

    pub fn edit_thought(&mut self, id: Uuid, text: &str) -> Result<()> {
        self.change(|m| {
            let thought = m.inbox.iter_mut().find(|t| t.id == id).ok_or(Error::NoSuchThought)?;
            thought.text = text.to_owned();
            Ok(())
        })
    }

    pub fn drop_thought(&mut self, id: Uuid) -> Result<()> {
        self.change(|m| {
            let at = m.inbox.iter().position(|t| t.id == id).ok_or(Error::NoSuchThought)?;
            m.inbox.remove(at);
            Ok(())
        })
    }

    /// Make a document of a thought. What you had written becomes its synopsis, and it
    /// leaves the inbox in the same step, so it's never in both places or in neither.
    pub fn plant_thought(&mut self, id: Uuid, place: Place) -> Result<NodeId> {
        let thought = self.manifest().inbox.iter().find(|t| t.id == id);
        let synopsis = thought.ok_or(Error::NoSuchThought)?.text.clone();
        let mut node = Node::new(Uuid::new_v4(), "Untitled");
        node.synopsis = synopsis;
        let new = node.id;
        // Text first, binder second, like every other new document.
        safe_write(&self.document_path(new), HEADER.as_bytes())?;
        self.change(|m| {
            m.inbox.retain(|t| t.id != id);
            tree::insert(&mut m.binder, node, place)
        })?;
        Ok(new)
    }
}
