/*
 * The student side's check mark: a bold tick with rounded ends, drawn the
 * same way as the ticks on the dashboard's illustrated badges. It takes
 * its colour from the surrounding text (currentColor) and is sized in em,
 * so it drops in wherever a "✓" character used to be.
 */
export default function CheckMark({
  size = "1em",
  strokeWidth = 3,
  className,
}: {
  size?: string | number;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="m6.4 12.4 3.8 3.8 7.4-8.2"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
