import type { Editor as TipTap } from "@tiptap/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "./api";
import { Autosaver, type SaveState } from "./autosave";
import { BackupsView } from "./BackupsView";
import { Binder, type BinderActions } from "./Binder";
import { Dialog } from "./Dialog";
import { Editor } from "./Editor";
import { Icon } from "./Icon";
import { Inspector } from "./Inspector";
import { goToNext } from "./marks";
import { Menu } from "./Menu";
import { Results, SearchBox } from "./Search";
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
  notes: string;
  /** Where the cursor goes when it opens. "stay" leaves it in the binder, and
   * "found" does too, but scrolls to what you searched for. */
  cursor: "text" | "title" | "stay" | "found";
  /** Goes up when the text was replaced by an older version. */
  version: number;
}

interface Question {
  title: string;
  text: string[];
  stay: string;
  go: string;
  onGo: () => void;
}

/** The three things you can type about a document, each saved by itself. */
type Part = "text" | "synopsis" | "notes";

interface Props {
  project: api.Project;
  onClose: () => void;
  onSwitch: (project: api.Project) => void;
}

const HALF_AN_HOUR = 30 * 60 * 1000;

export function Workspace({ project, onClose, onSwitch }: Props) {
  const projectId = project.manifest.id;
  const [manifest, setManifest] = useState(project.manifest);
  const [current, setCurrent] = useState<OpenDocument | null>(null);
  const [saveStates, setSaveStates] = useState<Record<Part, SaveState>>({
    text: "saved",
    synopsis: "saved",
    notes: "saved",
  });
  const [words, setWords] = useState(0);
  const [error, setError] = useState("");
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpenSet] = useState(() => loadOpen(projectId));

  const [query, setQuery] = useState("");
  const [showBinder, setShowBinder] = useSwitch("show-binder");
  const [showInspector, setShowInspector] = useSwitch("show-inspector");
  const [backups, setBackups] = useState<api.Backups | null>(null);
  const [showBackups, setShowBackups] = useState(false);
  const [plusMenu, setPlusMenu] = useState<{ x: number; y: number } | null>(null);
  const closePlusMenu = useCallback(() => setPlusMenu(null), []);
  const [snapshotsTaken, setSnapshotsTaken] = useState(0);

  const editor = useRef<TipTap | null>(null);

  // Values that are always the newest, for work that finishes later.
  const newest = useRef({ manifest, current, open, query });
  newest.current.query = query;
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

  const [savers] = useState(() => {
    const make = (part: Part, write: (id: string, text: string) => Promise<void>) =>
      new Autosaver(write, (state) => setSaveStates((all) => ({ ...all, [part]: state })));
    return {
      text: make("text", api.writeDocument),
      notes: make("notes", api.writeNotes),
      synopsis: make("synopsis", async (id, text) => {
        let why = "The synopsis could not be saved.";
        const saved = await change((m) =>
          // It may have been deleted for good a moment ago. Then there's nothing to do.
          findNode(m, id)
            ? api.setSynopsis(id, text).catch((e) => {
                why = String(e);
                throw e;
              })
            : Promise.resolve(m),
        );
        if (!saved) throw why;
      }),
    };
  });

  /** Save what has been typed, without disturbing the cursor. */
  const flush = useCallback(async () => {
    const saved = await Promise.all(Object.values(savers).map((s) => s.flush()));
    return saved.every(Boolean);
  }, [savers]);

  /** Put everything on disk. False means something couldn't be saved. */
  const settle = useCallback(async () => {
    // Leaving a title box is what saves a new title.
    const box = document.activeElement;
    if (box instanceof HTMLElement && box.matches(".title, .row-item input")) box.blur();
    await queue.current;
    return flush();
  }, [flush]);

  const asked = useRef(0);
  const show = useCallback(
    async (id: string, cursor: OpenDocument["cursor"]) => {
      const ticket = ++asked.current;
      try {
        // Load the new one before letting go of the old one, so a failure
        // leaves you where you were.
        const [html, notes] = await Promise.all([api.readDocument(id), api.readNotes(id)]);
        if (!(await settle())) return;
        // Holding down an arrow key asks for many documents. Only the last counts.
        if (ticket !== asked.current) return;
        const { manifest } = newest.current;
        const above = pathTo(manifest.binder, id).slice(0, -1);
        const aboveInTrash = pathTo(trashedNodes(manifest), id).slice(0, -1);
        if (above.length) setOpen(above.map((n) => n.id), true);
        if (isTrashed(manifest, id)) setOpen([TRASH, ...aboveInTrash.map((n) => n.id)], true);
        setCurrent({ id, html, notes, cursor, version: 0 });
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

  /** Save, back up, then do something final. If either fails, ask first. */
  const leave = useCallback(
    async (go: () => void) => {
      if (await settle()) {
        try {
          await api.backUp();
          return go();
        } catch (e) {
          return setQuestion({
            title: "Your writing is saved, but the backup failed",
            text: [String(e)],
            stay: "Stay",
            go: "Leave without a backup",
            onGo: go,
          });
        }
      }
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

  const backUp = useCallback(async () => {
    await flush();
    setBackups(await api.backUp());
  }, [flush]);

  // One backup now, before anything is touched, and one every half hour.
  useEffect(() => {
    const now = () =>
      backUp().catch((e) => setError(`Your writing is saved, but the backup failed. ${e}`));
    void now();
    const timer = setInterval(now, HALF_AN_HOUR);
    return () => clearInterval(timer);
  }, [backUp]);

  const openCopy = useCallback(
    async (file: string) => {
      const parent = project.folder.slice(0, project.folder.lastIndexOf("/")) || "/";
      const folder = await api.restoreBackup(file, parent);
      await leave(() => void api.openProject(folder).then(onSwitch, (e) => setError(String(e))));
    },
    [leave, onSwitch, project],
  );

  const takeSnapshot = useCallback(
    async (label: string) => {
      const { current } = newest.current;
      if (!current || !(await settle())) return;
      try {
        await api.takeSnapshot(current.id, label);
        setSnapshotsTaken((n) => n + 1);
      } catch (e) {
        setError(String(e));
      }
    },
    [settle],
  );

  const restoreSnapshot = useCallback(
    async (key: string) => {
      const { current } = newest.current;
      if (!current || !(await settle())) return;
      try {
        const html = await api.restoreSnapshot(current.id, key);
        setCurrent((c) =>
          // A new version number makes a new editor, with the old text in it.
          c?.id === current.id ? { ...c, html, cursor: "text", version: c.version + 1 } : c,
        );
        setSnapshotsTaken((n) => n + 1);
      } catch (e) {
        setError(String(e));
      }
    },
    [settle],
  );

  const readNow = useCallback(async () => {
    await flush();
    return api.readDocument(newest.current.current!.id);
  }, [flush]);

  /** Open a search result. If it's open already, go to the next place in it. */
  function pickResult(id: string) {
    if (id !== current?.id) void show(id, "found");
    else if (editor.current) goToNext(editor.current, query);
  }

  const toBinder = () => {
    setQuery("");
    // The tree comes back on the next redraw.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(".row-item[tabindex='0']")?.focus(),
    );
  };

  const onError = useCallback((e: unknown) => setError(String(e)), []);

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
      if (event.key === "F9") setShowBinder((on) => !on);
      else if (event.key === "F10") setShowInspector((on) => !on);
      if (event.key === "F9" || event.key === "F10") return handled(event);

      if (!event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "n") addNearCurrent(event.shiftKey);
      else if (key === "s") void (event.shiftKey ? takeSnapshot("") : settle());
      else if (key === "f" && !event.shiftKey) {
        setShowBinder(true);
        requestAnimationFrame(() => {
          const box = document.getElementById("search") as HTMLInputElement | null;
          box?.focus();
          box?.select();
        });
      }
      else return;
      handled(event);
    }
    // This listener is asked before the editor is (that's the `true` below), and
    // handled keys stop here. Otherwise Ctrl+Shift+S would also be the editor's
    // own shortcut for strikethrough.
    function handled(event: KeyboardEvent) {
      event.preventDefault();
      event.stopPropagation();
    }
    // Clicking over to another window is a good moment to save.
    const onBlur = () => void flush();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [addNearCurrent, flush, setShowBinder, setShowInspector, settle, takeSnapshot]);

  const node = current ? findNode(manifest, current.id) : undefined;
  const trashed = node ? isTrashed(manifest, node.id) : false;

  const saveState = worst(Object.values(saveStates));

  const binderButton = (
    <button
      className="icon"
      title={`${showBinder ? "Hide" : "Show"} the binder (F9)`}
      onClick={() => setShowBinder(!showBinder)}
    >
      <Icon name="left" />
    </button>
  );
  const left = (
    <>
      {!showBinder && binderButton}
      {node && <strong className="name">{node.title}</strong>}
    </>
  );
  const right = (
    <button
      className="icon"
      title={`${showInspector ? "Hide" : "Show"} the inspector (F10)`}
      onClick={() => setShowInspector(!showInspector)}
    >
      <Icon name="right" />
    </button>
  );

  return (
    <div className="workspace">
      <nav className="binder" hidden={!showBinder}>
        <header>
          <h1 title={project.folder}>{manifest.title}</h1>
          <button
            className="icon"
            title="New"
            aria-haspopup="menu"
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setPlusMenu({ x: box.left, y: box.bottom + 2 });
            }}
          >
            <Icon name="plus" />
          </button>
          {binderButton}
        </header>
        <SearchBox query={query} setQuery={setQuery} onLeave={toBinder} />
        {query.trim() ? (
          <Results
            query={query}
            current={current?.id ?? null}
            fresh={saveState === "saved" ? manifest : null}
            save={flush}
            onPick={pickResult}
            onLeave={toBinder}
          />
        ) : (
          <Binder
            manifest={manifest}
            current={current?.id ?? null}
            open={open}
            setOpen={setOpen}
            actions={actions}
          />
        )}
        <footer>
          <button className="link" onClick={() => leave(onClose)}>
            Close project
          </button>
          <button className="link" disabled={!backups} onClick={() => setShowBackups(true)}>
            Backups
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
            key={`${current.id} ${current.version}`}
            id={current.id}
            html={current.html}
            focus={current.cursor === "text"}
            query={query}
            jump={current.cursor === "found"}
            before={left}
            after={right}
            onReady={(e) => (editor.current = e)}
            onChange={(html) => savers.text.changed(current.id, html)}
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
          <>
            <div className="toolbar">
              {left}
              <span className="push" />
              {right}
            </div>
            <p className="empty">Nothing is open. Ctrl+N makes a new document.</p>
          </>
        )}
        <footer className="status">
          <span>
            {current ? `${words.toLocaleString("en")} ${words === 1 ? "word" : "words"}` : ""}
          </span>
          <SaveStatus state={saveState} />
        </footer>
      </main>

      {current && node && showInspector && (
        <Inspector
          id={current.id}
          synopsis={node.synopsis ?? ""}
          notes={current.notes}
          onSynopsis={(text) => savers.synopsis.changed(current.id, () => text)}
          onNotes={(text) => {
            savers.notes.changed(current.id, () => text);
            // So it's still there if you hide the inspector and show it again.
            setCurrent((c) => c && { ...c, notes: text });
          }}
          taken={snapshotsTaken}
          onTake={takeSnapshot}
          readNow={readNow}
          onRestore={restoreSnapshot}
          onError={onError}
        />
      )}

      {plusMenu && (
        <Menu
          {...plusMenu}
          onClose={closePlusMenu}
          items={[
            { label: "New document", keys: "Ctrl+N", run: () => addNearCurrent(false) },
            {
              label: "New document inside",
              keys: "Ctrl+Shift+N",
              run: () => addNearCurrent(true),
            },
            null,
            { label: "New project", run: () => void leave(onClose) },
          ]}
        />
      )}
      {showBackups && backups && (
        <BackupsView
          backups={backups}
          setBackups={setBackups}
          onBackUp={backUp}
          onOpenCopy={openCopy}
          onClose={() => setShowBackups(false)}
        />
      )}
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

/** Trouble first, then what's still going on. "Saved" only if everything is. */
function worst(states: SaveState[]): SaveState {
  const rank = (s: SaveState) =>
    typeof s === "object" ? 3 : { unsaved: 2, saving: 1, saved: 0 }[s];
  return states.reduce((a, b) => (rank(b) > rank(a) ? b : a));
}

/** A yes or no that is remembered between visits. It starts as yes. */
function useSwitch(name: string) {
  const [on, setOn] = useState(() => localStorage.getItem(name) !== "no");
  useEffect(() => localStorage.setItem(name, on ? "yes" : "no"), [name, on]);
  return [on, setOn] as const;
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
