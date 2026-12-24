//! The window. Each `#[tauri::command]` below is a question the interface can
//! ask (see src/api.ts for the other end). The real work happens in core/.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod recent;

use recent::Recent;
use ritfang_core::{Manifest, NodeId, Project};
use serde::Serialize;
use std::{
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
fn add_document(open: State<Open>, title: &str) -> Answer<(NodeId, Manifest)> {
    open.with(|p| Ok((p.add_document(title)?, p.manifest().clone())))
}

#[tauri::command(async)]
fn rename_document(open: State<Open>, id: NodeId, title: &str) -> Answer<Manifest> {
    open.with(|p| {
        p.rename(id, title)?;
        Ok(p.manifest().clone())
    })
}

#[tauri::command(async)]
fn read_document(open: State<Open>, id: NodeId) -> Answer<String> {
    open.with(|p| p.read_document(id))
}

#[tauri::command(async)]
fn write_document(open: State<Open>, id: NodeId, html: &str) -> Answer<()> {
    open.with(|p| p.write_document(id, html))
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
            read_document,
            write_document,
        ])
        .run(tauri::generate_context!())
        .expect("Ritfang could not open its window");
}
