import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "./api";
import { Autosaver, type SaveState } from "./autosave";
import { Editor } from "./Editor";
import { Icon } from "./Icon";

interface OpenDocument {
  id: string;
  html: string;
  /** Just made: start in the title instead of the text. */
  fresh: boolean;
}

export function Workspace({ project, onClose }: { project: api.Project; onClose: () => void }) {
  const [manifest, setManifest] = useState(project.manifest);
  const [current, setCurrent] = useState<OpenDocument | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [words, setWords] = useState(0);
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState<null | (() => void)>(null);

  const [saver] = useState(() => new Autosaver(api.writeDocument, setSaveState));
  const titleInput = useRef<HTMLInputElement>(null);
  // Title changes are saved when you leave the title box. Before going anywhere
  // else we wait for this.
  const renaming = useRef<Promise<void>>(Promise.resolve());

  /** Put everything on disk. False means something couldn't be saved. */
  const settle = useCallback(async () => {
    titleInput.current?.blur();
    await renaming.current;
    return saver.flush();
  }, [saver]);

  const show = useCallback(
    async (id: string, fresh = false) => {
      setError("");
      try {
        // Load the new one before letting go of the old one, so a failure
        // leaves you where you were.
        const html = await api.readDocument(id);
        if (!(await settle())) return;
        setCurrent({ id, html, fresh });
        localStorage.setItem(`last:${project.manifest.id}`, id);
      } catch (e) {
        setError(String(e));
      }
    },
    [project, settle],
  );

  const add = useCallback(async () => {
    setError("");
    try {
      const [id, next] = await api.addDocument("Untitled");
      setManifest(next);
      await show(id, true);
    } catch (e) {
      setError(String(e));
    }
  }, [show]);

  function rename(id: string, title: string) {
    renaming.current = api.renameDocument(id, title).then(setManifest, (e) => {
      setError(String(e));
    });
  }

  /** Save, then do something final. If saving fails, ask first. */
  const leave = useCallback(
    async (go: () => void) => {
      if (await settle()) go();
      else setLeaving(() => go);
    },
    [settle],
  );

  // Open where you left off.
  useEffect(() => {
    const last = localStorage.getItem(`last:${project.manifest.id}`);
    const { binder } = project.manifest;
    const start = binder.find((n) => n.id === last) ?? binder[0];
    if (start) void show(start.id);
  }, [project, show]);

  useEffect(() => {
    if (!current?.fresh) return;
    titleInput.current?.focus();
    titleInput.current?.select();
  }, [current]);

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

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key !== "s" && key !== "n") return;
      event.preventDefault();
      void (key === "s" ? settle() : add());
    }
    window.addEventListener("keydown", onKey);
    // Clicking over to another window is a good moment to save.
    const onBlur = () => void saver.flush();
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [add, saver, settle]);

  const node = manifest.binder.find((n) => n.id === current?.id);

  return (
    <div className="workspace">
      <nav className="binder" aria-label="Binder">
        <header>
          <h1 title={project.folder}>{manifest.title}</h1>
          <button className="icon" title="New document (Ctrl+N)" onClick={add}>
            <Icon name="plus" />
          </button>
        </header>
        <ul>
          {manifest.binder.map((n) => (
            <li key={n.id}>
              <button
                aria-current={n.id === current?.id ? "page" : undefined}
                onClick={() => n.id !== current?.id && show(n.id)}
              >
                <Icon name="page" />
                <span>{n.title}</span>
              </button>
            </li>
          ))}
        </ul>
        <footer>
          <button className="link" onClick={() => leave(onClose)}>
            Close project
          </button>
          <button className="icon" title="Light or dark" onClick={switchTheme}>
            <Icon name="contrast" />
          </button>
        </footer>
      </nav>

      <main>
        {error && (
          <p role="alert">
            {error}{" "}
            <button className="link" onClick={() => setError("")}>
              Dismiss
            </button>
          </p>
        )}
        {current && node && (
          // The key gives every document its own editor, and so its own undo:
          // Ctrl+Z can never bring one scene's text into another.
          <Editor
            key={current.id}
            html={current.html}
            autofocus={!current.fresh}
            onChange={(html) => saver.changed(current.id, html)}
            onWords={setWords}
            title={
              <input
                ref={titleInput}
                className="title"
                aria-label="Document title"
                defaultValue={node.title}
                onBlur={(e) => {
                  const title = e.target.value.trim() || "Untitled";
                  e.target.value = title;
                  if (title !== node.title) rename(node.id, title);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault(); // or the Enter would also land in the text
                  document.querySelector<HTMLElement>(".page")?.focus();
                }}
              />
            }
          />
        )}
        <footer className="status">
          <span>
            {words.toLocaleString("en")} {words === 1 ? "word" : "words"}
          </span>
          <SaveStatus state={saveState} />
        </footer>
      </main>

      {leaving && (
        <dialog ref={(d) => void (d && !d.open && d.showModal())} onClose={() => setLeaving(null)}>
          <h2>Your last changes are not saved</h2>
          <p>{typeof saveState === "object" ? saveState.error : "The file could not be written."}</p>
          <p>If you leave now, whatever you typed since the last save is lost.</p>
          <div className="row">
            <button className="primary" autoFocus onClick={() => setLeaving(null)}>
              Stay
            </button>
            <button onClick={leaving}>Leave without saving</button>
          </div>
        </dialog>
      )}
    </div>
  );
}

function SaveStatus({ state }: { state: SaveState }) {
  if (typeof state === "object") {
    return (
      <strong role="alert" title={state.error}>
        Not saved, trying again
      </strong>
    );
  }
  const text = { saved: "Saved", unsaved: "Not saved yet", saving: "Saving" }[state];
  return <span data-save={state}>{text}</span>;
}

function switchTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme
    ? root.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  localStorage.setItem("theme", root.dataset.theme);
}
