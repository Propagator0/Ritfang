//! The window. Each `#[tauri::command]` below is a question the interface can
//! ask (see src/api.ts for the other end). The real work happens in core/.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod clipboard;
mod recent;
mod settings;

use jiff::{Timestamp, civil::Date};
use recent::Recent;
use ritfang_core::{
    Backup, Color, Found, Kind, Manifest, Measure, NodeId, Place, Project, Snapshot, Status,
};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};
use tauri::{AppHandle, Manager, State};

/// The one open project, or None on the welcome screen. The Mutex makes sure
/// only one command touches it at a time.
#[derive(Default)]
struct Open(Mutex<Option<Project>>);

impl Open {
    fn get(&self) -> MutexGuard<'_, Option<Project>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn with<T>(&self, work: impl FnOnce(&mut Project) -> ritfang_core::Result<T>) -> Answer<T> {
        let mut open = self.get();
        let project = open.as_mut().ok_or("No project is open.")?;
        work(project).map_err(|e| e.to_string())
    }

    fn change(
        &self,
        work: impl FnOnce(&mut Project) -> ritfang_core::Result<()>,
    ) -> Answer<Manifest> {
        self.with(|p| {
            work(p)?;
            Ok(p.manifest().clone())
        })
    }
}

/// Ok, or a sentence to show the writer.
type Answer<T> = Result<T, String>;

#[derive(Serialize)]
struct ProjectView {
    folder: PathBuf,
    manifest: Manifest,
}

impl ProjectView {
    fn of(project: &Project) -> Self {
        ProjectView { folder: project.folder().to_owned(), manifest: project.manifest().clone() }
    }
}

// `(async)` runs a command away from the window's own thread, so a slow disk
// can never freeze your typing.

#[tauri::command(async)]
fn default_location(app: AppHandle) -> Answer<PathBuf> {
    let path = app.path();
    let home = path.document_dir().or_else(|_| path.home_dir()).map_err(|e| e.to_string())?;
    Ok(home.join("Ritfang"))
}

#[tauri::command(async)]
fn recent_projects(app: AppHandle) -> Vec<Recent> {
    recent::list(&app)
}

#[tauri::command(async)]
fn create_project(
    app: AppHandle,
    open: State<Open>,
    parent: &Path,
    title: &str,
) -> Answer<ProjectView> {
    let project = Project::create(parent, title).map_err(|e| e.to_string())?;
    Ok(settle_in(&app, &open, project))
}

#[tauri::command(async)]
fn open_project(app: AppHandle, open: State<Open>, folder: &Path) -> Answer<ProjectView> {
    // The welcome screen is showing, so nothing should be open. If something is
    // (the page was reloaded, say), let go of it, or we'd be locked out by ourselves.
    *open.get() = None;
    let project = Project::open(folder).map_err(|e| e.to_string())?;
    Ok(settle_in(&app, &open, project))
}

fn settle_in(app: &AppHandle, open: &Open, project: Project) -> ProjectView {
    recent::remember(app, &project);
    let view = ProjectView::of(&project);
    *open.get() = Some(project);
    view
}

#[tauri::command(async)]
fn close_project(open: State<Open>) {
    *open.get() = None;
}

#[tauri::command(async)]
fn add_document(open: State<Open>, title: &str, place: Place) -> Answer<(NodeId, Manifest)> {
    open.with(|p| Ok((p.add_document(title, place)?, p.manifest().clone())))
}

// The rest of the binder's commands all change something and answer with the
// binder as it is now.

#[tauri::command(async)]
fn rename_document(open: State<Open>, id: NodeId, title: &str) -> Answer<Manifest> {
    open.change(|p| p.rename(id, title))
}

#[tauri::command(async)]
fn get_manifest(open: State<Open>) -> Answer<Manifest> {
    open.with(|p| Ok(p.manifest().clone()))
}

#[tauri::command(async)]
fn rename_project(app: AppHandle, open: State<Open>, title: &str) -> Answer<Manifest> {
    open.change(|p| {
        p.rename_project(title)?;
        recent::remember(&app, p);
        Ok(())
    })
}

#[tauri::command(async)]
fn move_documents(open: State<Open>, ids: Vec<NodeId>, place: Place) -> Answer<Manifest> {
    open.change(|p| p.move_nodes(&ids, place))
}

#[tauri::command(async)]
fn merge_documents(open: State<Open>, ids: Vec<NodeId>) -> Answer<Manifest> {
    open.change(|p| p.merge(&ids).map(drop))
}

#[tauri::command(async)]
fn trash_documents(open: State<Open>, ids: Vec<NodeId>) -> Answer<Manifest> {
    open.change(|p| p.trash(&ids))
}

#[tauri::command(async)]
fn put_back(open: State<Open>, id: NodeId) -> Answer<Manifest> {
    open.change(|p| p.put_back(id))
}

#[tauri::command(async)]
fn delete_forever(open: State<Open>, id: NodeId) -> Answer<Manifest> {
    open.change(|p| p.delete_forever(id))
}

#[tauri::command(async)]
fn empty_trash(open: State<Open>) -> Answer<Manifest> {
    open.change(|p| p.empty_trash())
}

#[tauri::command(async)]
fn read_document(open: State<Open>, id: NodeId) -> Answer<String> {
    open.with(|p| p.read_document(id))
}

/// The text of many documents in one go, or for each what went wrong. One missing
/// file must not keep you from the rest of the book.
#[derive(Serialize)]
struct Loaded {
    id: NodeId,
    html: Option<String>,
    error: Option<String>,
}

#[tauri::command(async)]
fn read_documents(open: State<Open>, ids: Vec<NodeId>) -> Answer<Vec<Loaded>> {
    let load = |p: &Project, id| match p.read_document(id) {
        Ok(html) => Loaded { id, html: Some(html), error: None },
        Err(e) => Loaded { id, html: None, error: Some(e.to_string()) },
    };
    open.with(|p| Ok(ids.into_iter().map(|id| load(p, id)).collect()))
}

#[tauri::command(async)]
fn write_document(open: State<Open>, id: NodeId, html: &str) -> Answer<()> {
    open.with(|p| p.write_document(id, html))
}

#[tauri::command(async)]
fn set_synopsis(open: State<Open>, id: NodeId, text: &str) -> Answer<Manifest> {
    open.change(|p| p.set_synopsis(id, text))
}

/// `id` is null for the note on the project itself.
#[tauri::command(async)]
fn set_sticky(open: State<Open>, id: Option<NodeId>, text: &str) -> Answer<Manifest> {
    open.change(|p| p.set_sticky(id, text))
}

#[tauri::command(async)]
fn set_kind(open: State<Open>, ids: Vec<NodeId>, kind: Kind) -> Answer<Manifest> {
    open.change(|p| p.set_kind(&ids, kind))
}

#[tauri::command(async)]
fn set_status(open: State<Open>, ids: Vec<NodeId>, status: Option<Status>) -> Answer<Manifest> {
    open.change(|p| p.set_status(&ids, status))
}

#[tauri::command(async)]
fn set_color(
    open: State<Open>,
    ids: Vec<NodeId>,
    color: Option<Color>,
    inside: bool,
) -> Answer<Manifest> {
    open.change(|p| p.set_color(&ids, color, inside))
}

#[tauri::command(async)]
fn set_goal(open: State<Open>, ids: Vec<NodeId>, goal: Option<u32>) -> Answer<Manifest> {
    open.change(|p| p.set_goal(&ids, goal))
}

#[tauri::command(async)]
fn set_big_goals(open: State<Open>, book: Option<u32>, day: Option<u32>) -> Answer<Manifest> {
    open.change(|p| p.set_big_goals(book, day))
}

#[tauri::command(async)]
fn name_color(open: State<Open>, color: Color, name: &str) -> Answer<Manifest> {
    open.change(|p| p.name_color(color, name))
}

/// How many words are in each document, and when it was last touched.
#[tauri::command(async)]
fn measure(open: State<Open>) -> Answer<Vec<Measure>> {
    open.with(|p| Ok(p.measure()))
}

#[tauri::command(async)]
fn read_days(open: State<Open>) -> Answer<BTreeMap<Date, i64>> {
    open.with(|p| p.days())
}

#[tauri::command(async)]
fn write_day(open: State<Open>, day: Date, words: i64) -> Answer<()> {
    open.with(|p| p.set_day(day, words))
}

// The inbox. A thought isn't a document, so it has no place in the binder until you
// give it one.

#[tauri::command(async)]
fn add_thought(open: State<Open>, text: &str, at: Option<Timestamp>) -> Answer<Manifest> {
    open.change(|p| p.add_thought(text, at))
}

#[tauri::command(async)]
fn edit_thought(open: State<Open>, id: NodeId, text: &str) -> Answer<Manifest> {
    open.change(|p| p.edit_thought(id, text))
}

#[tauri::command(async)]
fn drop_thought(open: State<Open>, id: NodeId) -> Answer<Manifest> {
    open.change(|p| p.drop_thought(id))
}

#[tauri::command(async)]
fn plant_thought(open: State<Open>, id: NodeId, place: Place) -> Answer<(NodeId, Manifest)> {
    open.with(|p| Ok((p.plant_thought(id, place)?, p.manifest().clone())))
}

#[tauri::command(async)]
fn read_notes(open: State<Open>, id: NodeId) -> Answer<String> {
    open.with(|p| p.read_notes(id))
}

#[tauri::command(async)]
fn write_notes(open: State<Open>, id: NodeId, text: &str) -> Answer<()> {
    open.with(|p| p.write_notes(id, text))
}

#[tauri::command(async)]
fn search(open: State<Open>, query: &str) -> Answer<Vec<Found>> {
    open.with(|p| Ok(p.search(query)))
}

// Snapshots: older versions of one document.

#[tauri::command(async)]
fn list_snapshots(open: State<Open>, id: NodeId) -> Answer<Vec<Snapshot>> {
    open.with(|p| p.snapshots(id))
}

#[tauri::command(async)]
fn take_snapshot(open: State<Open>, id: NodeId, label: &str) -> Answer<Snapshot> {
    open.with(|p| p.take_snapshot(id, label))
}

#[tauri::command(async)]
fn read_snapshot(open: State<Open>, id: NodeId, key: &str) -> Answer<String> {
    open.with(|p| p.read_snapshot(id, key))
}

#[tauri::command(async)]
fn restore_snapshot(open: State<Open>, id: NodeId, key: &str) -> Answer<String> {
    open.with(|p| p.restore_snapshot(id, key))
}

#[tauri::command(async)]
fn delete_snapshot(open: State<Open>, id: NodeId, key: &str) -> Answer<()> {
    open.with(|p| p.delete_snapshot(id, key))
}

// Backups: the whole project in a zip, somewhere else.

#[derive(Serialize)]
struct Backups {
    folder: PathBuf,
    /// The folder you chose is missing, so `folder` is the normal one for now.
    stand_in: bool,
    list: Vec<Backup>,
}

fn backups_of(app: &AppHandle, open: &Open) -> Answer<Backups> {
    let (root, stand_in) = settings::backup_root(app)?;
    open.with(|p| Ok(Backups { folder: p.backup_folder(&root), stand_in, list: p.backups(&root) }))
}

/// Make a backup if anything changed, and say how things stand.
#[tauri::command(async)]
fn back_up(app: AppHandle, open: State<Open>) -> Answer<Backups> {
    let (root, _) = settings::backup_root(&app)?;
    open.with(|p| p.back_up(&root))?;
    backups_of(&app, &open)
}

/// Keep backups in another folder from now on, starting with one right away.
#[tauri::command(async)]
fn set_backup_folder(app: AppHandle, open: State<Open>, folder: PathBuf) -> Answer<Backups> {
    // Try it before remembering it, so a bad folder is never your setting.
    open.with(|p| p.back_up(&folder))?;
    let mut settings = settings::load(&app);
    settings.backup_folder = Some(folder);
    settings::save(&app, &settings)?;
    backups_of(&app, &open)
}

/// Show the backups in Dolphin, or whatever your file manager is.
#[tauri::command(async)]
fn show_backup_folder(app: AppHandle, open: State<Open>) -> Answer<()> {
    show(&backups_of(&app, &open)?.folder)
}

/// Show the project itself: the plain files that are your writing.
#[tauri::command(async)]
fn show_project_folder(open: State<Open>) -> Answer<()> {
    let folder = open.with(|p| Ok(p.folder().to_owned()))?;
    show(&folder)
}

fn show(folder: &Path) -> Answer<()> {
    std::process::Command::new("xdg-open")
        .arg(folder)
        .status()
        .map(drop)
        .map_err(|e| format!("The file manager could not be opened: {e}"))
}

/// Unpack a backup as a separate project and return its folder.
#[tauri::command(async)]
fn restore_backup(file: &Path, parent: &Path) -> Answer<PathBuf> {
    ritfang_core::restore_backup(file, parent).map_err(|e| e.to_string())
}

/// What you copied last, for the paste options.
#[tauri::command(async)]
fn read_clipboard(app: AppHandle) -> Answer<clipboard::Copied> {
    clipboard::read(&app)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Open::default())
        .invoke_handler(tauri::generate_handler![
            default_location,
            recent_projects,
            create_project,
            open_project,
            close_project,
            add_document,
            rename_document,
            get_manifest,
            rename_project,
            move_documents,
            merge_documents,
            trash_documents,
            put_back,
            delete_forever,
            empty_trash,
            read_document,
            read_documents,
            write_document,
            set_synopsis,
            set_sticky,
            set_kind,
            set_status,
            set_color,
            set_goal,
            set_big_goals,
            name_color,
            measure,
            read_days,
            write_day,
            add_thought,
            edit_thought,
            drop_thought,
            plant_thought,
            read_notes,
            write_notes,
            search,
            list_snapshots,
            take_snapshot,
            read_snapshot,
            restore_snapshot,
            delete_snapshot,
            back_up,
            set_backup_folder,
            show_backup_folder,
            show_project_folder,
            restore_backup,
            read_clipboard,
        ])
        .run(tauri::generate_context!())
        .expect("Ritfang could not open its window");
}
