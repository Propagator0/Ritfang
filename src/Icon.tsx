// Every icon is one SVG path drawn with a pen 1.5 wide on a 16 x 16 grid.
const paths = {
  plus: "M8 3v10M3 8h10",
  page: "M4 2h5l3 3v9H4zM9 2v3h3",
  pages: "M3 2h4.5l2.5 2.5V11H3zM12.5 6.5V14H6",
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
