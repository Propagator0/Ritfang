//! Kill a saving process over and over. Nothing it promised may be missing.
//!
//! This proves Ritfang survives being killed or crashing. It can't pull the
//! laptop's battery; for that we rely on the fsync calls in safe_write.rs.

use ritfang_core::{Place, Project};
use std::{
    io::{BufRead, BufReader},
    process::{Command, Stdio},
    thread,
    time::Duration,
};

#[test]
fn a_killed_ritfang_never_loses_a_finished_save() {
    let rounds: u64 = std::env::var("MURDERS").ok().and_then(|n| n.parse().ok()).unwrap_or(60);
    let dir = tempfile::tempdir().unwrap();
    let mut project = Project::create(dir.path(), "Tina").unwrap();
    project.add_document("The wanderer", Place::End).unwrap();
    let folder = project.folder().to_owned();
    drop(project);

    let mut promised = 0;
    let mut caught_mid_write = 0;
    for round in 0..rounds {
        let mut child = Command::new(env!("CARGO_BIN_EXE_victim"))
            .arg(&folder)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let out = BufReader::new(child.stdout.take().unwrap());
        // Read in the background so the victim never waits for us.
        let reader = thread::spawn(move || out.lines().map_while(Result::ok).last());

        thread::sleep(Duration::from_micros(15_000 + (round * 7_331) % 45_000));
        child.kill().unwrap(); // SIGKILL: no goodbye, no cleanup
        child.wait().unwrap();
        if let Some(last) = reader.join().unwrap() {
            promised = last.parse().unwrap();
        }
        caught_mid_write += std::fs::read_dir(folder.join("docs"))
            .unwrap()
            .chain(std::fs::read_dir(&folder).unwrap())
            .filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().ends_with(".tmp"))
            .count();

        let project = Project::open(&folder).expect("the project must still open");
        // The wanderer is in exactly one place: never lost, never doubled.
        let binder = &project.manifest().binder;
        assert_eq!(binder.len() + binder[0].children.len(), 2, "round {round}: {binder:?}");
        let text = project.read_document(project.manifest().binder[0].id).unwrap();
        if text.is_empty() {
            assert_eq!(promised, 0, "round {round}: the text vanished");
            continue;
        }
        let first: u64 = text.lines().next().unwrap().parse().unwrap();
        let last: u64 = text.lines().last().unwrap().parse().unwrap();
        assert_eq!(first, last, "round {round}: found a half-written document");
        assert!(first >= promised, "round {round}: {promised} was promised, found {first}");
    }
    println!(
        "{rounds} kills, {caught_mid_write} in the middle of a write, {promised} saves promised"
    );
    assert!(promised > 0, "the victim never managed to save, so this proved nothing");
}
