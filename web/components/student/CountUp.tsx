"use client";

import { useEffect, useLayoutEffect, useState } from "react";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

type CountUpProps = {
  value: number;
  /** Turns the running number into text, e.g. n => `${n}/6`. */
  format?: (value: number) => string;
  durationMs?: number;
  delayMs?: number;
};

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/**
 * A number that counts up from zero when it first appears. Server markup holds the final
 * value, and with reduced motion the number simply stays put.
 */
export default function CountUp({ value, format = String, durationMs = 700, delayMs = 250 }: CountUpProps) {
  const [shown, setShown] = useState(value);

  useIsomorphicLayoutEffect(() => {
    if (value <= 0 || durationMs <= 0 || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setShown(value);
      return;
    }
    // Set before the first paint, so the final number never flashes first.
    setShown(0);
    let frame = 0;
    const start = performance.now() + delayMs;
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - start) / durationMs));
      setShown(Math.round(value * easeOutCubic(progress)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, durationMs, delayMs]);

  return <>{format(shown)}</>;
}
