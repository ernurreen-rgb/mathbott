import type { CSSProperties } from "react";

interface DonutRingProps {
  percent: number;
  size?: number;
  stroke?: number;
  color?: string;
  track?: string;
  className?: string;
  /** Fill from empty when the ring appears; the delay staggers a grid of rings. */
  fillDelayMs?: number;
}

export default function DonutRing({
  percent,
  size = 38,
  stroke = 4,
  color = "var(--qmu-brand)",
  track = "var(--qmu-ring-track)",
  className = "",
  fillDelayMs,
}: DonutRingProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={`shrink-0 -rotate-90 ${className}`}
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={track}
        strokeWidth={stroke}
      />
      {clamped > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          className={fillDelayMs === undefined ? undefined : "qmu-ring-fill"}
          style={
            fillDelayMs === undefined
              ? undefined
              : ({ "--ring-empty": `${circumference}`, "--fill-delay": `${fillDelayMs}ms` } as CSSProperties)
          }
        />
      )}
    </svg>
  );
}
