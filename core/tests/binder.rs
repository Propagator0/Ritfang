//! Moving things around in the binder, and the trash.
//!
//! Each test draws the binder as text: `a(b c(d)) e | x` means a holds b and c,
//! c holds d, e stands alone, and x is in the trash.

use ritfang_core::{Error, Node, NodeId, Place, Project};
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
        self.project.move_node(self.ids[name], place)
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
    desk.project.trash(b).unwrap();
    desk.looks_like("a(c(d)) e | b");
    assert_eq!(desk.project.read_document(b).unwrap(), "<p>b</p>");
    desk.project.put_back(b).unwrap();
    desk.looks_like("a(b c(d)) e");

    // Its old home is in the trash too: it goes to the end.
    desk.project.trash(d).unwrap();
    desk.project.trash(a).unwrap();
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
    desk.project.trash(b).unwrap();
    desk.project.trash(c).unwrap();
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
    desk.project.trash(desk.id("c")).unwrap();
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
    p.trash(top).unwrap(); // the trash wraps it in one more layer
    let folder = p.folder().to_owned();
    drop(p);
    let mut p = Project::open(&folder).unwrap();
    p.put_back(top).unwrap();
    drop(p);
    assert!(Project::open(&folder).is_ok());
}
