//! Snapshots, notes, backups and search.

use ritfang_core::{Error, NodeId, Place, Project, restore_backup};
use std::{fs, path::Path};

fn project(dir: &Path) -> (Project, NodeId) {
    let p = Project::create(dir, "Tína").unwrap();
    let id = p.manifest().binder[0].id;
    (p, id)
}

#[test]
fn going_back_is_never_a_one_way_trip() {
    let dir = tempfile::tempdir().unwrap();
    let (p, id) = project(dir.path());
    p.write_document(id, "<p>fyrsta</p>\n").unwrap();
    let first = p.take_snapshot(id, "  Áður en <b> &amp;\nbreyttist ").unwrap();
    p.write_document(id, "<p>önnur</p>\n").unwrap();

    assert_eq!(p.restore_snapshot(id, &first.key).unwrap(), "<p>fyrsta</p>\n");
    assert_eq!(p.read_document(id).unwrap(), "<p>fyrsta</p>\n");
    let all = p.snapshots(id).unwrap();
    let labels: Vec<_> = all.iter().map(|s| s.label.as_str()).collect();
    assert_eq!(labels, ["Before going back", "Áður en <b> &amp; breyttist"]);
    assert_eq!(p.read_snapshot(id, &all[0].key).unwrap(), "<p>önnur</p>\n");

    // Going back to what you already have doesn't pile up copies.
    p.restore_snapshot(id, &first.key).unwrap();
    assert_eq!(p.snapshots(id).unwrap().len(), 2);
    p.delete_snapshot(id, &first.key).unwrap();
    assert_eq!(p.snapshots(id).unwrap().len(), 1);
}

#[test]
fn quick_snapshots_do_not_overwrite_each_other() {
    let dir = tempfile::tempdir().unwrap();
    let (p, id) = project(dir.path());
    for _ in 0..20 {
        p.take_snapshot(id, "").unwrap();
    }
    assert_eq!(p.snapshots(id).unwrap().len(), 20);
}

#[test]
fn a_snapshot_key_cannot_point_somewhere_else() {
    let dir = tempfile::tempdir().unwrap();
    let (p, id) = project(dir.path());
    for key in ["../../project", "", "2026-12-24", &format!("../../docs/{id}")] {
        assert!(matches!(p.read_snapshot(id, key), Err(Error::NoSuchSnapshot)), "{key}");
        assert!(matches!(p.delete_snapshot(id, key), Err(Error::NoSuchSnapshot)), "{key}");
    }
}

#[test]
fn notes_and_synopsis_are_kept_and_go_when_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let (mut p, id) = project(dir.path());
    assert_eq!(p.read_notes(id).unwrap(), "");
    p.write_notes(id, "").unwrap();
    assert!(!p.folder().join("notes").exists());
    p.write_notes(id, "Muna:\n  hattur").unwrap();
    p.set_synopsis(id, "Tína fer").unwrap();
    p.take_snapshot(id, "").unwrap();
    let folder = p.folder().to_owned();
    drop(p);

    let mut p = Project::open(&folder).unwrap();
    assert_eq!(p.read_notes(id).unwrap(), "Muna:\n  hattur");
    assert_eq!(p.manifest().binder[0].synopsis, "Tína fer");
    p.trash(&[id]).unwrap();
    assert_eq!(p.snapshots(id).unwrap().len(), 1);
    p.empty_trash().unwrap();
    for sub in ["docs", "notes", "snapshots"] {
        assert_eq!(fs::read_dir(folder.join(sub)).unwrap().count(), 0, "{sub}");
    }
}

#[test]
fn a_backup_can_be_brought_back_after_the_worst() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("backups/deep");
    let (mut p, id) = project(dir.path());
    p.write_document(id, "<p>dýrmætt</p>\n").unwrap();
    p.write_notes(id, "leyndarmál").unwrap();
    p.take_snapshot(id, "v1").unwrap();
    p.add_document("Tveir", Place::Inside(id)).unwrap();

    let zip = p.back_up(&root).unwrap().expect("the first one is always made");
    assert_eq!(p.back_up(&root).unwrap(), None, "nothing changed");
    assert_eq!(p.backups(&root).len(), 1);
    let (binder, old_id) = (p.manifest().binder.clone(), p.manifest().id);

    let folder = p.folder().to_owned();
    drop(p);
    fs::remove_dir_all(&folder).unwrap(); // the worst

    let new = restore_backup(&zip, dir.path()).unwrap();
    let again = restore_backup(&zip, dir.path()).unwrap();
    assert_ne!(new, again);
    let p = Project::open(&new).unwrap();
    assert_eq!(p.manifest().binder, binder);
    assert_ne!(p.manifest().id, old_id);
    assert!(p.manifest().title.starts_with("Tína (backup 20"), "{}", p.manifest().title);
    assert_eq!(p.read_document(id).unwrap(), "<p>dýrmætt</p>\n");
    assert_eq!(p.read_notes(id).unwrap(), "leyndarmál");
    assert_eq!(p.snapshots(id).unwrap()[0].label, "v1");
    // The copy keeps its own backups.
    assert!(p.backups(&root).is_empty());
}

#[test]
fn a_change_of_one_letter_makes_a_new_backup() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("backups");
    let (p, id) = project(dir.path());
    p.write_document(id, "<p>a</p>").unwrap();
    p.back_up(&root).unwrap();
    p.write_document(id, "<p>b</p>").unwrap();
    assert!(p.back_up(&root).unwrap().is_some());
}

#[test]
fn backups_refuse_silly_places() {
    let dir = tempfile::tempdir().unwrap();
    let (p, _) = project(dir.path());
    let inside = p.folder().join("docs");
    assert!(matches!(p.back_up(&inside), Err(Error::BackupInsideProject)));
    let junk = dir.path().join("junk.zip");
    fs::write(&junk, "not a zip").unwrap();
    assert!(matches!(restore_backup(&junk, dir.path()), Err(Error::NotABackup { .. })));
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2, "it left something behind");
}

#[test]
fn search_finds_what_a_person_would() {
    let dir = tempfile::tempdir().unwrap();
    let (mut p, a) = project(dir.path());
    let b = p.add_document("Þjófurinn", Place::Inside(a)).unwrap();
    let c = p.add_document("Hattur", Place::End).unwrap();
    p.write_document(
        a,
        "<p>Áður</p>\n<p>Hún <strong>kart</strong>afla &amp; <a href=\"x>y\">þjófur</a> &lt;p&gt;</p>\n<p>Kartafla</p>\n",
    )
    .unwrap();
    p.write_notes(c, "sjá ÞJÓFUR í bók").unwrap();
    p.set_synopsis(c, "strong").unwrap();

    let hits = |q: &str| p.search(q).iter().map(|f| f.id).collect::<Vec<_>>();
    assert_eq!(hits("þjófur"), [a, b, c]);
    assert_eq!(hits("KARTAFLA"), [a]); // even when half of it is bold
    assert_eq!(hits("strong"), [c]); // never the HTML itself
    assert_eq!(hits("& þjófur <p>"), [a]);
    assert!(hits("adur").is_empty());
    assert!(hits("áðurhún").is_empty()); // not across paragraphs
    assert!(hits("  ").is_empty());

    let found = &p.search("kartafla")[0];
    assert_eq!(found.count, 2);
    let s = found.snippet.as_ref().unwrap();
    assert_eq!(
        (s.before.as_str(), s.hit.as_str(), s.after.as_str()),
        ("Hún ", "kartafla", " & þjófur <p>")
    );
    let found = p.search("bók");
    assert_eq!(found[0].snippet.as_ref().unwrap().place, "notes");

    p.trash(&[a]).unwrap();
    assert_eq!(p.search("þjófur").len(), 1);
}

#[test]
#[ignore = "a stopwatch, not a test: cargo test --release stopwatch -- --ignored --nocapture"]
fn stopwatch() {
    let dir = tempfile::tempdir().unwrap();
    let (mut p, _) = project(dir.path());
    let page =
        "<p>Það var einu sinni kartafla sem átti sér draum um að sjá sjóinn.</p>\n".repeat(75);
    for i in 0..500 {
        let id = p.add_document(&format!("Kafli {i}"), Place::End).unwrap();
        p.write_document(id, &page).unwrap();
    }
    let t = std::time::Instant::now();
    assert_eq!(p.search("sjóinn").len(), 500);
    println!("search 500 documents, 487,500 words: {:?}", t.elapsed());
    for what in ["first", "unchanged"] {
        let t = std::time::Instant::now();
        p.back_up(&dir.path().join("b")).unwrap();
        println!("{what} backup: {:?}", t.elapsed());
    }
}
