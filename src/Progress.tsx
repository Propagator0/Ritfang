import type { Manifest, Node, Status } from "./api";
import { daysUpTo, finishDay, pace } from "./day";
import { STATUS_ORDER, StatusMark, statusName } from "./labels";
import { Bar, NumberBox } from "./Pieces";
import { isInBook, many, type Weight, wordsText } from "./weigh";

export interface ProgressProps {
  manifest: Manifest;
  book: Weight;
  counts: ReadonlyMap<string, number>;
  /** Words by day. */
  days: Readonly<Record<string, number>>;
  today: string;
  onGoals: (book: number | null, day: number | null) => void;
}

const short = (day: string) =>
  new Date(`${day}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** How the whole book is coming along. */
export function Progress({ manifest, book, counts, days, today, onGoals }: ProgressProps) {
  const perDay = Math.round(pace(days, today));
  const end = book.goal ? finishDay(book.goal - book.words, perDay, today) : null;
  const written = days[today] ?? 0;
  const dayGoal = manifest.day_goal ?? null;

  return (
    <div className="progress">
      <p className="total">
        <strong>{many(book.words)}</strong>
        {book.goal ? `of ${wordsText(book.goal)}` : book.words === 1 ? "word" : "words"}
      </p>
      {book.goal !== null && <Bar weight={book} />}
      {end && (
        <p className="pace">
          At this week's pace, {wordsText(perDay)} a day, that's{" "}
          {end.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.
        </p>
      )}

      <div className="field">
        <label htmlFor="goal-book">Goal for the book</label>
        <NumberBox
          id="goal-book"
          label="Goal for the book"
          value={manifest.goal}
          sum={book.goal}
          onDone={(n) => n !== (manifest.goal ?? null) && onGoals(n, dayGoal)}
        />
      </div>
      <div className="field">
        <label htmlFor="goal-day">Words a day</label>
        <NumberBox
          id="goal-day"
          label="Words a day"
          value={manifest.day_goal}
          onDone={(n) => n !== dayGoal && onGoals(manifest.goal ?? null, n)}
        />
      </div>

      <h2>
        Words a day <small>Last two weeks</small>
      </h2>
      <Days days={days} today={today} goal={dayGoal} />
      <p className="ends">
        <span>{short(daysUpTo(today, 14)[0]!)}</span>
        <span>
          Today, <b>{many(written)}</b>
        </span>
      </p>

      <h2>Where it stands</h2>
      <Standing manifest={manifest} counts={counts} />
    </div>
  );
}

const HEIGHT = 84;

/** One bar a day. Today's is the bright one, and the dashed line is the goal. */
function Days({ days, today, goal }: { days: ProgressProps["days"]; today: string; goal: number | null }) {
  const list = daysUpTo(today, 14).map((day) => ({ day, words: days[day] ?? 0 }));
  const most = Math.max(goal ?? 0, ...list.map((d) => d.words), 1);
  const tall = (n: number) => (Math.max(0, n) / most) * (HEIGHT - 4);
  return (
    <div className="days" style={{ height: HEIGHT }}>
      {goal && (
        <i className="goal-line" style={{ bottom: tall(goal) }} aria-hidden="true">
          <span>Goal, {many(goal)}</span>
        </i>
      )}
      <ol aria-label="Words on each of the last fourteen days">
        {list.map(({ day, words }) => (
          <li key={day} data-today={day === today || undefined} title={`${short(day)}: ${wordsText(words)}`}>
            <i style={{ height: Math.max(words > 0 ? 3 : 1, tall(words)) }} aria-hidden="true" />
            <span className="unseen">
              {short(day)}: {wordsText(words)}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** How many scenes, and how many words, are how far along. */
function Standing({ manifest, counts }: Pick<ProgressProps, "manifest" | "counts">) {
  const found = new Map<Status | null, { scenes: number; words: number }>();
  (function look(nodes: Node[]) {
    for (const node of nodes) {
      if (!isInBook(node.kind)) continue;
      const words = counts.get(node.id) ?? 0;
      const status = node.status ?? null;
      // A part without a status or a word of its own is only a folder.
      if (!node.children?.length || status || words) {
        const now = found.get(status) ?? { scenes: 0, words: 0 };
        found.set(status, { scenes: now.scenes + 1, words: now.words + words });
      }
      look(node.children ?? []);
    }
  })(manifest.binder);
  const rows = [...STATUS_ORDER].reverse().concat(null as never);
  return (
    <table className="standing">
      <thead className="unseen">
        <tr>
          <th>Status</th>
          <th>Scenes</th>
          <th>Words</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((status: Status | null) => {
          const { scenes, words } = found.get(status) ?? { scenes: 0, words: 0 };
          return (
            <tr key={status} data-none={!scenes || undefined}>
              <th scope="row">
                {status ? <StatusMark status={status} /> : <i className="no-status" />}
                {statusName(status ?? undefined)}
              </th>
              <td>{scenes === 1 ? "1 scene" : `${scenes} scenes`}</td>
              <td>{many(words)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
