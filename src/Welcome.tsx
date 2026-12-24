import { open as pick } from "@tauri-apps/plugin-dialog";
import { type FormEvent, useEffect, useState } from "react";
import logo from "../branding/logo.svg?raw";
import * as api from "./api";

export function Welcome({ onOpen }: { onOpen: (project: api.Project) => void }) {
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [recent, setRecent] = useState<api.Recent[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.defaultLocation().then(setLocation, (e) => setError(String(e)));
    api.recentProjects().then(setRecent, () => {});
  }, []);

  async function enter(project: Promise<api.Project>) {
    setBusy(true);
    setError("");
    try {
      onOpen(await project);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }

  function create(event: FormEvent) {
    event.preventDefault();
    void enter(api.createProject(location, title));
  }

  async function changeLocation() {
    const folder = await pick({ directory: true, title: "Where should the project live?" });
    if (folder) setLocation(folder);
  }

  async function openOther() {
    const folder = await pick({
      directory: true,
      title: "Choose a .ritfang folder",
      defaultPath: location,
    });
    if (folder) void enter(api.openProject(folder));
  }

  async function openBackup() {
    const file = await pick({
      title: "Choose a backup",
      filters: [{ name: "Ritfang backup", extensions: ["zip"] }],
    });
    if (file) void enter(api.restoreBackup(file, location).then(api.openProject));
  }

  return (
    <main className="welcome">
      <h1 aria-label="Ritfang" dangerouslySetInnerHTML={{ __html: logo }} />

      <form onSubmit={create}>
        <label htmlFor="title">New project</label>
        <div className="row">
          <input
            id="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What is it called?"
            autoComplete="off"
            autoFocus
          />
          <button className="primary" disabled={busy || !title.trim() || !location}>
            Create
          </button>
        </div>
        <p className="hint">
          Goes in <span className="path">{location}</span>{" "}
          <button type="button" className="link" onClick={changeLocation}>
            Change
          </button>
        </p>
      </form>

      {error && <p role="alert">{error}</p>}

      <section>
        <h2>Recent projects</h2>
        {recent.length === 0 && <p className="hint">Projects you open will be listed here.</p>}
        <ul>
          {recent.map((r) => (
            <li key={r.folder}>
              <button disabled={busy} onClick={() => enter(api.openProject(r.folder))}>
                <strong>{r.title}</strong>
                <span className="path">{r.folder}</span>
              </button>
            </li>
          ))}
        </ul>
        <button className="link" disabled={busy} onClick={openOther}>
          Open another project
        </button>
        <button className="link" disabled={busy} onClick={openBackup}>
          Open a backup
        </button>
      </section>
    </main>
  );
}
