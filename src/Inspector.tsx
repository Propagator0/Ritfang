import { useEffect, useRef, useState } from "react";
import * as api from "./api";
import { Icon } from "./Icon";
import {
  colorChoices,
  colorName,
  iconOf,
  kindChoices,
  kindName,
  type LabelActions,
  statusChoices,
  StatusMark,
  statusName,
} from "./labels";
import { Bar, MenuButton, NumberBox, useChoice } from "./Pieces";
import { Progress, type ProgressProps } from "./Progress";
import { SnapshotView } from "./SnapshotView";
import { many, share, type Weight, wordsText } from "./weigh";
import { when } from "./when";

export type InspectorTab = "details" | "notes" | "history" | "progress";
const TABS: [InspectorTab, string][] = [
  ["details", "Details"],
  ["notes", "Notes"],
  ["history", "History"],
  ["progress", "Progress"],
];

export const useInspectorTab = () =>
  useChoice<InspectorTab>("inspector-tab", ["details", "notes", "history", "progress"]);

interface AboutOne {
  manifest: api.Manifest;
  node: api.Node;
  /** Its own color, or one from what it's inside. */
  color: api.Color | undefined;
  weight: Weight;
  synopsis: string;
  sticky: string;
  /** null while they are being read. */
  notes: string | null;
  /** Changes whenever the texts here come from the disk again. */
  fresh: number;
  actions: LabelActions & { goal: (ids: string[], goal: number | null) => void };
  onSynopsis: (text: string) => void;
  onSticky: (text: string) => void;
  onNotes: (text: string) => void;
  /** Goes up when a snapshot is taken from somewhere else. */
  taken: number;
  onTake: (label: string) => Promise<unknown>;
  /** The text as it is now, for comparing. */
  readNow: () => Promise<string>;
  onRestore: (key: string) => void;
  onError: (error: unknown) => void;
}

interface Props {
  tab: InspectorTab;
  setTab: (tab: InspectorTab) => void;
  /** The document it's about. Without one, there's still the book. */
  one: AboutOne | null;
  progress: ProgressProps;
}

/** The panel on the right: everything about a document that isn't its text. */
export function Inspector({ tab, setTab, one, progress }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const shown = one ? tab : "progress";
  return (
    <aside className="inspector" aria-label="Inspector">
      <div
        className="tabs"
        role="tablist"
        aria-label="Inspector"
        ref={list}
        onKeyDown={(e) => {
          const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!step) return;
          const all = [...list.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
          const at = all.indexOf(document.activeElement as HTMLElement);
          const next = all.at((at + step) % all.length);
          next?.focus();
          next?.click();
          e.preventDefault();
        }}
      >
        {TABS.map(([name, label]) => (
          <button
            key={name}
            role="tab"
            id={`tab-${name}`}
            aria-selected={shown === name}
            aria-controls="tab-panel"
            tabIndex={shown === name ? 0 : -1}
            disabled={!one && name !== "progress"}
            onClick={() => setTab(name)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="tab-panel" id="tab-panel" role="tabpanel" aria-labelledby={`tab-${shown}`}>
        {shown === "progress" ? (
          <Progress {...progress} />
        ) : shown === "details" ? (
          <Details key={one!.node.id} {...one!} />
        ) : shown === "notes" ? (
          <Notes {...one!} />
        ) : (
          <Snapshots key={one!.node.id} {...one!} />
        )}
      </div>
    </aside>
  );
}

function Details(props: AboutOne) {
  const { manifest, node, color, weight, actions } = props;
  const ids = [node.id];
  const inside = !!node.children?.length;
  return (
    <>
      <div className="synopsis-card" data-color={color}>
        <label htmlFor="synopsis">Synopsis</label>
        <Lines
          id="synopsis"
          text={props.synopsis}
          placeholder="What happens here, in a line or two"
          onChange={props.onSynopsis}
        />
      </div>

      <dl className="fields">
        <Field name="Status">
          <MenuButton
            className="cell"
            title="Change the status"
            label={`Status: ${statusName(node.status)}`}
            items={() => [statusChoices(manifest, ids, actions)]}
          >
            {node.status ? <StatusMark status={node.status} /> : <i className="no-status" />}
            <span>{statusName(node.status)}</span>
          </MenuButton>
        </Field>
        <Field name="Color">
          <MenuButton
            className="cell"
            title="Change the color"
            label={`Color: ${color ? colorName(manifest, color) : "none"}`}
            items={() => [
              colorChoices(manifest, ids, actions),
              ...(inside ? [colorChoices(manifest, ids, actions, true)] : []),
            ]}
          >
            {color ? <i className="swatch" data-color={color} /> : <Icon name="none" />}
            <span>{color ? colorName(manifest, color) : "No color"}</span>
          </MenuButton>
        </Field>
        <Field name="Kind">
          <MenuButton
            className="cell"
            title="Change the kind"
            label={`Kind: ${kindName(node.kind)}`}
            items={() => [kindChoices(manifest, ids, actions)]}
          >
            <Icon name={iconOf(node.kind, false)} />
            <span>{kindName(node.kind)}</span>
          </MenuButton>
        </Field>
        <div className="field">
          <dt>
            <label htmlFor="goal">Word goal</label>
          </dt>
          <dd>
            <NumberBox
              id="goal"
              label="Word goal"
              value={node.goal}
              sum={weight.goal}
              onDone={(goal) => goal !== (node.goal ?? null) && actions.goal(ids, goal)}
            />
          </dd>
        </div>
      </dl>

      <p className="so-far">
        {weight.goal ? `${many(weight.words)} of ${wordsText(weight.goal)}` : wordsText(weight.words)}
        {inside && <small> with everything inside it</small>}
        {weight.goal !== null && <small>{Math.round(share(weight) * 100)}%</small>}
      </p>
      {weight.goal !== null && <Bar weight={weight} />}

      <label htmlFor="sticky">Sticky note</label>
      <div className="paper-box">
        <Lines
          id="sticky"
          text={props.sticky}
          placeholder="Shows on its card and in the overview"
          onChange={props.onSticky}
        />
      </div>
    </>
  );
}

function Field({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** A box that grows with its text. When the same text is changed somewhere else, on a
 * card for example, it follows, unless you're writing in this one. */
function Lines(props: {
  id: string;
  text: string;
  placeholder: string;
  onChange: (text: string) => void;
}) {
  const [now, setNow] = useState(props.text);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (document.activeElement !== box.current) setNow(props.text);
  }, [props.text]);
  return (
    <div className="lines" data-text={`${now} `}>
      <textarea
        ref={box}
        id={props.id}
        rows={1}
        spellCheck={false}
        placeholder={props.placeholder}
        value={now}
        onChange={(e) => {
          setNow(e.target.value);
          props.onChange(e.target.value);
        }}
      />
    </div>
  );
}

function Notes({ node, fresh, notes, onNotes }: AboutOne) {
  return (
    <>
      <label htmlFor="notes">Notes about “{node.title}”</label>
      <textarea
        // Until the notes are here you can't type, or that would replace them.
        key={`n${node.id} ${fresh} ${notes === null}`}
        id="notes"
        disabled={notes === null}
        defaultValue={notes ?? ""}
        placeholder="Anything to remember. This never ends up in the book."
        onChange={(e) => onNotes(e.target.value)}
      />
    </>
  );
}

function Snapshots({ node, taken, onTake, readNow, onRestore, onError }: AboutOne) {
  const { id } = node;
  const [list, setList] = useState<api.Snapshot[]>([]);
  const [label, setLabel] = useState("");
  const [viewing, setViewing] = useState<api.Snapshot | null>(null);
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    let old = false;
    api.listSnapshots(id).then((l) => !old && setList(l), onError);
    return () => void (old = true);
  }, [id, taken, changes, onError]);

  return (
    <section>
      <label htmlFor="snapshot">Snapshots</label>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void onTake(label).then(() => setLabel(""));
        }}
      >
        <input
          id="snapshot"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Name (optional)"
          autoComplete="off"
        />
        <button title="Take a snapshot (Ctrl+Shift+S)">
          <Icon name="camera" /> Take
        </button>
      </form>
      {list.length === 0 && (
        <p className="hint">
          A snapshot keeps this version, so you can tear the text apart and still go back.
        </p>
      )}
      <ul>
        {list.map((s) => (
          <li key={s.key}>
            <button onClick={() => setViewing(s)}>
              {s.label && <strong>{s.label}</strong>}
              <span>{when(s.taken)}</span>
            </button>
          </li>
        ))}
      </ul>
      {viewing && (
        <SnapshotView
          id={id}
          snapshot={viewing}
          readNow={readNow}
          onClose={() => setViewing(null)}
          onRestore={() => {
            setViewing(null);
            onRestore(viewing.key);
          }}
          onDelete={() => {
            setViewing(null);
            api.deleteSnapshot(id, viewing.key).then(() => setChanges((c) => c + 1), onError);
          }}
        />
      )}
    </section>
  );
}
