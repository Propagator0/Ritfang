//! The heart of Ritfang: a project is a plain folder, and this crate is the
//! only code allowed to write in it.
//!
//! ```text
//! Tina.ritfang/
//!   project.json      the binder and the trash: titles, order, nesting
//!   docs/<id>.html    one file per document
//!   notes/<id>.txt    notes about a document, if it has any
//!   days.json         how many words you wrote on which day
//!   snapshots/<id>/   older versions of a document, one file each
//!   .lock             stops two Ritfangs from opening the same project
//! ```

mod backups;
mod counting;
mod error;
mod inbox;
mod project;
mod safe_write;
mod search;
mod snapshots;
mod tree;

pub use backups::{Backup, restore_backup};
pub use counting::Measure;
pub use error::{Error, Result};
pub use inbox::Thought;
pub use project::{Color, Kind, Manifest, Node, NodeId, Project, Status, Trashed};
pub use search::Found;
pub use snapshots::Snapshot;
pub use tree::Place;
