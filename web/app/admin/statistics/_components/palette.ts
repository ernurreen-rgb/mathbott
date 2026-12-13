/**
 * Chart colours for the statistics workspace (unified Qarqyn cobalt palette).
 *
 * The categorical slots keep clear hue separation (cobalt, warm orange, emerald) for colour-blind
 * readers, and the heat ramp follows one blue hue with lightness falling as the value grows.
 */
export const VIZ = {
  primary: "#2563eb",
  primarySoft: "#93c5fd",
  secondary: "#ea580c",
  tertiary: "#16a34a",
  // Neutrals read directly from unified Qarqyn --qmu-* tokens in both light and dark themes.
  track: "var(--qmu-surface-2, #f1f4f9)",
  grid: "var(--qmu-border, #e2e7ef)",
  axis: "var(--qmu-border-strong, #c3cbd8)",
  ink: "var(--qmu-fg, #141824)",
  muted: "var(--qmu-muted, #525c73)",
  heat: ["#eff6ff", "#dbeafe", "#bfdbfe", "#93c5fd", "#60a5fa", "#3b82f6", "#2563eb", "#1d4ed8"],
} as const;

/** Heat step for a value; zero keeps the neutral track so empty cells recede. */
export function heatColor(value: number, max: number): string {
  if (!value || max <= 0) return VIZ.track;
  const step = Math.min(VIZ.heat.length - 1, Math.floor((value / max) * VIZ.heat.length - 1e-9));
  return VIZ.heat[Math.max(0, step)];
}

/** Text on a heat cell: white once the fill is dark enough to carry it. */
export function heatInk(value: number, max: number): string {
  if (!value || max <= 0) return VIZ.muted;
  // The pale heat steps stay pale in the dark theme too, so their text stays dark.
  return value / max > 0.5 ? "#ffffff" : "#141824";
}
