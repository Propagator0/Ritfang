//! A program that exists to be killed. `tests/murder.rs` starts it, shoots it
//! at a random moment, and checks what it left behind.
//!
//! It saves the same document again and again and prints each version number
//! AFTER the save has returned. A printed number is a promise: that text is safe.

use ritfang_core::Project;
use std::{env, io::Write, path::Path};

fn main() {
    let folder = env::args().nth(1).expect("usage: victim <project folder>");
    let mut project = Project::open(Path::new(&folder)).expect("open");
    let id = project.manifest().binder[0].id;
    let old = project.read_document(id).expect("read");
    let mut version: u64 = old.lines().next().and_then(|l| l.parse().ok()).unwrap_or(0);

    let mut out = std::io::stdout();
    loop {
        version += 1;
        // Big and uneven, so the kill often lands in the middle of a write.
        let body = "Tína synti. ".repeat(1 + (version as usize * 7919) % 40_000);
        project.write_document(id, &format!("{version}\n{body}\n{version}")).expect("write");
        // Rename too, so project.json is also in danger.
        project.rename(id, &version.to_string()).expect("rename");
        writeln!(out, "{version}").and_then(|_| out.flush()).expect("print");
    }
}
