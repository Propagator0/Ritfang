// The interface's only way to reach your files. Each function here calls the
// Rust command of the same name in src-tauri/src/main.rs.

import { invoke } from "@tauri-apps/api/core";

export type Kind = "text" | "code" | "research" | "person" | "place" | "idea";
export type Color = "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink";
export type Status = "draft" | "first-draft" | "revised" | "done";

export interface Node {
  id: string;
  title: string;
  kind: Kind;
  synopsis?: string;
  /** The note stuck to it in the overview. */
  sticky?: string;
  color?: Color;
  /** What's inside gets a weaker version of the color. */
  color_inside?: boolean;
  status?: Status;
  /** How many words you want, counting everything inside it. */
  goal?: number;
  children?: Node[];
}

/** A stray thought in the inbox. */
export interface Thought {
  id: string;
  text: string;
  at: string;
}

export interface Manifest {
  id: string;
  title: string;
  sticky?: string;
  /** How many words the book should have, and how many you want to write a day. */
  goal?: number;
  day_goal?: number;
  /** What the colors stand for in this book. */
  color_names?: Partial<Record<Color, string>>;
  /** Newest first. */
  inbox?: Thought[];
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

/** A document's text, or why it couldn't be read. */
export interface Loaded {
  id: string;
  html: string | null;
  error: string | null;
}

export interface Found {
  id: string;
  title: string;
  in_title: boolean;
  /** How many times it's in the text itself. */
  count: number;
  snippet: null | {
    place: "text" | "synopsis" | "sticky" | "notes";
    before: string;
    hit: string;
    after: string;
  };
}

export interface Measure {
  id: string;
  words: number;
  touched: string | null;
}

export interface Snapshot {
  key: string;
  taken: string;
  label: string;
}

export interface Backups {
  folder: string;
  /** The folder you chose is missing, so this is the normal one for now. */
  stand_in: boolean;
  list: { file: string; taken: string; bytes: number }[];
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
export const getManifest = () => invoke<Manifest>("get_manifest");
export const renameProject = (title: string) => invoke<Manifest>("rename_project", { title });
export const moveDocuments = (ids: string[], place: Place) =>
  invoke<Manifest>("move_documents", { ids, place });
export const mergeDocuments = (ids: string[]) => invoke<Manifest>("merge_documents", { ids });
export const trashDocuments = (ids: string[]) => invoke<Manifest>("trash_documents", { ids });
export const putBack = (id: string) => invoke<Manifest>("put_back", { id });
export const deleteForever = (id: string) => invoke<Manifest>("delete_forever", { id });
export const emptyTrash = () => invoke<Manifest>("empty_trash");
export const readDocument = (id: string) => invoke<string>("read_document", { id });
export const readDocuments = (ids: string[]) => invoke<Loaded[]>("read_documents", { ids });
export const writeDocument = (id: string, html: string) =>
  invoke<void>("write_document", { id, html });
export const setSynopsis = (id: string, text: string) =>
  invoke<Manifest>("set_synopsis", { id, text });
/** null is the project itself. */
export const setSticky = (id: string | null, text: string) =>
  invoke<Manifest>("set_sticky", { id, text });
export const setKind = (ids: string[], kind: Kind) => invoke<Manifest>("set_kind", { ids, kind });
export const setStatus = (ids: string[], status: Status | null) =>
  invoke<Manifest>("set_status", { ids, status });
export const setColor = (ids: string[], color: Color | null, inside: boolean) =>
  invoke<Manifest>("set_color", { ids, color, inside });
export const setGoal = (ids: string[], goal: number | null) =>
  invoke<Manifest>("set_goal", { ids, goal });
export const setBigGoals = (book: number | null, day: number | null) =>
  invoke<Manifest>("set_big_goals", { book, day });
export const nameColor = (color: Color, name: string) =>
  invoke<Manifest>("name_color", { color, name });
export const measure = () => invoke<Measure[]>("measure");
/** Words written, by day: { "2026-12-25": 418 }. */
export const readDays = () => invoke<Record<string, number>>("read_days");
export const writeDay = (day: string, words: number) => invoke<void>("write_day", { day, words });

export const addThought = (text: string, at: string | null = null) =>
  invoke<Manifest>("add_thought", { text, at });
export const editThought = (id: string, text: string) =>
  invoke<Manifest>("edit_thought", { id, text });
export const dropThought = (id: string) => invoke<Manifest>("drop_thought", { id });
export const plantThought = (id: string, place: Place) =>
  invoke<[id: string, manifest: Manifest]>("plant_thought", { id, place });

export const readNotes = (id: string) => invoke<string>("read_notes", { id });
export const writeNotes = (id: string, text: string) => invoke<void>("write_notes", { id, text });
export const search = (query: string) => invoke<Found[]>("search", { query });

export const listSnapshots = (id: string) => invoke<Snapshot[]>("list_snapshots", { id });
export const takeSnapshot = (id: string, label: string) =>
  invoke<Snapshot>("take_snapshot", { id, label });
export const readSnapshot = (id: string, key: string) =>
  invoke<string>("read_snapshot", { id, key });
export const restoreSnapshot = (id: string, key: string) =>
  invoke<string>("restore_snapshot", { id, key });
export const deleteSnapshot = (id: string, key: string) =>
  invoke<void>("delete_snapshot", { id, key });

export const backUp = () => invoke<Backups>("back_up");
export const setBackupFolder = (folder: string) =>
  invoke<Backups>("set_backup_folder", { folder });
export const showBackupFolder = () => invoke<void>("show_backup_folder");
export const showProjectFolder = () => invoke<void>("show_project_folder");
export const restoreBackup = (file: string, parent: string) =>
  invoke<string>("restore_backup", { file, parent });

/** What you copied last, with and without its formatting. */
export interface Copied {
  text: string | null;
  html: string | null;
}
export const readClipboard = () => invoke<Copied>("read_clipboard");
