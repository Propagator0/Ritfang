//! The heart of Ritfang: a project is a plain folder, and this crate is the
//! only code allowed to write in it.
//!
//! ```text
//! Tina.ritfang/
//!   project.json      the binder: titles and order
//!   docs/<id>.html    one file per document
//!   .lock             stops two Ritfangs from opening the same project
//! ```

mod error;
mod project;
mod safe_write;

pub use error::{Error, Result};
pub use project::{Kind, Manifest, Node, NodeId, Project};
