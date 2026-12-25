//! How many words there are, and how many you wrote on which day.

use crate::{
    Error, Node, NodeId, Project, Result, project::HEADER, safe_write::safe_write,
    search::plain_text,
};
use jiff::{Timestamp, civil::Date};
use serde::Serialize;
use std::{collections::BTreeMap, fs, path::PathBuf};

/// One document, measured.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Measure {
    pub id: NodeId,
    pub words: usize,
    /// When its text was last saved.
    pub touched: Option<Timestamp>,
}

impl Project {
    /// Count every document, in the binder and in the trash. Like the search, this
    /// reads all the files each time, so there is no old number that could be wrong.
    pub fn measure(&self) -> Vec<Measure> {
        let mut all = Vec::new();
        self.measure_in(&self.manifest().binder, &mut all);
        for t in &self.manifest().trash {
            self.measure_in(std::slice::from_ref(&t.node), &mut all);
        }
        all
    }

    fn measure_in(&self, nodes: &[Node], all: &mut Vec<Measure>) {
        for node in nodes {
            let path = self.document_path(node.id);
            // One that can't be read counts as nothing here. You hear about it when
            // you open it.
            let text = fs::read_to_string(&path).unwrap_or_default();
            let text = text.strip_prefix(HEADER).unwrap_or(&text);
            let touched = fs::metadata(&path).and_then(|m| m.modified()).ok();
            all.push(Measure {
                id: node.id,
                words: count_words(&plain_text(text)),
                touched: touched.and_then(|t| Timestamp::try_from(t).ok()),
            });
            self.measure_in(&node.children, all);
        }
    }

    /// How many words you wrote on which day, as far back as it goes. A day on which
    /// you cut more than you wrote is below zero.
    pub fn days(&self) -> Result<BTreeMap<Date, i64>> {
        let path = self.days_path();
        match fs::read(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(e) => Err(Error::io(&path, e)),
            Ok(json) => serde_json::from_slice(&json)
                .map_err(|e| Error::Damaged { path: path.clone(), why: e.to_string() }),
        }
    }

    /// Remember how many words a day has come to so far.
    pub fn set_day(&self, day: Date, words: i64) -> Result<()> {
        // It's a file of its own, because it changes every time you've typed a little,
        // and project.json is too precious to be written that often for a number.
        let mut days = match self.days() {
            // Somebody damaged it. Set it aside and start over: a broken diary must
            // never stand in the way of the writing itself.
            Err(Error::Damaged { path, .. }) => {
                let aside = path.with_extension("damaged.json");
                fs::rename(&path, &aside).map_err(|e| Error::io(&path, e))?;
                BTreeMap::new()
            }
            other => other?,
        };
        if days.insert(day, words) == Some(words) {
            return Ok(());
        }
        let mut json = serde_json::to_vec_pretty(&days).expect("days are always valid JSON");
        json.push(b'\n');
        safe_write(&self.days_path(), &json)
    }

    fn days_path(&self) -> PathBuf {
        self.folder().join("days.json")
    }
}

/// The same rules as `countWords` in src/html.ts, so the number doesn't jump when you
/// open something: a lone dash is not a word, and "ég-ið" is one.
fn count_words(text: &str) -> usize {
    text.split_whitespace().filter(|w| w.chars().any(char::is_alphanumeric)).count()
}
