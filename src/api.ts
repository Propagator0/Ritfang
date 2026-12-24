// The interface's only way to reach your files. Each function here calls the
// Rust command of the same name in src-tauri/src/main.rs.

import { invoke } from "@tauri-apps/api/core";

export interface Node {
  id: string;
  title: string;
  kind: "text" | "research";
  children?: Node[];
}

export interface Manifest {
  id: string;
  title: string;
  binder: Node[];
  trash?: { node: Node }[];
}

/** Where something should go, relative to a neighbor. "end" is the end of the binder. */
export type Place = "end" | { before: string } | { after: string } | { inside: string };

export interface Project {
  folder: string;
  manifest: Manifest;
}

export interface Recent {
  title: string;
  folder: string;
}

export const defaultLocation = () => invoke<string>("default_location");
export const recentProjects = () => invoke<Recent[]>("recent_projects");
export const createProject = (parent: string, title: string) =>
  invoke<Project>("create_project", { parent, title });
export const openProject = (folder: string) => invoke<Project>("open_project", { folder });
export const closeProject = () => invoke<void>("close_project");
export const addDocument = (title: string, place: Place) =>
  invoke<[id: string, manifest: Manifest]>("add_document", { title, place });
export const renameDocument = (id: string, title: string) =>
  invoke<Manifest>("rename_document", { id, title });
export const moveDocument = (id: string, place: Place) =>
  invoke<Manifest>("move_document", { id, place });
export const trashDocument = (id: string) => invoke<Manifest>("trash_document", { id });
export const putBack = (id: string) => invoke<Manifest>("put_back", { id });
export const deleteForever = (id: string) => invoke<Manifest>("delete_forever", { id });
export const emptyTrash = () => invoke<Manifest>("empty_trash");
export const readDocument = (id: string) => invoke<string>("read_document", { id });
export const writeDocument = (id: string, html: string) =>
  invoke<void>("write_document", { id, html });
