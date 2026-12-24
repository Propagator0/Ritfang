import type { Editor as TipTap } from "@tiptap/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "./api";
import { Autosaver, type SaveState } from "./autosave";
import { Binder, type BinderActions } from "./Binder";
import { Dialog } from "./Dialog";
import { Editor } from "./Editor";
import { Icon } from "./Icon";
import { Splitter } from "./Splitter";
import {
  binderRows,
  findNode,
  idsIn,
  isTrashed,
  neighbor,
  pathTo,
  placeOf,
  TRASH,
  trashedNodes,
} from "./tree";

interface OpenDocument {
  id: string;
  html: string;
  /** Where the cursor goes when it opens. "stay" leaves it in the binder. */
  cursor: "text" | "title" | "stay";
}

interface Question {
  title: string;
  text: string[];
  stay: string;
  go: string;
  onGo: () => void;
}

export function Workspace({ project, onClose }: { project: api.Project; onClose: () => void }) {
  const projectId = project.manifest.id;
  const [manifest, setManifest] = useState(project.manifest);
  const [current, setCurrent] = useState<OpenDocument | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [words, setWords] = useState(0);
  const [error, setError] = useState("");
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpenSet] = useState(() => loadOpen(projectId));

  const [saver] = useState(() => new Autosaver(api.writeDocument, setSaveState));
  const editor = useRef<TipTap | null>(null);

  // Values that are always the newest, for work that finishes later.
  const newest = useRef({ manifest, current, open });
  newest.current.current = current;
  newest.current.open = open;

  const setOpen = useCallback(
    (ids: string | string[], isOpen: boolean) => {
      setOpenSet((before) => {
        const next = new Set(before);
        for (const id of [ids].flat()) isOpen ? next.add(id) : next.delete(id);
        localStorage.setItem(`open:${projectId}`, JSON.stringify([...next]));
        return next;
      });
    },
    [projectId],
  );

  // Changes to the binder happen one at a time, in order. `work` gets the newest
  // binder, so ten quick key presses each build on the one before.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const change = useCallback((work: (m: api.Manifest) => Promise<api.Manifest> | null) => {
    const done = queue.current.then(async () => {
      try {
        const next = await work(newest.current.manifest);
        if (!next) return false;
        newest.current.manifest = next;
        setManifest(next);
        setError("");
        return true;
      } catch (e) {
        setError(String(e));
        return false;
      }
    });
    queue.current = done;
    return done;
  }, []);

  /** Put everything on disk. False means something couldn't be saved. */
  const settle = useCallback(async () => {
    // Leaving a title box is what saves a new title.
    const box = document.activeElement;
    if (box instanceof HTMLInputElement) box.blur();
    await queue.current;
    return saver.flush();
  }, [saver]);

  const asked = useRef(0);
  const show = useCallback(
    async (id: string, cursor: OpenDocument["cursor"]) => {
      const ticket = ++asked.current;
      try {
        // Load the new one before letting go of the old one, so a failure
        // leaves you where you were.
        const html = await api.readDocument(id);
        if (!(await settle())) return;
        // Holding down an arrow key asks for many documents. Only the last counts.
        if (ticket !== asked.current) return;
        const { manifest } = newest.current;
        const above = pathTo(manifest.binder, id).slice(0, -1);
        const aboveInTrash = pathTo(trashedNodes(manifest), id).slice(0, -1);
        if (above.length) setOpen(above.map((n) => n.id), true);
        if (isTrashed(manifest, id)) setOpen([TRASH, ...aboveInTrash.map((n) => n.id)], true);
        setCurrent({ id, html, cursor });
        setError("");
        localStorage.setItem(`last:${projectId}`, id);
      } catch (e) {
        setError(String(e));
      }
    },
    [projectId, setOpen, settle],
  );

  /** Do something that takes `gone` out of sight, and show a neighbor instead. */
  const remove = useCallback(
    async (gone: string[], work: () => Promise<api.Manifest>) => {
      if (!(await settle())) return false;
      const { manifest, current, open } = newest.current;
      const next = neighbor(binderRows(manifest, open), gone[0]!);
      if (!(await change(work))) return false;
      if (current && gone.includes(current.id)) {
        const other = next ?? newest.current.manifest.binder[0]?.id;
        if (other) await show(other, "stay");
        else setCurrent(null);
      }
      return true;
    },
    [change, settle, show],
  );

  // The way back from moves and trips to the trash: which thing, and where it was.
  const undoable = useRef<{ id: string; place: api.Place }[]>([]);

  const actions: BinderActions = useMemo(
    () => ({
      show: (id) => void show(id, "stay"),
      write: () => editor.current?.view.focus(),
      async add(place) {
        let id = "";
        const added = await change(async () => {
          const [newId, next] = await api.addDocument("Untitled", place);
          id = newId;
          return next;
        });
        if (added) await show(id, "title");
      },
      rename: (id, title) => void change(() => api.renameDocument(id, title)),
      move: (id, place) =>
        void change((m) => {
          const from = placeOf(m, id);
          return api.moveDocument(id, place).then((next) => {
            if (from) undoable.current.push({ id, place: from });
            if (typeof place === "object" && "inside" in place) setOpen(place.inside, true);
            return next;
          });
        }),
      async trash(id) {
        const { manifest } = newest.current;
        const node = findNode(manifest, id);
        const from = placeOf(manifest, id);
        if (!node || !from) return;
        if (await remove(idsIn(node), () => api.trashDocument(id))) {
          undoable.current.push({ id, place: from });
        }
      },
      putBack: (id) =>
        void change(() => api.putBack(id)).then((ok) => {
          if (ok) void show(id, "stay");
        }),
      deleteForever(id) {
        const node = findNode(newest.current.manifest, id);
        if (!node) return;
        const ids = idsIn(node);
        const inside = ids.length - 1;
        setQuestion({
          title: `Delete “${node.title}” forever?`,
          text: [
            inside
              ? `The ${inside === 1 ? "document" : `${inside} documents`} inside it will be deleted too. This can't be undone.`
              : "This can't be undone.",
          ],
          stay: "Keep",
          go: "Delete forever",
          onGo: () => void remove(ids, () => api.deleteForever(id)),
        });
      },
      emptyTrash() {
        const ids = trashedNodes(newest.current.manifest).flatMap(idsIn);
        setQuestion({
          title: "Empty the trash?",
          text: [
            `${ids.length === 1 ? "1 document" : `${ids.length} documents`} will be deleted. This can't be undone.`,
          ],
          stay: "Keep",
          go: "Delete forever",
          onGo: () => void remove(ids, api.emptyTrash),
        });
      },
      undo: () =>
        void change((m) => {
          for (;;) {
            const last = undoable.current.pop();
            if (!last) return null;
            // Skip steps whose thing or neighbor has been deleted since.
            const target = last.place === "end" ? null : Object.values(last.place)[0]!;
            const possible = findNode(m, last.id) && (!target || placeOf(m, target));
            if (possible) return api.moveDocument(last.id, last.place);
          }
        }),
    }),
    [change, remove, setOpen, show],
  );

  /** Save, then do something final. If saving fails, ask first. */
  const leave = useCallback(
    async (go: () => void) => {
      if (await settle()) return go();
      setQuestion({
        title: "Your last changes are not saved",
        text: [
          "The file could not be written. The status bar at the bottom says why.",
          "If you leave now, whatever you typed since the last save is lost.",
        ],
        stay: "Stay",
        go: "Leave without saving",
        onGo: go,
      });
    },
    [settle],
  );

  // Open where you left off.
  useEffect(() => {
    const last = localStorage.getItem(`last:${projectId}`);
    const start = last && findNode(project.manifest, last) ? last : project.manifest.binder[0]?.id;
    if (start) void show(start, "text");
  }, [project, projectId, show]);

  useEffect(() => {
    const window = getCurrentWindow();
    void window.setTitle(`${project.manifest.title} – Ritfang`);
    const closing = window.onCloseRequested((event) => {
      event.preventDefault();
      void leave(() => void window.destroy());
    });
    return () => {
      void window.setTitle("Ritfang");
      void closing.then((stop) => stop());
    };
  }, [project, leave]);

  const addNearCurrent = useCallback(
    (inside: boolean) => {
      const { manifest, current } = newest.current;
      const id = current && placeOf(manifest, current.id) ? current.id : null;
      actions.add(!id ? "end" : inside ? { inside: id } : { after: id });
    },
    [actions],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "n") addNearCurrent(event.shiftKey);
      else if (key === "s" && !event.shiftKey) void settle();
      else return;
      event.preventDefault();
    }
    // Clicking over to another window is a good moment to save.
    const onBlur = () => void saver.flush();
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [addNearCurrent, saver, settle]);

  const node = current ? findNode(manifest, current.id) : undefined;
  const trashed = node ? isTrashed(manifest, node.id) : false;

  return (
    <div className="workspace">
      <nav className="binder">
        <header>
          <h1 title={project.folder}>{manifest.title}</h1>
          <button
            className="icon"
            title="New document (Ctrl+N)"
            onClick={() => addNearCurrent(false)}
          >
            <Icon name="plus" />
          </button>
        </header>
        <Binder
          manifest={manifest}
          current={current?.id ?? null}
          open={open}
          setOpen={setOpen}
          actions={actions}
        />
        <footer>
          <button className="link" onClick={() => leave(onClose)}>
            Close project
          </button>
          <button className="icon" title="Light or dark" onClick={switchTheme}>
            <Icon name="contrast" />
          </button>
        </footer>
        <Splitter />
      </nav>

      <main>
        {error && (
          <p className="notice" role="alert">
            {error}{" "}
            <button className="link" onClick={() => setError("")}>
              Dismiss
            </button>
          </p>
        )}
        {node && trashed && (
          <p className="notice">
            This is in the trash.{" "}
            <button className="link" onClick={() => actions.putBack(node.id)}>
              Put it back
            </button>
          </p>
        )}
        {current && node ? (
          // The key gives every document its own editor, and so its own undo:
          // Ctrl+Z can never bring one scene's text into another.
          <Editor
            key={current.id}
            id={current.id}
            html={current.html}
            focus={current.cursor === "text"}
            onReady={(e) => (editor.current = e)}
            onChange={(html) => saver.changed(current.id, html)}
            onWords={setWords}
            title={
              <TitleBox
                title={node.title}
                focus={current.cursor === "title"}
                onRename={(title) => actions.rename(node.id, title)}
                onEnter={actions.write}
              />
            }
          />
        ) : (
          <p className="empty">Nothing is open. Ctrl+N makes a new document.</p>
        )}
        <footer className="status">
          <span>
            {current ? `${words.toLocaleString("en")} ${words === 1 ? "word" : "words"}` : ""}
          </span>
          <SaveStatus state={saveState} />
        </footer>
      </main>

      {question && (
        <Dialog
          title={question.title}
          stay={question.stay}
          go={question.go}
          onStay={() => setQuestion(null)}
          onGo={() => {
            setQuestion(null);
            question.onGo();
          }}
        >
          {question.text.map((t) => (
            <p key={t}>{t}</p>
          ))}
        </Dialog>
      )}
    </div>
  );
}

function TitleBox(props: {
  title: string;
  focus: boolean;
  onRename: (title: string) => void;
  onEnter: () => void;
}) {
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!props.focus) return;
    box.current?.focus();
    box.current?.select();
  }, [props.focus]);

  // Renamed in the binder? Follow, unless you are typing here right now.
  useEffect(() => {
    if (box.current && box.current !== document.activeElement) box.current.value = props.title;
  }, [props.title]);

  return (
    <input
      ref={box}
      className="title"
      aria-label="Document title"
      defaultValue={props.title}
      onBlur={(e) => {
        const title = e.target.value.trim() || "Untitled";
        e.target.value = title;
        if (title !== props.title) props.onRename(title);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault(); // or the Enter would also land in the text
        props.onEnter();
      }}
    />
  );
}

function SaveStatus({ state }: { state: SaveState }) {
  if (typeof state === "object") {
    return (
      <strong role="alert">
        Not saved, trying again. <span>{state.error}</span>
      </strong>
    );
  }
  const text = { saved: "Saved", unsaved: "Not saved yet", saving: "Saving" }[state];
  return <span data-save={state}>{text}</span>;
}

/** Which nodes were open last time. Only a view, so it isn't kept in the project. */
function loadOpen(projectId: string): ReadonlySet<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(`open:${projectId}`) ?? "[]"));
  } catch {
    return new Set();
  }
}

function switchTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme
    ? root.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  localStorage.setItem("theme", root.dataset.theme);
}
