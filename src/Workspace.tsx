import type { Editor as TipTap } from "@tiptap/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as api from "./api";
import { Autosaver, type SaveState } from "./autosave";
import { BackupsView } from "./BackupsView";
import { Binder, Weights } from "./Binder";
import { Board } from "./Board";
import { paintAll } from "./board";
import type { Spot } from "./carry";
import { writersDay } from "./day";
import { Dialog, Modal } from "./Dialog";
import { Editor, whereYouWere } from "./Editor";
import { removeEmojis } from "./emoji";
import { Flow } from "./Flow";
import { Icon } from "./Icon";
import { Inbox } from "./Inbox";
import { Inspector, useInspectorTab } from "./Inspector";
import { LookContext, useLook } from "./look";
import { center, goToNext } from "./marks";
import type { MenuEntry } from "./Menu";
import { Outline } from "./Outline";
import { Overview } from "./Overview";
import { type Command, Palette } from "./Palette";
import { PasteView } from "./PasteView";
import { Ghost, loadSet, MenuButton, RenameBox, useChoice, useSwitch } from "./Pieces";
import { Rail, type Side } from "./Rail";
import { type SceneText, sceneSpots } from "./scenes";
import { Results, SearchBox } from "./Search";
import type { ShelfActions } from "./shelf";
import { Slip } from "./Slip";
import { Splitter } from "./Splitter";
import { StatusBar, todayText } from "./Status";
import { type Crumb, Top } from "./Top";
import { arrive, type Mode, nextStop, noteAt, NOWHERE, type Stop, type Trail } from "./travel";
import {
  binderRows,
  documentsText,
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
import { Triangle } from "./Triangle";
import { useWords } from "./useWords";
import { isInBook, NO_WEIGHT, wordsText } from "./weigh";

/** Where the cursor goes when a page opens. "stay" leaves it in the binder, and
 * "found" does too, but scrolls to what you searched for. */
type Cursor = "text" | "title" | "stay" | "found";

/** What's on the page: one document, or many as one text. Opening something makes a
 * new one of these, and with it a new editor. */
interface View {
  key: number;
  /** What you picked in the binder. */
  picked: string[];
  /** As text, as cards, as an outline, or the big tree. */
  mode: Mode;
  /** For the text: with everything inside it? */
  flow: boolean;
  /** The documents that belong on the page because of that. None, if it isn't text... */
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

/** The things you can type about a document, each saved by itself. And the number of
 * words you've written today. */
type Part = "text" | "synopsis" | "notes" | "sticky" | "day";

/** Which documents belong on the page. Only text has any: cards and tables are drawn
 * from the binder alone. */
const idsFor = (
  m: api.Manifest,
  { picked, mode, flow }: Pick<View, "picked" | "mode" | "flow">,
  hidden: ReadonlySet<string>,
) => (mode === "write" ? pageFor(m, picked, flow, hidden) : []);

const isShelf = (mode: Mode | undefined) => mode === "cards" || mode === "outline";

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
    day: "saved",
  });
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
  const [tab, setTab] = useInspectorTab();
  const [side, setSide] = useChoice<Side>("side", ["binder", "inbox"]);
  // How things with something inside them open: as cards, as an outline, or as they
  // always did (the project as its overview, and the rest as text).
  const [shelf, setShelf] = useChoice<"cards" | "outline" | "">("shelf", ["", "cards", "outline"]);
  // The places you've been, for back and forward.
  const [trail, setTrail] = useState<Trail>(NOWHERE);
  // Something just made on the cards or in the outline, waiting for its title.
  const [naming, setNaming] = useState<string | null>(null);
  const [focus, setFocus] = useState(false);
  const [palette, setPalette] = useState(false);
  const [slip, setSlip] = useState(false);
  const slipDraft = useRef("");
  // Something was typed that isn't in the binder yet. Whoever else shows it should know.
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // Does picking a document also show everything inside it?
  const [flowOn, setFlowOn] = useSwitch("flow", false);
  // What the eye in the binder leaves out of the long page.
  const [hidden, setHidden] = useState(() => loadSet(`hidden:${projectId}`));
  const [showRuler, setShowRuler] = useSwitch("show-ruler");
  const { zoomBy, ...page } = useLook(projectId);
  const { zoom, width, setZoom, setWidth } = page;
  const look = useMemo(
    () => ({ zoom, width, setZoom, setWidth, ruler: showRuler, focus }),
    [zoom, width, setZoom, setWidth, showRuler, focus],
  );
  // A few words in the status bar about what just happened. They go by themselves.
  const [said, setSaid] = useState<{ text: string; does?: string; run?: () => void } | null>(null);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(null), 8000);
    return () => clearTimeout(timer);
  }, [said]);
  const [pasting, setPasting] = useState(false);
  const [backups, setBackups] = useState<api.Backups | null>(null);
  const [showBackups, setShowBackups] = useState(false);
  const [snapshotsTaken, setSnapshotsTaken] = useState(0);

  const editor = useRef<TipTap | null>(null);

  // Values that are always the newest, for work that finishes later.
  const newest = useRef({ manifest, view, here, open, flowOn, hidden, shelf, trail, focus });
  Object.assign(newest.current, { view, here, open, flowOn, hidden, shelf, trail, focus });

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
      // Here the "document" is a day, and its "text" how many words.
      day: make("day", (day, words) => api.writeDay(day, Number(words))),
    };
  });

  /** Save what has been typed, without disturbing the cursor. */
  const flush = useCallback(async () => {
    const saved = await Promise.all(Object.values(savers).map((s) => s.flush()));
    return saved.every(Boolean);
  }, [savers]);

  const saveDay = useCallback(
    (day: string, words: number) => savers.day.changed(day, () => String(words)),
    [savers],
  );
  const onError = useCallback((e: unknown) => setError(String(e)), []);
  const { counts, touched, weights, days, onCount } = useWords({
    manifest,
    again: snapshotsTaken,
    flush,
    saveDay,
    onError,
  });

  /** A synopsis or a sticky note, typed on a card, in the outline or in the inspector. */
  const onType = useCallback(
    (part: "synopsis" | "sticky", id: string, text: string) => {
      savers[part].changed(id, () => text);
      redraw();
    },
    [savers],
  );
  const unsaved = useCallback(
    (part: "synopsis" | "sticky", id: string) => savers[part].pending(id),
    [savers],
  );

  /** Put everything on disk. False means something couldn't be saved. */
  const settle = useCallback(async () => {
    // Leaving a title box is what saves a new title.
    const box = document.activeElement;
    if (box instanceof HTMLElement && box.matches(".title, .rename, .number")) box.blur();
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
    async (
      picked: string[],
      how: {
        cursor: Cursor;
        at?: string | null;
        flow?: boolean;
        mode?: Mode;
        /** Going back or forward: which place this is on the trail. */
        stop?: number;
      },
    ) => {
      const ticket = ++asked.current;
      const mode = how.mode ?? usualMode(newest.current.manifest, picked, how.flow, newest.current.shelf);
      const flow = mode === "write" && (how.flow ?? (picked[0] === PROJECT || newest.current.flowOn));
      opening.current = true;
      let opened = false;
      try {
        while (!opened) {
          if (!(await settle())) return false;
          const { manifest, hidden } = newest.current;
          const ids = idsFor(manifest, { picked, mode, flow }, hidden);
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
          const isThere =
            mode === "write"
              ? scenes.some((s) => s.id === how.at)
              : isShelf(mode) && !!how.at && isInBinder(manifest, how.at);
          const at = isThere ? how.at! : null;
          const left = noteAt(newest.current.trail, newest.current.here);
          const stop: Stop = { picked, mode, flow, at };
          flushSync(() => {
            if (mode === "write" && (flow || picked[0] !== PROJECT)) setFlowOn(flow);
            setTrail(how.stop === undefined ? arrive(left, stop) : { ...left, now: how.stop });
            setHere(at ?? scenes[0]?.id ?? null);
            setView({ key: ticket, picked, mode, flow, ids, scenes, cursor: how.cursor, at });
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
    if (!picked.length || same(idsFor(manifest, { ...view, picked }, hidden), view.ids)) return;
    const { flow, mode } = view;
    void openPage(picked, { cursor: cursorIsInText() ? "text" : "stay", flow, mode });
  }, [manifest, view, hidden, lookAgain, openPage]);

  // On the cards and in the outline nothing is open, so nothing needs to be opened again.
  // But what you had chosen there may be gone.
  useEffect(() => {
    if (isShelf(view?.mode) && here && !isInBinder(manifest, here)) setHere(null);
  }, [manifest, view, here]);

  // Come back to the same place next time.
  useEffect(() => {
    if (!view) return;
    const { picked, flow, mode } = view;
    localStorage.setItem(`last:${projectId}`, JSON.stringify({ picked, at: here, flow, mode }));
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

  const actions: ShelfActions = useMemo(
    () => ({
      pick: (ids) => void openPage(ids, { cursor: "stay" }),
      open: (id) => void openPage([id], { cursor: "text", at: id, mode: "write" }),
      write: () => editor.current?.view.focus(),
      async add(place) {
        let id = "";
        const added = await change(async () => {
          const [newId, next] = await api.addDocument("Untitled", place);
          id = newId;
          return next;
        });
        if (added) await openPage([id], { cursor: "title", mode: "write" });
      },
      async addHere(place) {
        let id = "";
        const added = await change(async () => {
          const [newId, next] = await api.addDocument("Untitled", place);
          id = newId;
          return next;
        });
        if (!added) return;
        setHere(id);
        setNaming(id);
      },
      rename: (id, title) =>
        void change(() => (id === PROJECT ? api.renameProject(title) : api.renameDocument(id, title))),
      move: (ids, to) =>
        void change(async (m) => {
          const place = typeof to === "function" ? to(m) : to;
          if (!place) return null;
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
      goal: (ids, goal) => void change(() => api.setGoal(ids, goal)),
      bigGoals: (book, day) => void change(() => api.setBigGoals(book, day)),
      nameColor: (color, name) => void change(() => api.nameColor(color, name)),
      dropped(ids, spot) {
        if (spot.trash) actions.trash(ids);
        else if (spot.place) actions.move(ids, spot.place);
        else if (spot.mark && "color" in spot.mark) actions.color(ids, spot.mark.color, false);
        else if (spot.mark) actions.status(ids, spot.mark.status);
      },
      hide: (ids, isHidden) =>
        setHidden((before) => {
          const next = new Set(before);
          for (const id of ids) isHidden ? next.add(id) : next.delete(id);
          localStorage.setItem(`hidden:${projectId}`, JSON.stringify([...next]));
          return next;
        }),
      read: () => void openPage([PROJECT], { cursor: "text", flow: true, mode: "write" }),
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
              const { view } = newest.current;
              // On the cards you see what became of it right there.
              if (view && isShelf(view.mode) && !view.picked.includes(first)) setHere(first);
              else await openPage([first], { cursor: "stay", mode: "write" });
              if (!isHushed("merge")) return;
              // Nobody asked, so say what happened, and offer the question back.
              setSaid({
                text: `Merged into “${node.title}”. ${others} in the trash.`,
                does: "Ask me next time",
                run: () => localStorage.removeItem("hush:merge"),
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
        const { picked, flow, mode } = view;
        // The cards show no text, so there's nothing there to open again.
        if (mode === "write") await openPage(picked, { cursor: "text", at: here, flow, mode });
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

  /** The switch at the top: look at the same thing in another way. */
  const showAs = useCallback(
    (mode: Mode): Promise<boolean> => {
      const { manifest, view, here } = newest.current;
      if (!view || mode === view.mode) return Promise.resolve(false);
      if (mode === "overview") {
        setShelf("");
        return openPage([PROJECT], { cursor: "stay", mode });
      }
      if (mode === "write") {
        // The card you had chosen, or else all of it as one text. Only that second one
        // says something about how you like to look at things with others inside them.
        if (isShelf(view.mode) && here) return openPage([here], { cursor: "text", at: here, mode });
        setShelf("");
        return openPage(view.picked, { cursor: "text", mode });
      }
      setShelf(mode);
      if (view.mode !== "write") return openPage(view.picked, { cursor: "stay", mode, at: here });
      // From one scene, that's the cards of whatever it's in, with this one chosen.
      const [first, ...others] = view.picked;
      const path = first ? pathTo(manifest.binder, first) : [];
      const holds = first === PROJECT || others.length > 0 || !!path.at(-1)?.children?.length;
      const picked = holds ? view.picked : [path.at(-2)?.id ?? PROJECT];
      return openPage(picked, { cursor: "stay", mode, at: here });
    },
    [openPage, setShelf],
  );

  /** Back or forward, to where you've been. */
  const isStillThere = (stop: Stop) =>
    stop.picked.length > 0 && stillThere(newest.current.manifest, stop.picked).length === stop.picked.length;
  const travel = useCallback(
    (step: 1 | -1) => {
      const { trail } = newest.current;
      const stop = nextStop(trail, step, isStillThere);
      if (stop < 0) return;
      const { picked, mode, flow, at } = trail.stops[stop]!;
      void openPage(picked, { cursor: cursorIsInText() ? "text" : "stay", mode, flow, at, stop });
    },
    [openPage],
  );

  // Focus takes the whole screen, and gives it back unless you had it already.
  const wasFull = useRef(false);
  const goFocus = useCallback(
    async (on: boolean) => {
      const window = getCurrentWindow();
      if (on) {
        if (newest.current.view?.mode !== "write" && !(await showAs("write"))) return;
        wasFull.current = await window.isFullscreen().catch(() => false);
      }
      flushSync(() => setFocus(on));
      if (!wasFull.current) await window.setFullscreen(on).catch(() => {});
      editor.current?.view.focus();
    },
    [showAs],
  );

  // A stray thought. Afterwards you're back exactly where you were.
  const beforeSlip = useRef<Element | null>(null);
  const openSlip = useCallback(() => {
    beforeSlip.current = document.activeElement;
    setSlip(true);
  }, []);
  const closeSlip = useCallback(() => {
    flushSync(() => setSlip(false));
    const back = beforeSlip.current;
    if (back?.matches(".page")) editor.current?.view.focus();
    else if (back instanceof HTMLElement && back.isConnected) back.focus();
  }, []);
  const keepThought = useCallback(
    (text: string) => {
      slipDraft.current = "";
      closeSlip();
      if (!text.trim()) return;
      void change(() => api.addThought(text)).then((ok) => {
        // Couldn't be saved. The error says why, and the words are still on the slip.
        if (!ok) slipDraft.current = text;
        else setSaid({ text: "In the inbox." });
      });
    },
    [change, closeSlip],
  );

  /** Make a document of a thought. */
  const plant = useCallback(
    async (thought: api.Thought, spot: Spot | null) => {
      const { view } = newest.current;
      const onShelf = isShelf(view?.mode);
      const around = onShelf && view!.picked.length === 1 && view!.picked[0] !== PROJECT ? view!.picked[0]! : null;
      const place = spot?.place ?? (around ? { inside: around } : "end");
      let id = "";
      const planted = await change(async () => {
        const [newId, next] = await api.plantThought(thought.id, place);
        id = newId;
        return next;
      });
      if (!planted) return;
      if (spot?.mark) actions.dropped([id], spot);
      if (typeof place === "object" && "inside" in place) setOpen(place.inside, true);
      if (!onShelf) return void openPage([id], { cursor: "title", mode: "write" });
      setHere(id);
      setNaming(id);
    },
    [actions, change, openPage, setOpen],
  );

  /**
   * Ctrl+1: out, to everything around this document as one text, or in, to only this
   * one. The cursor stays at the same word.
   */
  const lastFlow = useRef<string[]>([]);
  const goInOrOut = useCallback(
    (into?: string) => {
      const { manifest, view, here, hidden } = newest.current;
      // From anything that isn't text there's only one way: into the text of it.
      if (view && view.mode !== "write") return void showAs("write");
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
    [openPage, showAs],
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
    else void openPage([id], { cursor: "found", at: id, mode: "write" });
  }

  const goSearch = useCallback(
    (words?: string) => {
      setShowBinder(true);
      setSide("binder");
      if (words) setQuery(words);
      requestAnimationFrame(() => {
        const box = document.getElementById("search") as HTMLInputElement | null;
        box?.focus();
        box?.select();
      });
    },
    [setShowBinder, setSide],
  );

  const toBinder = () => {
    setQuery("");
    // The tree comes back on the next redraw.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(".row-item[tabindex='0']")?.focus(),
    );
  };

  // Open where you left off.
  useEffect(() => {
    const { picked, at, flow, mode } = loadLast(projectId);
    const start = stillThere(project.manifest, picked);
    const first = project.manifest.binder[0]?.id;
    if (start.length) void openPage(start, { cursor: "text", at, flow, mode });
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
      if (view && isShelf(view.mode)) {
        const last = view.picked.at(-1)!;
        if (here) return actions.addHere(inside ? { inside: here } : { after: here });
        if (view.picked.length > 1) return actions.addHere({ after: last });
        return actions.addHere(last === PROJECT ? "end" : { inside: last });
      }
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
      // While a question is on the screen, the keys are for that.
      if (document.querySelector("dialog[open]")) return;
      const { focus } = newest.current;
      if (event.key === "F9" || event.key === "F10" || event.key === "F11") {
        if (event.key === "F11") void goFocus(!focus);
        else if (!focus) (event.key === "F9" ? setShowBinder : setShowInspector)((on) => !on);
        return handled(event);
      }
      if (event.key === "Escape" && focus && !document.querySelector(".slip, .menu")) {
        void goFocus(false);
        return handled(event);
      }
      if (event.altKey && !event.ctrlKey && !event.shiftKey) {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        travel(event.key === "ArrowLeft" ? -1 : 1);
        return handled(event);
      }

      if (!event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      const views: Record<string, Mode> = { "2": "cards", "3": "outline", "4": "overview" };
      if (key === "n") addNearCurrent(event.shiftKey);
      else if (key === "1" && !event.shiftKey) goInOrOut();
      else if (views[key] && !event.shiftKey) {
        if (focus) void goFocus(false);
        void showAs(views[key]);
      } else if (key === "p" && !event.shiftKey) setPalette(true);
      else if (key === " ") {
        if (!document.querySelector(".slip")) openSlip();
      }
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
        if (focus) void goFocus(false);
        goSearch();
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
    goFocus,
    goInOrOut,
    goSearch,
    openSlip,
    setShowBinder,
    setShowRuler,
    setZoom,
    settle,
    showAs,
    takeSnapshot,
    travel,
    zoomBy,
  ]);

  const node = here ? findNode(manifest, here) : undefined;
  const trashed = node ? isTrashed(manifest, node.id) : false;
  const mode = view?.mode ?? null;
  const isText = mode === "write";
  const isProject = view?.picked[0] === PROJECT;
  const isFlow = isText && view!.ids.length > 1;
  const alone = isText && !isFlow ? view!.scenes[0] : undefined;
  const color = useMemo(
    () => (here ? paintAll(manifest, hidden).get(here)?.color : undefined),
    [manifest, hidden, here],
  );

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
  const today = writersDay(new Date());
  const written = days[today] ?? 0;
  const dayGoal = manifest.day_goal ?? null;
  const book = weights.get(PROJECT) ?? NO_WEIGHT;

  // Where you are, from the project down.
  const crumbs: Crumb[] = useMemo(() => {
    const all: Crumb[] = [{ id: PROJECT, title: manifest.title }];
    if (!view || view.mode === "overview") return all;
    const id = view.mode === "write" ? here : view.picked.length === 1 ? view.picked[0]! : null;
    if (!id) {
      if (view.picked.length > 1) all.push({ id: "several", title: `${view.picked.length} documents` });
    } else if (id !== PROJECT) {
      const path = pathTo(manifest.binder, id);
      const from = path.length ? path : [{ id: TRASH, title: "Trash" }, findNode(manifest, id)];
      all.push(...from.flatMap((n) => (n ? [{ id: n.id, title: n.title }] : [])));
    }
    return all;
  }, [manifest, view, here]);

  /** The words at the bottom about what you're looking at. */
  function about(): string[] {
    const total = `${wordsText(book.words)} in the book`;
    if (!view) return [];
    if (isText) {
      if (!node) return [];
      const sum = view.ids.reduce((n, id) => n + (counts.get(id) ?? 0), 0);
      const here = isFlow ? `${wordsText(sum)} in ${view.scenes.length} documents` : wordsText(sum);
      return isBookNode ? [here, total] : [here];
    }
    const shown = isProject || view.picked.length > 1 ? null : view.picked[0]!;
    const inside = shown ? (findNode(manifest, shown)?.children ?? []) : manifest.binder;
    const what = documentsText(inside);
    if (view.picked.length > 1) return [`${view.picked.length} picked`, total];
    return shown ? [what, wordsText(weights.get(shown)?.words ?? 0), total] : [what, total];
  }
  const isBookNode = !!node && isInBook(node.kind) && !trashed;

  const nothingAround = !isFlow && (trashed || manifest.binder.flatMap(idsIn).length < 2);
  const afterTools = (
    <>
      <button
        className="icon"
        title={isFlow ? "Only this document (Ctrl+1)" : "Everything around it as one text (Ctrl+1)"}
        aria-pressed={isFlow}
        disabled={!node || nothingAround}
        onClick={() => {
          // Clicking the button took the cursor out of the text. Give it back first.
          editor.current?.view.focus();
          goInOrOut();
        }}
      >
        <Icon name="flow" />
      </button>
      <MenuButton
        className="icon"
        title="More"
        items={() => [
          { label: "Paste options", keys: "Ctrl+Shift+V", run: () => setPasting(true) },
          { label: "Remove emojis", run: dropEmojis },
          null,
          { label: "Ruler", keys: "Ctrl+Shift+R", on: showRuler, run: () => setShowRuler(!showRuler) },
        ]}
      >
        <Icon name="more" />
      </MenuButton>
      <button className="icon" title="Focus: only the words (F11)" onClick={() => void goFocus(true)}>
        <Icon name="focus" />
      </button>
    </>
  );

  // Everything in the binder with something inside it, to open or close it all at once.
  const holders = manifest.binder.flatMap(function find(n: api.Node): string[] {
    return n.children?.length ? [n.id, ...n.children.flatMap(find)] : [];
  });
  const allShut = !holders.some((id) => open.has(id));

  const goalsPanel = () => {
    setTab("progress");
    setShowInspector(!(showInspector && tab === "progress"));
  };
  const toggleSide = (next: Side) => {
    setShowBinder(!(showBinder && side === next));
    setSide(next);
  };
  const [renamingProject, setRenamingProject] = useState(false);
  const projectMenu = (): MenuEntry[] => [
    { label: "Rename this project", run: () => setRenamingProject(true) },
    { label: "Goals and progress", run: () => (setTab("progress"), setShowInspector(true)) },
    { label: "Show the files", run: () => void api.showProjectFolder().catch(onError) },
    { label: "Backups", run: () => setShowBackups(true) },
    null,
    { label: "New or other project", run: () => void leave(onClose) },
    { label: "Close project", run: () => void leave(onClose) },
  ];

  const commands = (): Command[] => [
    { name: "Write", icon: "pen", keys: "Ctrl+1", run: () => void showAs("write") },
    { name: "Cards", icon: "cards", keys: "Ctrl+2", run: () => void showAs("cards") },
    { name: "Outline", icon: "table", keys: "Ctrl+3", run: () => void showAs("outline") },
    { name: "Overview", icon: "tree", keys: "Ctrl+4", run: () => void showAs("overview") },
    { name: "Read the whole book as one text", icon: "flow", run: actions.read },
    { name: "Focus: only the words", icon: "focus", keys: "F11", run: () => void goFocus(true) },
    { name: "New document", icon: "plus", keys: "Ctrl+N", run: () => addNearCurrent(false) },
    { name: "New document inside this one", icon: "plus", keys: "Ctrl+Shift+N", run: () => addNearCurrent(true) },
    { name: "Stray thought", icon: "sticky", keys: "Ctrl+Space", run: openSlip },
    { name: "Show the inbox", icon: "inbox", run: () => (setShowBinder(true), setSide("inbox")) },
    { name: "Goals and progress", icon: "check", run: () => (setTab("progress"), setShowInspector(true)) },
    { name: "Take a snapshot", icon: "camera", keys: "Ctrl+Shift+S", run: () => void takeSnapshot("") },
    { name: "Backups", icon: "shield", run: () => setShowBackups(true) },
    { name: "Search the project", icon: "search", keys: "Ctrl+F", run: () => goSearch() },
    ...(isText
      ? ([
          { name: "Paste options", icon: "page", keys: "Ctrl+Shift+V", run: () => setPasting(true) },
          { name: "Remove emojis", icon: "none", run: dropEmojis },
          {
            name: showRuler ? "Hide the ruler" : "Show the ruler",
            icon: "rule",
            keys: "Ctrl+Shift+R",
            run: () => setShowRuler(!showRuler),
          },
        ] satisfies Command[])
      : []),
    { name: showBinder ? "Hide the binder" : "Show the binder", icon: "left", keys: "F9", run: () => setShowBinder(!showBinder) },
    { name: showInspector ? "Hide the inspector" : "Show the inspector", icon: "right", keys: "F10", run: () => setShowInspector(!showInspector) },
    { name: "Light or dark", icon: "contrast", run: switchTheme },
    { name: "Show the project's files", icon: "folder", run: () => void api.showProjectFolder().catch(onError) },
    { name: "Rename the project", icon: "book", run: () => setRenamingProject(true) },
    { name: "Close the project", icon: "close", run: () => void leave(onClose) },
  ];
  // Documents you've been at, newest first, without the one you're at now.
  const recent = [
    ...new Set(trail.stops.flatMap((s) => s.at ?? (s.picked.length === 1 ? s.picked : [])).reverse()),
  ].filter((id) => id !== here && id !== PROJECT);

  const main = useRef<HTMLElement>(null);
  const room = useRoom(main);
  const canGo = (step: 1 | -1) => (nextStop(trail, step, isStillThere) < 0 ? null : () => travel(step));

  const shelfProps = {
    manifest,
    picked: view?.picked ?? NONE,
    hidden,
    weights,
    touched,
    here,
    setHere,
    naming,
    setNaming,
    actions,
    unsaved,
    onType,
    onNew: () => addNearCurrent(false),
  };

  return (
    <div className="workspace" data-focus={focus || undefined}>
      <Rail
        side={showBinder ? side : null}
        onSide={toggleSide}
        thoughts={manifest.inbox?.length ?? 0}
        project={projectMenu}
        onBackups={backups ? () => setShowBackups(true) : null}
        onTheme={switchTheme}
      />

      <aside className="binder" aria-label={side === "inbox" ? "Inbox" : "Binder"} hidden={!showBinder}>
        <header>
          <h1>{side === "inbox" ? "Inbox" : "Binder"}</h1>
          {side === "inbox" ? (
            <button className="icon" title="Write down a stray thought (Ctrl+Space)" onClick={openSlip}>
              <Icon name="plus" />
            </button>
          ) : (
            <>
              <MenuButton
                className="icon"
                title="New"
                items={() => [
                  { label: "New document", keys: "Ctrl+N", run: () => addNearCurrent(false) },
                  { label: "New document inside", keys: "Ctrl+Shift+N", run: () => addNearCurrent(true) },
                ]}
              >
                <Icon name="plus" />
              </MenuButton>
              <button
                className="icon"
                title={allShut ? "Open everything" : "Close everything"}
                disabled={!holders.length}
                onClick={() => setOpen(holders, allShut)}
              >
                <Icon name="foldAll" />
              </button>
            </>
          )}
        </header>
        {side === "inbox" ? (
          <Inbox
            manifest={manifest}
            onWrite={openSlip}
            onEdit={(id, text) => void change(() => api.editThought(id, text))}
            onDrop={(thought) =>
              void change(() => api.dropThought(thought.id)).then((ok) => {
                if (!ok) return;
                setSaid({
                  text: "Thrown away.",
                  does: "Bring it back",
                  run: () => void change(() => api.addThought(thought.text, thought.at)),
                });
              })
            }
            onPlant={(thought, spot) => void plant(thought, spot)}
          />
        ) : (
          <>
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
              <Weights value={weights}>
                <Binder
                  manifest={manifest}
                  picked={view?.picked ?? NONE}
                  here={here}
                  open={open}
                  setOpen={setOpen}
                  hidden={hidden}
                  actions={actions}
                />
              </Weights>
            )}
          </>
        )}
        <Splitter />
      </aside>

      <main
        ref={main}
        data-room={room === "tiny" ? "little" : room}
        data-tiny={room === "tiny" || undefined}
        style={{ "--zoom": zoom / 100, "--width": `${width}cm` } as React.CSSProperties}
      >
        <LookContext value={look}>
          <Top
            mode={mode}
            onMode={(next) => {
              // On "Write" already? Then it's the way in and out, like Ctrl+1.
              if (next !== mode) void showAs(next);
              else editor.current?.view.focus();
            }}
            crumbs={crumbs}
            onCrumb={(id) => id !== TRASH && actions.pick([id])}
            onBack={canGo(-1)}
            onForward={canGo(1)}
            binder={showBinder}
            onBinder={() => setShowBinder(!showBinder)}
            inspector={showInspector}
            onInspector={() => setShowInspector(!showInspector)}
            onPalette={() => setPalette(true)}
          />
          <div className="sheet" data-mode={mode ?? undefined}>
            {error && (
              <p className="notice" role="alert">
                {error}{" "}
                <button className="link" onClick={() => setError("")}>
                  Dismiss
                </button>
              </p>
            )}
            {node && trashed && isText && (
              <p className="notice">
                This is in the trash.{" "}
                <button className="link" onClick={() => actions.putBack(node.id)}>
                  Put it back
                </button>
              </p>
            )}
            {view && mode === "cards" ? (
              <Board key={view.picked.join()} {...shelfProps} />
            ) : view && mode === "outline" ? (
              <Outline key={view.picked.join()} {...shelfProps} />
            ) : mode === "overview" ? (
              <Overview
                manifest={manifest}
                hidden={hidden}
                actions={actions}
                unsaved={(id) => savers.sticky.pending(id)}
                onSticky={(id, text) => onType("sticky", id, text)}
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
                after={afterTools}
                onReady={(e) => (editor.current = e)}
                onChange={(id, html) => savers.text.changed(id, html)}
                onCount={onCount}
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
                after={afterTools}
                onReady={(e) => (editor.current = e)}
                onChange={(html) => savers.text.changed(alone.id, html)}
                onCount={onCount}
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
              <p className="empty">
                {isProject && manifest.binder.length
                  ? "Everything is hidden. The eyes in the binder bring it back."
                  : "Nothing is open. Ctrl+N makes a new document."}
              </p>
            )}
            <StatusBar
              today={written}
              dayGoal={dayGoal}
              here={about()}
              onProgress={goalsPanel}
              said={said}
              onSaid={() => setSaid(null)}
              state={saveState}
              zoom={zoom}
              setZoom={setZoom}
              zoomBy={zoomBy}
            />
          </div>
        </LookContext>
      </main>

      {showInspector && (
        <Inspector
          tab={tab}
          setTab={setTab}
          one={
            view && node
              ? {
                  manifest,
                  node,
                  color,
                  weight: weights.get(node.id) ?? NO_WEIGHT,
                  fresh: view.key,
                  synopsis: unsaved("synopsis", node.id) ?? node.synopsis ?? "",
                  sticky: unsaved("sticky", node.id) ?? node.sticky ?? "",
                  notes: notes?.id === node.id ? notes.text : null,
                  actions,
                  onSynopsis: (text) => onType("synopsis", node.id, text),
                  onSticky: (text) => onType("sticky", node.id, text),
                  onNotes: (text) => {
                    savers.notes.changed(node.id, () => text);
                    // So it's still there if you hide the inspector and show it again.
                    setNotes({ id: node.id, text });
                  },
                  taken: snapshotsTaken,
                  onTake: takeSnapshot,
                  readNow,
                  onRestore: restoreSnapshot,
                  onError,
                }
              : null
          }
          progress={{ manifest, book, counts, days, today, onGoals: actions.bigGoals }}
        />
      )}

      {focus && (
        <aside className="focus-foot" aria-label="Focus">
          <h1 className="unseen">{node?.title}</h1>
          <button onClick={() => void goFocus(false)}>Esc, back to the desk</button>
          <p>
            <Triangle share={dayGoal ? written / dayGoal : 0} size={42} />
            {todayText(written, dayGoal)}
          </p>
          <button onClick={openSlip}>Ctrl+Space, a stray thought</button>
        </aside>
      )}
      {slip && (
        <Slip
          draft={slipDraft.current}
          onDraft={(text) => (slipDraft.current = text)}
          onKeep={keepThought}
          onClose={closeSlip}
        />
      )}
      <Ghost />

      {palette && (
        <Palette
          manifest={manifest}
          recent={recent}
          commands={commands()}
          onOpen={(id) => actions.open(id)}
          onSearch={goSearch}
          onClose={() => setPalette(false)}
        />
      )}
      {renamingProject && (
        <Modal onClose={() => setRenamingProject(false)}>
          <h2>What is this project called?</h2>
          <p className="row">
            <RenameBox
              title={manifest.title}
              label="Name of the project"
              onDone={(title) => {
                setRenamingProject(false);
                if (title && title !== manifest.title) actions.rename(PROJECT, title);
              }}
              onKey={() => {}}
            />
          </p>
          <p className="hint">Its folder keeps the old name, so nothing that points to it breaks.</p>
        </Modal>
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

const NONE: string[] = [];

/** How something opens when you pick it and don't say how. */
function usualMode(
  m: api.Manifest,
  picked: string[],
  flow: boolean | undefined,
  shelf: "cards" | "outline" | "",
): Mode {
  const [first] = picked;
  if (flow !== undefined) return flow || first !== PROJECT ? "write" : "overview";
  if (first === PROJECT) return shelf || "overview";
  const holds = picked.length === 1 && isInBinder(m, first!) && !!findNode(m, first!)?.children?.length;
  return shelf && holds ? shelf : "write";
}

/** How much room there is in the middle. With both panels open, or half a screen, some
 * things have to give way. */
type Room = "tiny" | "little" | "some" | "plenty";
function useRoom(of: React.RefObject<HTMLElement | null>): Room {
  const [room, setRoom] = useState<Room>("plenty");
  useLayoutEffect(() => {
    const look = () => {
      const { width } = of.current!.getBoundingClientRect();
      setRoom(width < 400 ? "tiny" : width < 640 ? "little" : width < 940 ? "some" : "plenty");
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(of.current!);
    return () => watch.disconnect();
  }, [of]);
  return room;
}

const isHushed = (name: string) => localStorage.getItem(`hush:${name}`) === "yes";

/** What was on the page last time, and where in it you were. */
function loadLast(projectId: string): Partial<Stop> & Pick<Stop, "picked"> {
  const saved = localStorage.getItem(`last:${projectId}`);
  if (!saved) return { picked: [] };
  try {
    return JSON.parse(saved);
  } catch {
    // Older versions kept only the id of one document.
    return { picked: [saved], at: saved };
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
