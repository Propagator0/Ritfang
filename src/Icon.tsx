// Every icon is one SVG path drawn with a pen 1.5 wide on a 16 x 16 grid.
const paths = {
  plus: "M8 3v10M3 8h10",
  page: "M4 2h5l3 3v9H4zM9 2v3h3",
  folder: "M2 3.5h4l1.5 2H14V13H2z",
  code: "M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5",
  flask: "M6 2h4M7 2v4.2L3.2 13.5h9.6L9 6.2V2M5.2 10h5.6",
  person: "M8 2.5a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2M3 13.5c0-2.8 2-4 5-4s5 1.2 5 4",
  place: "M8 14S3.5 9.6 3.5 6.5a4.5 4.5 0 0 1 9 0C12.5 9.6 8 14 8 14M8 5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3",
  idea: "M6 12h4M6.8 14h2.4M8 2a4 4 0 0 0-2.2 7.3v.7h4.4v-.7A4 4 0 0 0 8 2",
  none: "M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3M4.6 11.4l6.8-6.8",
  eye: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8M8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6",
  eyeShut: "M1.5 6.5C3.3 9 5.6 10 8 10s4.7-1 6.5-3.5M8 10v2.6M4.4 9.2l-1.2 2M11.6 9.2l1.2 2",
  more: "M3 8h.8M7.6 8h.8M12.2 8h.8",
  sticky: "M3 3h10v6.5L9.5 13H3zM13 9.5H9.5V13",
  tree: "M2 2.5h5v3H2zM9.5 6.5h4.5v3H9.5zM9.5 11.5h4.5M4 5.5v6h5.5M4 8h5.5",
  left: "M2 3h12v10H2zM6 3v10",
  right: "M2 3h12v10H2zM10 3v10",
  book: "M8 4.5C6.5 3.2 4.3 3 2 3v9c2.3 0 4.5.2 6 1.5 1.5-1.3 3.7-1.5 6-1.5V3c-2.3 0-4.5.2-6 1.5zM8 4.5v9",
  flow: "M3 2.5h10M3 5h7M2 8h12M3 11h10M3 13.5h7",
  search: "M7 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8M10 10l3.5 3.5",
  camera: "M2 5h3l1-2h4l1 2h3v8H2zM8 6.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
  close: "M4 4l8 8M12 4l-8 8",
  chevron: "M6 4l4 4-4 4",
  trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 9h6l.5-9",
  contrast: "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2v12",
  pen: "M3 13l.7-3L11 2.7l2.3 2.3L6 12.3zM9.5 4.2l2.3 2.3",
  cards: "M2 3h5v4H2zM9 3h5v4H9zM2 9.5h5v4H2zM9 9.5h5v4H9z",
  table: "M2 3h12v10H2zM2 6.5h12M2 10h12M7 6.5V13",
  inbox: "M2 9.5 4 3h8l2 6.5V13H2zM2 9.5h3.5l1 1.5h3l1-1.5H14",
  shield: "M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4zM5.8 8l1.6 1.6 2.8-3",
  back: "M10 4l-4 4 4 4",
  forward: "M6 4l4 4-4 4",
  down: "M4 6l4 4 4-4",
  foldAll: "M5 6l3-3 3 3M5 10l3 3 3-3",
  focus: "M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3M5.5 8h5",
  check: "M3.5 8.5l3 3 6-7",
  bold: "M5 3h3.5a2.5 2.5 0 0 1 0 5H5zM5 8h4.3a2.5 2.5 0 0 1 0 5H5z",
  italic: "M7 3h5M4 13h5M9.5 3l-3 10",
  underline: "M4.5 2.5V7a3.5 3.5 0 0 0 7 0V2.5M4 13.5h8",
  strike: "M11 5c0-3-6-3-6-.2C5 8 11.2 7.5 11.2 10.8 11.2 14 4.8 14 4.8 11M2.5 8h11",
  heading: "M4 3v10M12 3v10M4 8h8",
  quote: "M3 3v10M6.5 5h7M6.5 8h7M6.5 11h4",
  bullets: "M3 4h.01M3 8h.01M3 12h.01M6 4h8M6 8h8M6 12h8",
  numbers: "M2.5 3 3.5 2.5V6M2.2 10.2c.3-1 2-.8 1.8.2L2.2 13H4.2M7 4h7M7 11h7",
  rule: "M2 8h3M6.5 8h3M11 8h3",
  undo: "M6 3 3 6l3 3M3 6h6.5a3.5 3.5 0 0 1 0 7H7",
  redo: "M10 3l3 3-3 3M13 6H6.5a3.5 3.5 0 0 0 0 7H9",
};

export type IconName = keyof typeof paths;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path
        d={paths[name]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
