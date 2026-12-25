import type { SaveState } from "./autosave";
import { Triangle } from "./Triangle";
import { many, wordsText } from "./weigh";
import { Zoom } from "./Zoom";

/** "418 of 800 words today". Cutting more than you write is work too, so say it kindly. */
export function todayText(words: number, goal: number | null): string {
  if (words < 0) return `${wordsText(-words)} fewer today`;
  return goal ? `${many(words)} of ${wordsText(goal)} today` : `${wordsText(words)} today`;
}

/** The bar at the bottom. */
export function StatusBar(props: {
  today: number;
  dayGoal: number | null;
  /** About the page or the board: "864 in this scene". */
  here: string[];
  onProgress: () => void;
  said: { text: string; does?: string; run?: () => void } | null;
  onSaid: () => void;
  state: SaveState;
  zoom: number;
  setZoom: (zoom: number) => void;
  zoomBy: (step: 1 | -1) => void;
}) {
  const { today, dayGoal, said } = props;
  return (
    <footer className="status">
      <button className="today" title="Goals and progress" onClick={props.onProgress}>
        <Triangle share={dayGoal ? today / dayGoal : 0} />
        {todayText(today, dayGoal)}
      </button>
      {props.here.map((text, i) => (
        <span key={i} className="count">
          {text}
        </span>
      ))}
      <span className="said" role="status">
        {/* Truly empty when there's nothing to say: style.css gives the room to the words. */}
        {said && <span>{said.text}</span>}
        {said?.run && (
          <button
            className="link"
            onClick={() => {
              said.run!();
              props.onSaid();
            }}
          >
            {said.does}
          </button>
        )}
      </span>
      <SaveStatus state={props.state} />
      <Zoom zoom={props.zoom} setZoom={props.setZoom} zoomBy={props.zoomBy} />
    </footer>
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
  return (
    <span className="saved" data-save={state}>
      {text}
    </span>
  );
}
