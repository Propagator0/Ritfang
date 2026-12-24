import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import * as api from "./api";
import { Modal } from "./Dialog";
import { when } from "./when";

interface Props {
  backups: api.Backups;
  setBackups: (backups: api.Backups) => void;
  /** Save everything first, then make a backup. */
  onBackUp: () => Promise<void>;
  onOpenCopy: (file: string) => Promise<void>;
  onClose: () => void;
}

export function BackupsView({ backups, setBackups, onBackUp, onOpenCopy, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (e) {
      setMessage(String(e));
    }
    setBusy(false);
  }

  async function changeFolder() {
    const folder = await pickFolder({ directory: true, title: "Where should backups go?" });
    if (folder) setBackups(await api.setBackupFolder(folder));
  }

  return (
    <Modal wide onClose={onClose}>
      <h2>Backups</h2>
      <p>
        Ritfang makes one when you open or close the project, and every half hour while you work, if
        anything has changed. The newest 10 are kept, then one a day for a month, then one a month.
      </p>
      {backups.stand_in && (
        <p role="alert">
          The backup folder you chose isn't there right now. Until it's back, backups go in the
          normal place.
        </p>
      )}
      <p className="hint">
        <span className="path">{backups.folder}</span>{" "}
        <button className="link" disabled={busy} onClick={() => run(api.showBackupFolder)}>
          Show
        </button>{" "}
        <button className="link" disabled={busy} onClick={() => run(changeFolder)}>
          Change
        </button>
      </p>
      {message && <p role="alert">{message}</p>}

      <ul className="backups" tabIndex={0}>
        {backups.list.map((b) => (
          <li key={b.file}>
            <span>{when(b.taken)}</span>
            <small>{size(b.bytes)}</small>
            <button className="link" disabled={busy} onClick={() => run(() => onOpenCopy(b.file))}>
              Open a copy
            </button>
          </li>
        ))}
      </ul>

      <div className="row">
        <button className="primary" onClick={onClose}>
          Close
        </button>
        <button disabled={busy} onClick={() => run(onBackUp)}>
          Back up now
        </button>
      </div>
      <p className="hint">
        Opening a copy makes a separate project next to this one. This one stays as it is.
      </p>
    </Modal>
  );
}

function size(bytes: number) {
  return bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} kB` : `${(bytes / 1e6).toFixed(1)} MB`;
}
