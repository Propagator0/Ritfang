//! Moving things around in the binder, and the trash.
//!
//! Each test draws the binder as text: `a(b c(d)) e | x` means a holds b and c,
//! c holds d, e stands alone, and x is in the trash.

use ritfang_core::{Color, Error, Kind, Node, NodeId, Place, Project, Status};
use std::collections::HashMap;

struct Desk {
    project: Project,
    ids: HashMap<&'static str, NodeId>,
    _dir: tempfile::TempDir,
}

impl Desk {
    /// Makes `a(b c(d)) e`.
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let mut project = Project::create(dir.path(), "Tina").unwrap();
        let a = project.manifest().binder[0].id;
        project.rename(a, "a").unwrap();
        let e = project.add_document("e", Place::After(a)).unwrap();
        let c = project.add_document("c", Place::Inside(a)).unwrap();
        let b = project.add_document("b", Place::Before(c)).unwrap();
        let d = project.add_document("d", Place::Inside(c)).unwrap();
        let ids = HashMap::from([("a", a), ("b", b), ("c", c), ("d", d), ("e", e)]);
        for (name, id) in &ids {
            project.write_document(*id, &format!("<p>{name}</p>")).unwrap();
        }
        let desk = Desk { project, ids, _dir: dir };
        desk.looks_like("a(b c(d)) e");
        desk
    }

    fn id(&self, name: &str) -> NodeId {
        self.ids[name]
    }

    #[track_caller]
    fn looks_like(&self, wanted: &str) {
        fn draw(nodes: &[Node]) -> String {
            let each = nodes.iter().map(|n| match n.children.is_empty() {
                true => n.title.clone(),
                false => format!("{}({})", n.title, draw(&n.children)),
            });
            each.collect::<Vec<_>>().join(" ")
        }
        let m = self.project.manifest();
        let trash: Vec<Node> = m.trash.iter().map(|t| t.node.clone()).collect();
        let bar = if trash.is_empty() { "" } else { " | " };
        assert_eq!(format!("{}{bar}{}", draw(&m.binder), draw(&trash)), wanted);
        // What's on the disk must say the same.
        let json = std::fs::read(self.project.folder().join("project.json")).unwrap();
        assert_eq!(&serde_json::from_slice::<ritfang_core::Manifest>(&json).unwrap(), m);
    }

    fn mv(&mut self, name: &str, place: Place) -> ritfang_core::Result<()> {
        self.project.move_nodes(&[self.ids[name]], place)
    }
}

#[test]
fn moves_carry_children_along() {
    let mut desk = Desk::new();
    let (a, b, d, e) = (desk.id("a"), desk.id("b"), desk.id("d"), desk.id("e"));
    desk.mv("c", Place::Before(b)).unwrap();
    desk.looks_like("a(c(d) b) e");
    desk.mv("c", Place::After(a)).unwrap();
    desk.looks_like("a(b) c(d) e");
    desk.mv("a", Place::Inside(d)).unwrap();
    desk.looks_like("c(d(a(b))) e");
    desk.mv("c", Place::After(e)).unwrap();
    desk.looks_like("e c(d(a(b)))");
    desk.mv("b", Place::End).unwrap();
    desk.looks_like("e c(d(a)) b");
}

#[test]
fn nothing_can_go_inside_itself() {
    let mut desk = Desk::new();
    let (a, d) = (desk.id("a"), desk.id("d"));
    for place in [Place::Inside(d), Place::Before(d), Place::After(d)] {
        assert!(matches!(desk.mv("a", place), Err(Error::InsideItself)));
    }
    desk.mv("a", Place::Inside(a)).unwrap(); // dropped on itself: nothing happens
    desk.looks_like("a(b c(d)) e");
}

#[test]
fn trash_remembers_where_things_were() {
    let mut desk = Desk::new();
    let (a, b, c, d) = (desk.id("a"), desk.id("b"), desk.id("c"), desk.id("d"));
    desk.project.trash(&[b]).unwrap();
    desk.looks_like("a(c(d)) e | b");
    assert_eq!(desk.project.read_document(b).unwrap(), "<p>b</p>");
    desk.project.put_back(b).unwrap();
    desk.looks_like("a(b c(d)) e");

    // Its old home is in the trash too: it goes to the end.
    desk.project.trash(&[d]).unwrap();
    desk.project.trash(&[a]).unwrap();
    desk.looks_like("e | a(b c) d");
    desk.project.put_back(d).unwrap();
    desk.looks_like("e d | a(b c)");
    // One thing from inside something trashed.
    desk.project.put_back(c).unwrap();
    desk.looks_like("e d c | a(b)");
    // Or dragged out to an exact spot.
    desk.mv("b", Place::Inside(c)).unwrap();
    desk.looks_like("e d c(b) | a");
    // The trash is not a place you can drop things next to.
    assert!(matches!(desk.mv("e", Place::Inside(a)), Err(Error::NoSuchDocument)));
    desk.looks_like("e d c(b) | a");
}

#[test]
fn only_the_trash_can_be_deleted() {
    let mut desk = Desk::new();
    let (b, c, d) = (desk.id("b"), desk.id("c"), desk.id("d"));
    assert!(desk.project.delete_forever(b).is_err());
    desk.looks_like("a(b c(d)) e");

    let files =
        |desk: &Desk| std::fs::read_dir(desk.project.folder().join("docs")).unwrap().count();
    assert_eq!(files(&desk), 5);
    desk.project.trash(&[b]).unwrap();
    desk.project.trash(&[c]).unwrap();
    desk.project.delete_forever(c).unwrap();
    desk.looks_like("a e | b");
    assert_eq!(files(&desk), 3);
    assert!(desk.project.read_document(d).is_err());
    desk.project.empty_trash().unwrap();
    desk.looks_like("a e");
    assert_eq!(files(&desk), 2);
}

#[test]
fn trash_stays_trash_after_reopening() {
    let mut desk = Desk::new();
    desk.project.trash(&[desk.id("c")]).unwrap();
    let folder = desk.project.folder().to_owned();
    let Desk { project, ids, _dir } = desk;
    drop(project);
    let desk = Desk { project: Project::open(&folder).unwrap(), ids, _dir };
    desk.looks_like("a(b) e | c(d)");
}

#[test]
fn the_deepest_allowed_binder_can_be_opened_again() {
    let dir = tempfile::tempdir().unwrap();
    let mut p = Project::create(dir.path(), "Deep").unwrap();
    let mut last = p.manifest().binder[0].id;
    for level in 2..=50 {
        last = p.add_document(&level.to_string(), Place::Inside(last)).unwrap();
    }
    assert!(matches!(p.add_document("51", Place::Inside(last)), Err(Error::TooDeep)));
    let top = p.manifest().binder[0].id;
    p.trash(&[top]).unwrap(); // the trash wraps it in one more layer
    let folder = p.folder().to_owned();
    drop(p);
    let mut p = Project::open(&folder).unwrap();
    p.put_back(top).unwrap();
    drop(p);
    assert!(Project::open(&folder).is_ok());
}

#[test]
fn several_move_together_in_the_order_given() {
    let mut desk = Desk::new();
    let (a, b, d, e) = (desk.id("a"), desk.id("b"), desk.id("d"), desk.id("e"));
    desk.project.move_nodes(&[b, e], Place::Inside(d)).unwrap();
    desk.looks_like("a(c(d(b e)))");
    desk.project.move_nodes(&[b, e], Place::After(a)).unwrap();
    desk.looks_like("a(c(d)) b e");

    // The neighbor may be one of those moving.
    desk.project.move_nodes(&[a, e], Place::After(e)).unwrap();
    desk.looks_like("b a(c(d)) e");
    desk.project.move_nodes(&[a, e], Place::Before(a)).unwrap();
    desk.looks_like("b a(c(d)) e");
    desk.project.move_nodes(&[b, e], Place::Before(e)).unwrap();
    desk.looks_like("a(c(d)) b e");
    desk.project.move_nodes(&[a, b], Place::End).unwrap();
    desk.looks_like("e a(c(d)) b");

    // What's inside another on the list just comes along.
    desk.project.move_nodes(&[a, d, b], Place::Before(e)).unwrap();
    desk.looks_like("a(c(d)) b e");

    // All or nothing.
    let nobody = uuid();
    assert!(desk.project.move_nodes(&[b, nobody], Place::End).is_err());
    assert!(matches!(desk.project.move_nodes(&[e, a], Place::Inside(d)), Err(Error::InsideItself)));
    desk.looks_like("a(c(d)) b e");
}

#[test]
fn several_go_to_the_trash_and_back() {
    let mut desk = Desk::new();
    let (b, c, d, e) = (desk.id("b"), desk.id("c"), desk.id("d"), desk.id("e"));
    desk.project.trash(&[b, c, d, e]).unwrap();
    desk.looks_like("a | b c(d) e");
    for id in [b, c, e] {
        desk.project.put_back(id).unwrap();
    }
    desk.looks_like("a(b c(d)) e");
    // Out of the trash and out of the binder at once.
    desk.project.trash(&[b]).unwrap();
    desk.project.move_nodes(&[b, e], Place::Before(c)).unwrap();
    desk.looks_like("a(b e c(d))");
}

#[test]
fn merging_loses_nothing() {
    let mut desk = Desk::new();
    let (b, c, d, e) = (desk.id("b"), desk.id("c"), desk.id("d"), desk.id("e"));
    let p = &mut desk.project;
    p.write_notes(c, "muna c\n").unwrap();
    p.write_notes(e, "muna e").unwrap();
    p.set_synopsis(b, "um b").unwrap();
    p.set_synopsis(e, "um e").unwrap();
    p.write_document(d, "<p></p>\n").unwrap();

    assert_eq!(p.merge(&[b, c, d, e]).unwrap(), b);
    assert_eq!(p.read_document(b).unwrap(), "<p>b</p>\n<p>c</p>\n<p>e</p>\n");
    assert_eq!(p.read_notes(b).unwrap(), "muna c\n\nmuna e");
    assert_eq!(p.manifest().binder[0].children[0].synopsis, "um b\num e");
    // The others are whole, in the trash.
    assert_eq!(p.read_document(e).unwrap(), "<p>e</p>");
    assert_eq!(p.read_notes(c).unwrap(), "muna c\n");
    let snapshot = &p.snapshots(b).unwrap()[0];
    assert_eq!(snapshot.label, "Before merging");
    assert_eq!(p.read_snapshot(b, &snapshot.key).unwrap(), "<p>b</p>");
    desk.looks_like("a(b) | c d e");

    // Into the thing it's inside of, keeping what was inside it in place.
    let mut desk = Desk::new();
    let ids = [desk.id("a"), desk.id("c")];
    desk.project.merge(&ids).unwrap();
    desk.looks_like("a(b d) e | c");
}

#[test]
fn a_merge_that_cannot_happen_changes_nothing() {
    let mut desk = Desk::new();
    let (a, b, e) = (desk.id("a"), desk.id("b"), desk.id("e"));
    assert!(desk.project.merge(&[a]).is_err());
    assert!(desk.project.merge(&[a, uuid()]).is_err());
    std::fs::remove_file(desk.project.folder().join(format!("docs/{e}.html"))).unwrap();
    assert!(desk.project.merge(&[a, b, e]).is_err());
    desk.looks_like("a(b c(d)) e");
    assert_eq!(desk.project.read_document(a).unwrap(), "<p>a</p>");
    assert!(desk.project.snapshots(a).unwrap().is_empty());
}

#[test]
fn the_project_can_be_renamed_and_its_folder_stays() {
    let mut desk = Desk::new();
    let folder = desk.project.folder().to_owned();
    desk.project.rename_project("  Dósin ").unwrap();
    assert!(desk.project.rename_project(" ").is_err());
    assert_eq!(desk.project.manifest().title, "Dósin");
    assert_eq!(desk.project.folder(), folder);
}

/// An id that belongs to nothing.
fn uuid() -> NodeId {
    "00000000-0000-4000-8000-000000000000".parse().unwrap()
}

#[test]
fn color_everything_inside_and_take_it_off_again() {
    let mut desk = Desk::new();
    let [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map(|n| desk.id(n));
    let look = |desk: &Desk, id| {
        fn find(nodes: &[Node], id: NodeId) -> Option<&Node> {
            nodes.iter().find_map(|n| if n.id == id { Some(n) } else { find(&n.children, id) })
        }
        let n = find(&desk.project.manifest().binder, id).unwrap();
        (n.color, n.color_inside)
    };
    desk.project.set_color(&[b, d, e], Some(Color::Green), false).unwrap();
    desk.project.set_color(&[a], Some(Color::Blue), true).unwrap();
    assert_eq!(look(&desk, a), (Some(Color::Blue), true));
    // One color was asked for, so the ones inside gave up their own.
    assert_eq!([b, c, d].map(|id| look(&desk, id)), [(None, false); 3]);
    assert_eq!(look(&desk, e), (Some(Color::Green), false));

    // One of them may still stand out afterwards.
    desk.project.set_color(&[c], Some(Color::Pink), false).unwrap();
    assert_eq!(look(&desk, c), (Some(Color::Pink), false));
    desk.project.set_color(&[a], None, false).unwrap();
    assert_eq!(look(&desk, a), (None, false));
    assert_eq!(look(&desk, c), (Some(Color::Pink), false));
}

#[test]
fn status_kind_and_sticky_notes_survive_reopening() {
    let mut desk = Desk::new();
    let [a, d] = ["a", "d"].map(|n| desk.id(n));
    desk.project.set_status(&[a, d], Some(Status::FirstDraft)).unwrap();
    desk.project.set_kind(&[d], Kind::Code).unwrap();
    desk.project.set_sticky(Some(d), "Hattur?").unwrap();
    desk.project.set_sticky(None, "Öll bókin").unwrap();
    // One unknown among them, and none of them change.
    let stranger = NodeId::from_u128(7);
    assert!(desk.project.set_status(&[a, stranger], None).is_err());

    let before = desk.project.manifest().clone();
    let folder = desk.project.folder().to_owned();
    let Desk { project, _dir, .. } = desk;
    drop(project);
    let again = Project::open(&folder).unwrap();
    assert_eq!(again.manifest(), &before);
    assert_eq!(again.manifest().binder[0].status, Some(Status::FirstDraft));
    let json = std::fs::read_to_string(folder.join("project.json")).unwrap();
    assert!(json.contains("\"first-draft\"") && json.contains("Öll bókin"));
}
