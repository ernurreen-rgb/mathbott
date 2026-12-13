// Confetti for the end of a mini-lesson or a whole lesson. Deterministic, so server and client render the same pieces.

export type ConfettiPiece = {
  /** Where the piece flies to, relative to the burst centre, in px. */
  dx: number;
  dy: number;
  rotate: number;
  /** Seconds before the piece leaves. */
  delay: number;
  color: string;
  shape: "bar" | "dot";
};

const EVERYDAY = [
  "var(--qmu-brand)",
  "var(--qmu-success-solid)",
  "var(--qmu-gold-solid)",
  "var(--qmu-mod-rose-accent)",
  "var(--qmu-mod-sky-accent)",
];

// A run with no first-try mistakes is mostly gold, to match the crown.
const FLAWLESS = [
  "var(--qmu-gold-solid)",
  "var(--qmu-gold-solid)",
  "var(--qmu-warm-solid)",
  "var(--qmu-brand)",
  "var(--qmu-success-solid)",
];

const round = (value: number) => Math.round(value * 10) / 10;

type BurstOptions = {
  /** Scales how far the pieces fly; 1 suits a trophy in a card. */
  spread?: number;
  /** Seconds added to every piece, for a second wave. */
  delay?: number;
};

export function confettiPieces(
  count: number,
  flawless: boolean,
  { spread = 1, delay: waveDelay = 0 }: BurstOptions = {},
): ConfettiPiece[] {
  const colors = flawless ? FLAWLESS : EVERYDAY;
  return Array.from({ length: Math.max(0, Math.trunc(count)) }, (_, i) => {
    // Even spread around the circle with a small fixed wobble, so it does not look like a clock face.
    const wobble = ((i * 37) % 17) - 8;
    const angle = ((i * 360) / count + wobble) * (Math.PI / 180);
    const distance = (64 + ((i * 29) % 48)) * spread;
    return {
      dx: round(Math.cos(angle) * distance * 1.25),
      // Flatter vertically: the burst sits near the top of the card.
      dy: round(Math.sin(angle) * distance * 0.7 - 16),
      rotate: ((i * 73) % 360) - 180,
      delay: Math.round((((i * 7) % 5) * 0.03 + waveDelay) * 100) / 100,
      color: colors[i % colors.length],
      shape: i % 3 === 0 ? "dot" : "bar",
    };
  });
}
