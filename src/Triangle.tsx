/**
 * The mark of Ritfang, filling up from the bottom as the day's words come. When you've
 * reached your goal it's whole, and then it's the logo, with the small one inside.
 */
export function Triangle({ share, size = 17 }: { share: number; size?: number }) {
  const full = Math.min(1, Math.max(0, share));
  // The point is at y = 1 and the ground at 13. At any height, this is half its width.
  const y = 13 - 12 * full;
  const half = (7 * (y - 1)) / 12;
  return (
    <svg className="triangle" viewBox="0 0 16 14" width={size} height={(size * 14) / 16} aria-hidden="true">
      {full >= 1 ? (
        <path d="M8 1 15 13H1ZM11.5 7H4.5L8 13 11.5 7Z" fill="currentColor" stroke="none" />
      ) : (
        <>
          {full > 0 && (
            <path d={`M${8 - half} ${y}h${2 * half}L15 13H1z`} fill="currentColor" stroke="none" />
          )}
          <path
            d="M8 1l7 12H1z"
            fill="none"
            stroke="currentColor"
            strokeWidth={size > 30 ? 0.7 : 1.2}
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}
