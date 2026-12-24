import { type Look, ZOOM } from "./look";

// Zoom is about how many times larger, so half as large is as far from 100% as twice
// as large is. That puts 100% in the middle and gives the small sizes some room.
const { least, most, pins } = ZOOM;
const toPlace = (zoom: number) => Math.log(zoom / least) / Math.log(most / least);
const toZoom = (place: number) => least * (most / least) ** place;

/** Let go near a pin and you're on it. */
const near = (place: number) => pins.find((pin) => Math.abs(toPlace(pin) - place) < 0.03);

interface Props extends Pick<Look, "zoom" | "setZoom"> {
  zoomBy: (step: 1 | -1) => void;
}

/** The slider in the bottom right corner. */
export function Zoom({ zoom, setZoom, zoomBy }: Props) {
  return (
    <div className="zoom">
      <button className="icon" title="Smaller (Ctrl+-)" disabled={zoom <= least} onClick={() => zoomBy(-1)}>
        −
      </button>
      <div className="track">
        <input
          type="range"
          aria-label="Zoom"
          aria-valuetext={`${zoom}%`}
          min={0}
          max={1}
          step={0.001}
          value={toPlace(zoom)}
          onChange={(e) => {
            const place = Number(e.target.value);
            setZoom(near(place) ?? toZoom(place));
          }}
          onKeyDown={(e) => {
            const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
            if (!step) return;
            e.preventDefault();
            zoomBy(step as 1 | -1);
          }}
        />
        {pins.map((pin) => (
          <button
            key={pin}
            className="pin"
            title={`${pin}%`}
            tabIndex={-1}
            // Once you're on it, the handle is there, and you want to grab that.
            data-on={pin === zoom || undefined}
            style={{ "--place": toPlace(pin) } as React.CSSProperties}
            onClick={() => setZoom(pin)}
          />
        ))}
      </div>
      <button className="icon" title="Larger (Ctrl++)" disabled={zoom >= most} onClick={() => zoomBy(1)}>
        +
      </button>
      <button className="link" title="Back to 100% (Ctrl+0)" onClick={() => setZoom(100)}>
        {zoom}%
      </button>
    </div>
  );
}
