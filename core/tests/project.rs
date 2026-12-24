use ritfang_core::{Error, Place, Project};
use std::fs;

#[test]
fn writing_survives_closing_and_opening() {
    let dir = tempfile::tempdir().unwrap();
    let mut p = Project::create(dir.path(), "  Kartöfluþjófurinn ").unwrap();
    assert!(p.folder().ends_with("Kartöfluþjófurinn.ritfang"));
    let first = p.manifest().binder[0].id;
    let second = p.add_document("Kafli 2", Place::End).unwrap();
    p.rename(first, "Kafli 1").unwrap();
    p.write_document(second, "<p>Það var  einu sinni</p>\n").unwrap();
    let before = p.manifest().clone();
    let folder = p.folder().to_owned();
    drop(p);

    let p = Project::open(&folder).unwrap();
    assert_eq!(p.manifest(), &before);
    assert_eq!(p.manifest().binder[0].title, "Kafli 1");
    assert_eq!(p.read_document(second).unwrap(), "<p>Það var  einu sinni</p>\n");
    assert_eq!(p.read_document(first).unwrap(), "");
}

#[test]
fn the_same_project_cannot_be_open_twice() {
    let dir = tempfile::tempdir().unwrap();
    let p = Project::create(dir.path(), "Tina").unwrap();
    let folder = p.folder().to_owned();
    assert!(matches!(Project::open(&folder), Err(Error::InUse)));
    drop(p);
    assert!(Project::open(&folder).is_ok());
}

#[test]
fn an_existing_project_is_never_overwritten() {
    let dir = tempfile::tempdir().unwrap();
    Project::create(dir.path(), "Tina").unwrap();
    assert!(matches!(Project::create(dir.path(), "Tina"), Err(Error::AlreadyExists(_))));
}

#[test]
fn odd_titles_make_safe_folders() {
    let dir = tempfile::tempdir().unwrap();
    for (title, folder) in [("../../etc", "-..-etc.ritfang"), ("a/b", "a-b.ritfang")] {
        let p = Project::create(dir.path(), title).unwrap();
        assert_eq!(p.folder(), dir.path().join(folder));
        assert_eq!(p.manifest().title, title);
    }
    for title in ["", "   ", "..."] {
        assert!(matches!(Project::create(dir.path(), title), Err(Error::EmptyTitle)));
    }
    assert!(Project::create(dir.path(), &"ð".repeat(300)).is_ok());
}

#[test]
fn a_missing_document_is_an_error_and_never_an_empty_page() {
    let dir = tempfile::tempdir().unwrap();
    let p = Project::create(dir.path(), "Tina").unwrap();
    let id = p.manifest().binder[0].id;
    fs::remove_file(p.folder().join(format!("docs/{id}.html"))).unwrap();
    assert!(matches!(p.read_document(id), Err(Error::Io { .. })));
}

#[test]
fn text_the_binder_forgot_is_recovered() {
    let dir = tempfile::tempdir().unwrap();
    let p = Project::create(dir.path(), "Tina").unwrap();
    let folder = p.folder().to_owned();
    drop(p);
    let id = "7f2c1f0e-0000-4000-8000-000000000001";
    fs::write(folder.join(format!("docs/{id}.html")), "<p>lost</p>").unwrap();

    let p = Project::open(&folder).unwrap();
    let found = &p.manifest().binder[1];
    assert_eq!((found.title.as_str(), found.id.to_string().as_str()), ("Recovered", id));
    assert_eq!(p.read_document(found.id).unwrap(), "<p>lost</p>");
}

#[test]
fn newer_projects_are_refused_and_unknown_fields_are_kept() {
    let dir = tempfile::tempdir().unwrap();
    let p = Project::create(dir.path(), "Tina").unwrap();
    let id = p.manifest().binder[0].id;
    let json = p.folder().join("project.json");
    let folder = p.folder().to_owned();
    drop(p);

    let text = fs::read_to_string(&json).unwrap();
    fs::write(
        &json,
        text.replace("\"title\": \"Untitled\"", "\"title\": \"A\", \"mood\": \"wet\""),
    )
    .unwrap();
    let mut p = Project::open(&folder).unwrap();
    p.rename(id, "B").unwrap();
    drop(p);
    let text = fs::read_to_string(&json).unwrap();
    assert!(text.contains("\"mood\": \"wet\""), "{text}");

    fs::write(&json, text.replace("\"format\": 2", "\"format\": 3")).unwrap();
    assert!(matches!(Project::open(&folder), Err(Error::TooNew(3))));
    assert!(matches!(Project::open(dir.path()), Err(Error::NotAProject(_))));
}

#[test]
fn a_project_from_the_first_version_still_opens() {
    let dir = tempfile::tempdir().unwrap();
    let id = "366658bb-036c-41a3-a8d7-c0393e6b97af";
    fs::create_dir(dir.path().join("docs")).unwrap();
    fs::write(dir.path().join(format!("docs/{id}.html")), "<p>gamalt</p>").unwrap();
    fs::write(
        dir.path().join("project.json"),
        format!(
            r#"{{"format": 1, "id": "{id}", "title": "test 01",
                "binder": [{{"id": "{id}", "title": "A", "kind": "text"}}]}}"#
        ),
    )
    .unwrap();
    let mut p = Project::open(dir.path()).unwrap();
    let a = p.manifest().binder[0].id;
    assert_eq!(p.read_document(a).unwrap(), "<p>gamalt</p>");
    p.rename(a, "B").unwrap();
    assert_eq!(p.manifest().format, 2);
}
