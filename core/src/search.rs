//! Search by reading everything, every time. Even a very long novel is only a
//! few megabytes, which takes a moment too short to notice, and there is no
//! index that could be out of date.

use crate::{Node, NodeId, Project};
use serde::Serialize;

/// How much text to show around what was found, in letters.
const AROUND: usize = 40;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Found {
    pub id: NodeId,
    pub title: String,
    pub in_title: bool,
    /// How many times it's in the text itself.
    pub count: usize,
    pub snippet: Option<Snippet>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Snippet {
    /// "text", "synopsis", "sticky" or "notes"
    pub place: &'static str,
    pub before: String,
    pub hit: String,
    pub after: String,
}

impl Project {
    /// Every document in the binder with `query` in its title, text, synopsis,
    /// sticky note or notes, in binder order. Capitals don't matter; accents do, because in
    /// Icelandic "sýna" and "sina" are different words.
    pub fn search(&self, query: &str) -> Vec<Found> {
        let query: Vec<char> = query.trim().chars().map(lower).collect();
        let mut found = Vec::new();
        if !query.is_empty() {
            self.search_in(&self.manifest().binder, &query, &mut found);
        }
        found
    }

    fn search_in(&self, nodes: &[Node], query: &[char], found: &mut Vec<Found>) {
        for node in nodes {
            // A file that can't be read is reported when you open it. Here it
            // shouldn't stop you from finding things in the others.
            let text = self.read_document(node.id).map(|h| plain_text(&h)).unwrap_or_default();
            let notes = self.read_notes(node.id).unwrap_or_default();
            let in_title = look(&node.title, query, "title").0 > 0;
            let (count, in_text) = look(&text, query, "text");
            let snippet = in_text
                .or_else(|| look(&node.synopsis, query, "synopsis").1)
                .or_else(|| look(&node.sticky, query, "sticky").1)
                .or_else(|| look(&notes, query, "notes").1);
            if in_title || snippet.is_some() {
                let title = node.title.clone();
                found.push(Found { id: node.id, title, in_title, count, snippet });
            }
            self.search_in(&node.children, query, found);
        }
    }
}

/// How often `query` is in `text`, and the first place with a little around it.
fn look(text: &str, query: &[char], place: &'static str) -> (usize, Option<Snippet>) {
    let letters: Vec<char> = text.chars().collect();
    let lowered: Vec<char> = letters.iter().copied().map(lower).collect();
    let mut count = 0;
    let mut first = None;
    let mut at = 0;
    while at + query.len() <= lowered.len() {
        if lowered[at..].starts_with(query) {
            count += 1;
            first.get_or_insert(at);
            at += query.len();
        } else {
            at += 1;
        }
    }
    let snippet = first.map(|at| {
        let end = at + query.len();
        // Stay inside the paragraph.
        let from = letters[..at].iter().rposition(|c| *c == '\n').map_or(0, |i| i + 1);
        let to = letters[end..].iter().position(|c| *c == '\n').map_or(letters.len(), |i| end + i);
        let start = from.max(at.saturating_sub(AROUND));
        let stop = to.min(end + AROUND);
        let cut = |yes: bool| if yes { "…" } else { "" };
        let string = |part: &[char]| part.iter().collect::<String>();
        Snippet {
            place,
            before: format!("{}{}", cut(start > from), string(&letters[start..at])),
            hit: string(&letters[at..end]),
            after: format!("{}{}", string(&letters[end..stop]), cut(stop < to)),
        }
    });
    (count, snippet)
}

/// One letter in, one letter out, so positions still match the original.
fn lower(c: char) -> char {
    c.to_lowercase().next().unwrap_or(c)
}

/// The words in a document file, one paragraph per line.
pub(crate) fn plain_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        // The tag ends at the first > that isn't inside quotes.
        let mut quote = None;
        let end = rest.char_indices().find(|(_, c)| match (quote, c) {
            (None, '>') => true,
            (None, '"' | '\'') => {
                quote = Some(*c);
                false
            }
            (Some(q), c) => {
                if q == *c {
                    quote = None;
                }
                false
            }
            _ => false,
        });
        let Some((end, _)) = end else { return unescape(&out) };
        let name = rest[1..end].trim_start_matches('/');
        let inline = ["strong", "em", "u", "s", "a", "code"];
        if !inline.contains(&name.split([' ', '/']).next().unwrap_or("")) {
            out.push('\n');
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    unescape(&out)
}

pub(crate) fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

pub(crate) fn unescape(text: &str) -> String {
    // &amp; goes last, or "&amp;lt;" would wrongly become "<".
    text.replace("&nbsp;", "\u{a0}")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
}
