//! What the desk is made of: goals, names for the colors, words per day, stray
//! thoughts, and counting.

use ritfang_core::{Color, Error, Place, Project};
use std::fs;

fn project() -> (Project, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    (Project::create(dir.path(), "Tina").unwrap(), dir)
}

#[test]
fn goals_and_color_names_are_remembered() {
    let (mut p, _dir) = project();
    let a = p.manifest().binder[0].id;
    let b = p.add_document("b", Place::End).unwrap();
    p.set_goal(&[a, b], Some(1000)).unwrap();
    p.set_goal(&[b], Some(0)).unwrap(); // a goal of nothing is no goal
    p.set_big_goals(Some(80_000), Some(800)).unwrap();
    p.name_color(Color::Orange, "  The thieves ").unwrap();
    p.name_color(Color::Blue, "The court").unwrap();
    p.name_color(Color::Blue, " ").unwrap();
    let folder = p.folder().to_owned();
    drop(p);

    let p = Project::open(&folder).unwrap();
    let m = p.manifest();
    assert_eq!((m.binder[0].goal, m.binder[1].goal), (Some(1000), None));
    assert_eq!((m.goal, m.day_goal), (Some(80_000), Some(800)));
    assert_eq!(m.color_names.iter().collect::<Vec<_>>(), [(&Color::Orange, &"The thieves".into())]);
}

#[test]
fn merging_adds_the_goals_up() {
    let (mut p, _dir) = project();
    let a = p.manifest().binder[0].id;
    let b = p.add_document("b", Place::End).unwrap();
    let c = p.add_document("c", Place::End).unwrap();
    p.set_goal(&[b], Some(300)).unwrap();
    p.set_goal(&[c], Some(200)).unwrap();
    p.merge(&[a, b, c]).unwrap();
    assert_eq!(p.manifest().binder[0].goal, Some(500));
}

#[test]
fn words_are_counted_the_same_as_on_the_page() {
    // src/counting.test.ts reads the same list.
    let list = concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/counting.json");
    let list: Vec<(String, usize)> =
        serde_json::from_str(&fs::read_to_string(list).unwrap()).unwrap();
    let (p, _dir) = project();
    let id = p.manifest().binder[0].id;
    for (html, words) in list {
        p.write_document(id, &html).unwrap();
        assert_eq!(p.measure()[0].words, words, "{html}");
    }
}

#[test]
fn everything_is_measured_also_in_the_trash() {
    let (mut p, _dir) = project();
    let a = p.manifest().binder[0].id;
    let b = p.add_document("b", Place::Inside(a)).unwrap();
    let c = p.add_document("c", Place::End).unwrap();
    p.write_document(b, "<p>ein tvö</p>").unwrap();
    p.write_document(c, "<p>þrjú</p>").unwrap();
    p.trash(&[c]).unwrap();
    let all = p.measure();
    let words: Vec<_> = all.iter().map(|m| (m.id, m.words)).collect();
    assert_eq!(words, [(a, 0), (b, 2), (c, 1)]);
    assert!(all.iter().all(|m| m.touched.is_some()));

    // One that's gone counts as nothing, and doesn't stop the others.
    fs::remove_file(p.folder().join(format!("docs/{b}.html"))).unwrap();
    assert_eq!(p.measure()[1].words, 0);
    assert_eq!(p.measure()[2].words, 1);
}

#[test]
fn days_add_up_to_a_diary() {
    let (p, _dir) = project();
    let day = |d: &str| d.parse::<jiff::civil::Date>().unwrap();
    assert!(p.days().unwrap().is_empty());
    p.set_day(day("2026-12-25"), 418).unwrap();
    p.set_day(day("2026-12-24"), -60).unwrap();
    p.set_day(day("2026-12-25"), 500).unwrap();
    let days = p.days().unwrap();
    assert_eq!(
        days.into_iter().collect::<Vec<_>>(),
        [(day("2026-12-24"), -60), (day("2026-12-25"), 500)]
    );

    // A damaged diary is set aside, and today is written down all the same.
    let path = p.folder().join("days.json");
    fs::write(&path, "{ oops").unwrap();
    assert!(matches!(p.days(), Err(Error::Damaged { .. })));
    p.set_day(day("2026-12-26"), 1).unwrap();
    assert_eq!(p.days().unwrap().len(), 1);
    assert_eq!(fs::read_to_string(path.with_extension("damaged.json")).unwrap(), "{ oops");
}

#[test]
fn a_thought_waits_and_then_becomes_a_document() {
    let (mut p, _dir) = project();
    let a = p.manifest().binder[0].id;
    p.add_thought("  The goose comes back.\nAs a guest. ", None).unwrap();
    p.add_thought("A dog?", None).unwrap();
    p.add_thought("   ", None).unwrap();
    let texts = |p: &Project| -> Vec<String> {
        p.manifest().inbox.iter().map(|t| t.text.clone()).collect()
    };
    assert_eq!(texts(&p), ["A dog?", "The goose comes back.\nAs a guest."]);

    // Thrown away, and brought back to the same place.
    let goose = p.manifest().inbox[1].clone();
    p.drop_thought(goose.id).unwrap();
    assert!(matches!(p.drop_thought(goose.id), Err(Error::NoSuchThought)));
    p.add_thought(&goose.text, Some(goose.at)).unwrap();
    assert_eq!(texts(&p), ["A dog?", "The goose comes back.\nAs a guest."]);
    let id = p.manifest().inbox[1].id;
    p.edit_thought(id, "The goose is a guest.").unwrap();

    let new = p.plant_thought(id, Place::Inside(a)).unwrap();
    assert_eq!(texts(&p), ["A dog?"]);
    let node = &p.manifest().binder[0].children[0];
    assert_eq!((node.id, node.synopsis.as_str()), (new, "The goose is a guest."));
    assert_eq!(p.read_document(new).unwrap(), "");

    // Nowhere to go: it stays in the inbox.
    let dog = p.manifest().inbox[0].id;
    let nowhere = Place::Inside("7f2c1f0e-0000-4000-8000-000000000001".parse().unwrap());
    assert!(p.plant_thought(dog, nowhere).is_err());
    assert_eq!(texts(&p), ["A dog?"]);
    let folder = p.folder().to_owned();
    drop(p);
    let p = Project::open(&folder).unwrap();
    assert_eq!(texts(&p), ["A dog?"]);
    assert_eq!(p.manifest().binder.len(), 1); // and no empty "Recovered" either
}
