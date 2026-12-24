import type { Editor as TipTap } from "@tiptap/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as api from "./api";
import { Autosaver, type SaveState } from "./autosave";
import { BackupsView } from "./BackupsView";
import { Binder, type BinderActions } from "./Binder";
import { Dialog } from "./Dialog";
import { Editor, whereYouWere } from "./Editor";
import { removeEmojis } from "./emoji";
import { Flow } from "./Flow";
import { Icon } from "./Icon";
import { Inspector } from "./Inspector";
import { LookContext, useLook } from "./look";
import { center, goToNext } from "./marks";
import { Menu } from "./Menu";
import { Overview } from "./Overview";
import { PasteView } from "./PasteView";
import { type SceneText, sceneSpots } from "./scenes";
import { Results, SearchBox } from "./Search";
import { Splitter } from "./Splitter";
import {
  binderRows,
  findNode,
  idsIn,
  inOrder,
  isInBinder,
  isTrashed,
  neighbor,
  pageFor,
  pathTo,
  placesOf,
  PROJECT,
  type Step,
  TRASH,
  trashedNodes,
} from "./tree";
import { Zoom } from "./Zoom";

/** Where the cursor goes when a page opens. "stay" leaves it in the binder, and
 * "found" does too, but scrolls to what you searched for. */
type Cursor = "text" | "title" | "stay" | "found";

/** What's on the page: one document, or many as one text. Opening something makes a
 * new one of these, and with it a new editor. */
interface View {
  key: number;
  /** What you picked in the binder. */
  picked: string[];
  /** With everything inside it? Without that, the project shows its overview. */
  flow: boolean;
  /** The documents that belong on the page because of that... */
  ids: string[];
  /** ...and the text of all that could be read. */
  scenes: SceneText[];
  cursor: Cursor;
  /** The document to start in, or null for where you were. */
  at: string | null;
}

/** Do these ids still make sense as picks? */
function stillThere(m: api.Manifest, picked: string[]): string[] {
  if (picked.length === 1) return picked.filter((id) => id === PROJECT || findNode(m, id));
  return picked.filter((id) => isInBinder(m, id));
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const cursorIsInText = () => document.activeElement?.classList.contains("page") ?? false;

interface Question {
  title: string;
  text: string[];
  /** The long version, folded away until you ask for it. */
  more?: string[];
  /** The name under which "Don't show this again" is remembered. */
  hush?: string;
  stay: string;
  go: string;
  onGo: () => void;
}

/** The things you can type about a document, each saved by itself. */
type Part = "text" | "synopsis" | "notes" | "sticky";

interface Props {
  project: api.Project;
  onClose: () => void;
  onSwitch: (project: api.Project) => void;
}

const HALF_AN_HOUR = 30 * 60 * 1000;

export function Workspace({ project, onClose, onSwitch }: Props) {
  const projectId = project.manifest.id;
  const [manifest, setManifest] = useState(project.manifest);
  const [view, setView] = useState<View | null>(null);
  // The document the cursor is in. On a long page that changes as you move along.
  const [here, setHere] = useState<string | null>(null);
  const [saveStates, setSaveStates] = useState<Record<Part, SaveState>>({
    text: "saved",
    synopsis: "saved",
    notes: "saved",
    sticky: "saved",
  });
  const [words, setWords] = useState(0);
  const [error, setError] = useState("");
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpenSet] = useState(() => loadSet(`open:${projectId}`));

  const [query, setQuery] = useState("");
  // What to light up on the page. It waits until you stop typing, because a first
  // letter alone can be in a book ten thousand times.
  const [lit, setLit] = useState("");
  useEffect(() => {
    const words = query.trim();
    const timer = setTimeout(() => setLit(words.length > 1 ? words : ""), words ? 250 : 0);
    return () => clearTimeout(timer);
  }, [query]);
  const [showBinder, setShowBinder] = useSwitch("show-binder");
  // Always closed when you open a project. F10 brings it out when you want it.
  const [showInspector, setShowInspector] = useState(false);
  // Does picking a document also show everything inside it?
  const [flowOn, setFlowOn] = useSwitch("flow", false);
  // What the eye in the binder leaves out of the long page.
  const [hidden, setHidden] = useState(() => loadSet(`hidden:${projectId}`));
  const [showRuler, setShowRuler] = useSwitch("show-ruler");
  const { zoomBy, ...page } = useLook(projectId);
  const { zoom, width, setZoom, setWidth } = page;
  const look = useMemo(
    () => ({ zoom, width, setZoom, setWidth, ruler: showRuler }),
    [zoom, width, setZoom, setWidth, showRuler],
  );
  // A few words in the status bar about what just happened. They go by themselves.
  const [said, setSaid] = useState<{ text: string; again?: () => void } | null>(null);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(null), 8000);
    return () => clearTimeout(timer);
  }, [said]);
  const [pasting, setPasting] = useState(false);
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMoreMenu = useCallback(() => setMoreMenu(null), []);
  const [backups, setBackups] = useState<api.Backups | null>(null);
  const [showBackups, setShowBackups] = useState(false);
  const [plusMenu, setPlusMenu] = useState<{ x: number; y: number } | null>(null);
  const closePlusMenu = useCallback(() => setPlusMenu(null), []);
  const [snapshotsTaken, setSnapshotsTaken] = useState(0);

  const editor = useRef<TipTap | null>(null);

  // Values that are always the newest, for work that finishes later.
  const newest = useRef({ manifest, view, here, open, flowOn, hidden });
  Object.assign(newest.current, { view, here, open, flowOn, hidden });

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
  const change = useCallback((work: (m: api.Manifest) => Promise<api.Manifest | null>) => {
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
        // Some of it may have happened. Ask how things are, and don't guess.
        const now = await api.getManifest().catch(() => null);
        if (now) {
          newest.current.manifest = now;
          setManifest(now);
        }
        return false;
      }
    });
    queue.current = done;
    return done;
  }, []);

  const [savers] = useState(() => {
    const make = (part: Part, write: (id: string, text: string) => Promise<void>) =>
      new Autosaver(write, (state) => setSaveStates((all) => ({ ...all, [part]: state })));
    // These two live in the binder, so they wait in line with all its other changes.
    const makeInBinder = (part: Part, write: (id: string, text: string) => Promise<api.Manifest>) =>
      make(part, async (id, text) => {
        let why = `The ${part === "sticky" ? "sticky note" : part} could not be saved.`;
        const saved = await change((m) =>
          // It may have been deleted for good a moment ago. Then there's nothing to do.
          id === PROJECT || findNode(m, id)
            ? write(id, text).catch((e) => {
                why = String(e);
                throw e;
              })
            : Promise.resolve(m),
        );
        if (!saved) throw why;
      });
    return {
      text: make("text", api.writeDocument),
      notes: make("notes", api.writeNotes),
      synopsis: makeInBinder("synopsis", api.setSynopsis),
      sticky: makeInBinder("sticky", (id, text) => api.setSticky(id === PROJECT ? null : id, text)),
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
  const opening = useRef(false);
  // The binder changed while a page was opening. If that page doesn't come, look again.
  const missed = useRef(false);
  const [lookAgain, setLookAgain] = useState(0);

  /**
   * Show what's picked. This is the only way anything ever gets on the page.
   *
   * The old page stays until the new one is read, so a failure leaves you where you
   * were. And what's read must be the newest there is: the same scene may be on the
   * old page and the new one, and you may still be typing in it.
   */
  const openPage = useCallback(
    async (picked: string[], how: { cursor: Cursor; at?: string | null; flow?: boolean }) => {
      const ticket = ++asked.current;
      // The project opens as its overview, whatever you do with chapters.
      const flow = how.flow ?? (picked[0] === PROJECT ? false : newest.current.flowOn);
      opening.current = true;
      let opened = false;
      try {
        while (!opened) {
          if (!(await settle())) return false;
          const { manifest, hidden } = newest.current;
          const ids = pageFor(manifest, picked, flow, hidden);
          const loaded = ids.length ? await api.readDocuments(ids) : [];
          // Holding down an arrow key asks for many pages. Only the last counts.
          if (ticket !== asked.current) return false;
          // Typed something while we were reading? Then what we read is already old.
          if (savers.text.busy) continue;

          const scenes = loaded.flatMap(({ id, html }) => (html === null ? [] : [{ id, html }]));
          const bad = loaded.filter((d) => d.error !== null);
          if (bad.length && !scenes.length) throw bad[0]!.error;

          const trash = trashedNodes(manifest);
          for (const id of picked) {
            const above = pathTo(manifest.binder, id).slice(0, -1);
            if (above.length) setOpen(above.map((n) => n.id), true);
            const inTrash = pathTo(trash, id).slice(0, -1);
            if (isTrashed(manifest, id)) setOpen([TRASH, ...inTrash.map((n) => n.id)], true);
          }
          // All at once and right now. A key press in between would land on the old
          // page after we had read it, and be forgotten.
          const at = scenes.some((s) => s.id === how.at) ? how.at! : null;
          flushSync(() => {
            if (flow || picked[0] !== PROJECT) setFlowOn(flow);
            setHere(at ?? scenes[0]?.id ?? null);
            setView({ key: ticket, picked, flow, ids, scenes, cursor: how.cursor, at });
            setError(
              bad.length
                ? `Left out ${bad.length === 1 ? "a document" : `${bad.length} documents`} that could not be read. ${bad[0]!.error}`
                : "",
            );
          });
          opened = true;
        }
        return true;
      } catch (e) {
        setError(String(e));
        return false;
      } finally {
        if (ticket === asked.current) {
          opening.current = false;
          if (!opened && missed.current) setLookAgain((n) => n + 1);
          missed.current = false;
        }
      }
    },
    [savers, setFlowOn, setOpen, settle],
  );

  // The binder changed, or an eye was opened or shut. If that changes what belongs on
  // the page, show it again: a scene was moved, added, trashed, hidden or put back.
  useEffect(() => {
    missed.current = opening.current;
    if (!view || opening.current) return;
    const picked = stillThere(manifest, view.picked);
    if (!picked.length || same(pageFor(manifest, picked, view.flow, hidden), view.ids)) return;
    void openPage(picked, { cursor: cursorIsInText() ? "text" : "stay", flow: view.flow });
  }, [manifest, view, hidden, lookAgain, openPage]);

  // Come back to the same place next time.
  useEffect(() => {
    if (!view) return;
    const { picked, flow } = view;
    localStorage.setItem(`last:${projectId}`, JSON.stringify({ picked, at: here, flow }));
  }, [view, here, projectId]);

  /**
   * Do something to the text itself, from the outside. Until it's done and the page
   * shows the result, nobody can type, or the old text would be saved over the new.
   */
  const locked = useCallback(
    async (work: () => Promise<unknown>) => {
      const page = editor.current;
      page?.setEditable(false, false);
      try {
        if (await settle()) await work();
      } finally {
        if (editor.current === page) page?.setEditable(true, false);
      }
    },
    [settle],
  );

  /** Do something that takes `gone` out of sight, and show a neighbor instead. */
  const remove = useCallback(
    async (gone: string[], work: () => Promise<api.Manifest>) => {
      let done = false;
      await locked(async () => {
        const { manifest, view, open } = newest.current;
        const next = neighbor(binderRows(manifest, open), gone);
        done = await change(work);
        if (!done || !view) return;
        const left = view.picked.filter((id) => !gone.includes(id));
        if (left.length === view.picked.length) return;
        const first = newest.current.manifest.binder[0]?.id;
        const other = next ?? first;
        await openPage(left.length ? left : other ? [other] : [PROJECT], { cursor: "stay" });
      });
      return done;
    },
    [change, locked, openPage],
  );

  /** Ask first, unless you said not to ask about this again. */
  const ask = useCallback((q: Question) => (q.hush && isHushed(q.hush) ? q.onGo() : setQuestion(q)), []);

  // The way back from moves and trips to the trash: which things, and where they were.
  const undoable = useRef<Step[][]>([]);

  const actions: BinderActions = useMemo(
    () => ({
      pick: (ids) => void openPage(ids, { cursor: "stay" }),
      write: () => editor.current?.view.focus(),
      async add(place) {
        let id = "";
        const added = await change(async () => {
          const [newId, next] = await api.addDocument("Untitled", place);
          id = newId;
          return next;
        });
        if (added) await openPage([id], { cursor: "title" });
      },
      rename: (id, title) =>
        void change(() => (id === PROJECT ? api.renameProject(title) : api.renameDocument(id, title))),
      move: (ids, place) =>
        void change(async (m) => {
          const from = placesOf(m, ids);
          const next = await api.moveDocuments(ids, place);
          if (from.length) undoable.current.push(from);
          if (typeof place === "object" && "inside" in place) setOpen(place.inside, true);
          return next;
        }),
      async trash(ids) {
        const { manifest } = newest.current;
        const from = placesOf(manifest, ids);
        const gone = ids.flatMap((id) => {
          const node = findNode(manifest, id);
          return node ? idsIn(node) : [];
        });
        if (!from.length) return;
        if (await remove(gone, () => api.trashDocuments(ids))) undoable.current.push(from);
      },
      color: (ids, color, inside) => void change(() => api.setColor(ids, color, inside)),
      status: (ids, status) => void change(() => api.setStatus(ids, status)),
      kind: (ids, kind) => void change(() => api.setKind(ids, kind)),
      hide: (ids, isHidden) =>
        setHidden((before) => {
          const next = new Set(before);
          for (const id of ids) isHidden ? next.add(id) : next.delete(id);
          localStorage.setItem(`hidden:${projectId}`, JSON.stringify([...next]));
          return next;
        }),
      read: () => void openPage([PROJECT], { cursor: "text", flow: true }),
      merge(ids) {
        const { manifest } = newest.current;
        const [first, ...rest] = inOrder(manifest, ids);
        const node = first && findNode(manifest, first);
        if (!node || !rest.length) return;
        const others = rest.length === 1 ? "The other one is" : "The others are";
        ask({
          title: `Merge ${rest.length + 1} documents into “${node.title}”?`,
          text: [],
          more: [
            "Their text is joined in the order of the binder.",
            `${rest.length === 1 ? "The other one goes" : "The others go"} to the trash with ${rest.length === 1 ? "its" : "their"} own text still there, and “${node.title}” gets a snapshot of how it was.`,
          ],
          hush: "merge",
          stay: "Cancel",
          go: "Merge",
          onGo: () =>
            void locked(async () => {
              if (!(await change(() => api.mergeDocuments([first, ...rest])))) return;
              whereYouWere.delete(first);
              setSnapshotsTaken((n) => n + 1);
              await openPage([first], { cursor: "stay" });
              if (!isHushed("merge")) return;
              // Nobody asked, so say what happened, and offer the question back.
              setSaid({
                text: `Merged into “${node.title}”. ${others} in the trash.`,
                again: () => localStorage.removeItem("hush:merge"),
              });
            }),
        });
      },
      putBack: (id) =>
        void change(() => api.putBack(id)).then((ok) => {
          if (ok) void openPage([id], { cursor: "stay" });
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
        void change(async (m) => {
          for (;;) {
            const last = undoable.current.pop();
            if (!last) return null;
            // Leave out what has been deleted for good since. If a neighbor is gone,
            // the end of the binder is better than staying in the trash.
            const steps = last.filter((s) => findNode(m, s.id));
            if (!steps.length) continue;
            let next = m;
            for (const { id, place } of steps) {
              const target = place === "end" ? null : Object.values(place)[0]!;
              const possible = !target || isInBinder(next, target);
              next = await api.moveDocuments([id], possible ? place : "end");
            }
            return next;
          }
        }),
    }),
    [ask, change, locked, openPage, projectId, remove, setOpen],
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
      const { here } = newest.current;
      if (!here || !(await settle())) return;
      try {
        await api.takeSnapshot(here, label);
        setSnapshotsTaken((n) => n + 1);
      } catch (e) {
        setError(String(e));
      }
    },
    [settle],
  );

  const restoreSnapshot = useCallback(
    (key: string) =>
      locked(async () => {
        const { view, here } = newest.current;
        if (!view || !here) return;
        try {
          await api.restoreSnapshot(here, key);
        } catch (e) {
          return setError(String(e));
        }
        setSnapshotsTaken((n) => n + 1);
        await openPage(view.picked, { cursor: "text", at: here, flow: view.flow });
      }),
    [locked, openPage],
  );

  const readNow = useCallback(async () => {
    await flush();
    return api.readDocument(newest.current.here!);
  }, [flush]);

  // The notes of the document the cursor is in.
  const [notes, setNotes] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => {
    if (!here) return;
    let old = false;
    // What you typed a moment ago may not be on the disk yet.
    const unsaved = savers.notes.pending(here);
    if (unsaved !== undefined) return setNotes({ id: here, text: unsaved });
    setNotes(null);
    api.readNotes(here).then(
      (text) => !old && setNotes({ id: here, text }),
      (e) => !old && setError(String(e)),
    );
    return () => void (old = true);
  }, [here, view, savers]);

  /**
   * Ctrl+1: out, to everything around this document as one text, or in, to only this
   * one. The cursor stays at the same word.
   */
  const lastFlow = useRef<string[]>([]);
  const goInOrOut = useCallback(
    (into?: string) => {
      const { manifest, view, here, hidden } = newest.current;
      // From the overview there's only one way: into the whole book.
      if (view?.picked[0] === PROJECT && !view.flow) return actions.read();
      if (!view || !here) return;
      const cursor: Cursor = cursorIsInText() ? "text" : "stay";
      if (into || view.ids.length > 1) {
        lastFlow.current = view.picked;
        return void openPage([into ?? here], { cursor, at: into ?? here, flow: false });
      }
      // Back out to where you came in from, if this document is still part of it.
      const from = stillThere(manifest, lastFlow.current);
      const page = (picked: string[]) => pageFor(manifest, picked, true, hidden);
      const parent = pathTo(manifest.binder, here).at(-2);
      const around = isInBinder(manifest, here) ? [[parent?.id ?? PROJECT], [PROJECT]] : [];
      const ways = [...(page(from).includes(here) ? [from] : []), [here], ...around];
      const out = ways.find((picked) => page(picked).length > 1);
      if (out) void openPage(out, { cursor, at: here, flow: true });
    },
    [actions, openPage],
  );

  /** Take the emojis out of what's selected, or out of the whole page. */
  const dropEmojis = useCallback(() => {
    const page = editor.current;
    if (!page) return;
    const { tr, selection } = page.state;
    const count = selection.empty
      ? removeEmojis(tr)
      : removeEmojis(tr, selection.from, selection.to);
    if (count) page.view.dispatch(tr);
    page.view.focus();
    setSaid({
      text: !count
        ? "There are no emojis here."
        : `Removed emojis in ${count === 1 ? "1 place" : `${count} places`}. Ctrl+Z brings them back.`,
    });
  }, []);

  /** Open a search result. If it's open already, go to the next place in it. */
  function pickResult(id: string) {
    const page = editor.current;
    const spot = page && view!.ids.length > 1 && sceneSpots(page.state.doc).find((s) => s.id === id);
    if (page && spot) {
      // It's on the long page, so stay there.
      if (goToNext(page, query, { fromStart: id !== here, within: spot })) return;
      page.commands.setTextSelection(spot.start + 1);
      center(page, spot.start + 1);
    } else if (page && id === here) goToNext(page, query);
    else void openPage([id], { cursor: "found", at: id });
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
    const { picked, at, flow } = loadLast(projectId);
    const start = stillThere(project.manifest, picked);
    const first = project.manifest.binder[0]?.id;
    if (start.length) void openPage(start, { cursor: "text", at, flow });
    else void openPage([first ?? PROJECT], { cursor: "text" });
  }, [project, projectId, openPage]);

  useEffect(() => {
    const window = getCurrentWindow();
    const closing = window.onCloseRequested((event) => {
      event.preventDefault();
      void leave(() => void window.destroy());
    });
    return () => void closing.then((stop) => stop());
  }, [leave]);

  useEffect(() => {
    void getCurrentWindow().setTitle(`${manifest.title} – Ritfang`);
    return () => void getCurrentWindow().setTitle("Ritfang");
  }, [manifest.title]);

  const addNearCurrent = useCallback(
    (inside: boolean) => {
      const { manifest, view, here } = newest.current;
      // With the project's own row picked and the cursor not in the text, "here" is
      // only the first scene on the page. Then a new one belongs at the end.
      const nowhere = view?.picked[0] === PROJECT && !cursorIsInText();
      const id = here && !nowhere && isInBinder(manifest, here) ? here : null;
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
      else if (key === "1" && !event.shiftKey) goInOrOut();
      else if (key === "+" || key === "=") zoomBy(1);
      else if (key === "-") zoomBy(-1);
      else if (key === "0" && !event.shiftKey) setZoom(100);
      else if (key === "r" && event.shiftKey) setShowRuler((on) => !on);
      else if (key === "v" && event.shiftKey) {
        // Only for the page. In a box, the browser's own plain paste is what you want.
        if (!editor.current || document.activeElement?.matches("input, textarea")) return;
        setPasting(true);
      } else if (key === "s") void (event.shiftKey ? takeSnapshot("") : settle());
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
    let turned = 0;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      // A touchpad sends many small turns, and a mouse wheel few large ones.
      turned += event.deltaY;
      if (Math.abs(turned) < 40) return;
      zoomBy(turned < 0 ? 1 : -1);
      turned = 0;
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("wheel", onWheel);
    };
  }, [
    addNearCurrent,
    flush,
    goInOrOut,
    setShowBinder,
    setShowRuler,
    setZoom,
    settle,
    takeSnapshot,
    zoomBy,
  ]);

  const node = here ? findNode(manifest, here) : undefined;
  const trashed = node ? isTrashed(manifest, node.id) : false;
  const isProject = view?.picked[0] === PROJECT;
  const isOverview = isProject && !view!.flow;
  const isFlow = view !== null && view.ids.length > 1;
  const alone = view && !isFlow ? view.scenes[0] : undefined;

  // What to paint above each scene. The outermost ones on this page are at level 0.
  const titles = useMemo(() => {
    const paths = (view?.ids ?? []).map((id) => pathTo(manifest.binder, id));
    const top = Math.min(...paths.map((p) => p.length));
    return new Map(
      paths.flatMap((p) => {
        const node = p.at(-1);
        if (!node) return [];
        return [[node.id, { title: node.title, level: p.length - top, kind: node.kind }] as const];
      }),
    );
  }, [manifest, view]);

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
      {(node || isOverview) && (
        <strong className="name">{isOverview ? manifest.title : node!.title}</strong>
      )}
    </>
  );
  const nothingAround = !isFlow && (trashed || manifest.binder.flatMap(idsIn).length < 2);
  const right = (
    <>
      <button
        className="icon"
        title={
          isFlow
            ? "Only this document (Ctrl+1)"
            : isOverview
              ? "The whole book as one text (Ctrl+1)"
              : "Everything around it as one text (Ctrl+1)"
        }
        aria-pressed={isFlow}
        disabled={isOverview ? !manifest.binder.length : !node || nothingAround}
        onClick={() => {
          // Clicking the button took the cursor out of the text. Give it back first.
          editor.current?.view.focus();
          goInOrOut();
        }}
      >
        <Icon name="flow" />
      </button>
      {!isOverview && node && (
        <button
          className="icon"
          title="More"
          aria-haspopup="menu"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            setMoreMenu({ x: box.left, y: box.bottom + 2 });
          }}
        >
          <Icon name="more" />
        </button>
      )}
      <button
        className="icon"
        title={`${showInspector ? "Hide" : "Show"} the inspector (F10)`}
        disabled={!node}
        onClick={() => setShowInspector(!showInspector)}
      >
        <Icon name="right" />
      </button>
    </>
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
            current={here}
            fresh={saveState === "saved" ? manifest : null}
            save={flush}
            onPick={pickResult}
            onLeave={toBinder}
          />
        ) : (
          <Binder
            manifest={manifest}
            picked={view?.picked ?? NONE}
            here={here}
            open={open}
            setOpen={setOpen}
            hidden={hidden}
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

      <main style={{ "--zoom": zoom / 100, "--width": `${width}cm` } as React.CSSProperties}>
        <LookContext value={look}>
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
          {isOverview ? (
            <Overview
              manifest={manifest}
              hidden={hidden}
              actions={actions}
              unsaved={(id) => savers.sticky.pending(id)}
              onSticky={(id, text) => savers.sticky.changed(id, () => text)}
              before={left}
              after={right}
            />
          ) : view && isFlow ? (
            <Flow
              key={view.key}
              name={view.picked.join(" ")}
              scenes={view.scenes}
              titles={titles}
              at={view.at}
              focus={view.cursor === "text"}
              query={lit}
              jump={view.cursor === "found" ? query : ""}
              before={left}
              after={right}
              onReady={(e) => (editor.current = e)}
              onChange={(id, html) => savers.text.changed(id, html)}
              onWords={setWords}
              onHere={setHere}
              onOpen={goInOrOut}
            />
          ) : view && alone && node ? (
            // The key gives every document its own editor, and so its own undo:
            // Ctrl+Z can never bring one scene's text into another.
            <Editor
              key={view.key}
              id={alone.id}
              html={alone.html}
              kind={node.kind}
              focus={view.cursor === "text"}
              query={lit}
              jump={view.cursor === "found" ? query : ""}
              before={left}
              after={right}
              onReady={(e) => (editor.current = e)}
              onChange={(html) => savers.text.changed(alone.id, html)}
              onWords={setWords}
              title={
                <TitleBox
                  title={node.title}
                  focus={view.cursor === "title"}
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
              <p className="empty">
                {isProject && manifest.binder.length
                  ? "Everything is hidden. The eyes in the binder bring it back."
                  : "Nothing is open. Ctrl+N makes a new document."}
              </p>
            </>
          )}
          <footer className="status">
            <span className="count">
              {node && `${words.toLocaleString("en")} ${words === 1 ? "word" : "words"}`}
              {isFlow && ` in ${view.scenes.length} documents`}
            </span>
            <span className="said" role="status">
              {said?.text}{" "}
              {said?.again && (
                <button
                  className="link"
                  onClick={() => {
                    said.again!();
                    setSaid(null);
                  }}
                >
                  Ask me next time
                </button>
              )}
            </span>
            <SaveStatus state={saveState} />
            <Zoom zoom={zoom} setZoom={setZoom} zoomBy={zoomBy} />
          </footer>
        </LookContext>
      </main>

      {view && node && showInspector && (
        <Inspector
          id={node.id}
          fresh={view.key}
          synopsis={savers.synopsis.pending(node.id) ?? node.synopsis ?? ""}
          notes={notes?.id === node.id ? notes.text : null}
          onSynopsis={(text) => savers.synopsis.changed(node.id, () => text)}
          onNotes={(text) => {
            savers.notes.changed(node.id, () => text);
            // So it's still there if you hide the inspector and show it again.
            setNotes({ id: node.id, text });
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
      {moreMenu && (
        <Menu
          {...moreMenu}
          onClose={closeMoreMenu}
          items={[
            { label: "Paste options", keys: "Ctrl+Shift+V", run: () => setPasting(true) },
            { label: "Remove emojis", run: dropEmojis },
            null,
            {
              label: showRuler ? "Hide the ruler" : "Show the ruler",
              keys: "Ctrl+Shift+R",
              run: () => setShowRuler(!showRuler),
            },
          ]}
        />
      )}
      {pasting && editor.current && (
        <PasteView editor={editor.current} onClose={() => setPasting(false)} />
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
          hush={!!question.hush}
          onStay={() => setQuestion(null)}
          onGo={(hush) => {
            if (hush) localStorage.setItem(`hush:${question.hush}`, "yes");
            setQuestion(null);
            question.onGo();
          }}
        >
          {question.text.map((t) => (
            <p key={t}>{t}</p>
          ))}
          {question.more && (
            <details>
              <summary>Show more</summary>
              {question.more.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </details>
          )}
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

/** A yes or no that is remembered between visits. */
function useSwitch(name: string, atFirst = true) {
  const [on, setOn] = useState(() => {
    const saved = localStorage.getItem(name);
    return saved ? saved === "yes" : atFirst;
  });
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

const NONE: string[] = [];

const isHushed = (name: string) => localStorage.getItem(`hush:${name}`) === "yes";

/** What was on the page last time, and where in it you were. */
function loadLast(projectId: string): { picked: string[]; at: string | null; flow?: boolean } {
  const saved = localStorage.getItem(`last:${projectId}`);
  if (!saved) return { picked: [], at: null };
  try {
    return JSON.parse(saved);
  } catch {
    // Older versions kept only the id of one document.
    return { picked: [saved], at: saved };
  }
}

/** Which nodes were open last time, or hidden. Only a view, so it isn't kept in the
 * project. */
function loadSet(name: string): ReadonlySet<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(name) ?? "[]"));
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
