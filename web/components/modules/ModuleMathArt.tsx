import React from "react";
import type { ModuleArtKind } from "@/lib/theme/qarqyn";

interface ModuleMathArtProps {
  kind: ModuleArtKind;
  color?: string;
  size?: number;
  className?: string;
}

/** Geometric math emblems for Qarqyn module cards. */
export default function ModuleMathArt({
  kind,
  color = "var(--qmu-mod-accent)",
  size = 44,
  className = "",
}: ModuleMathArtProps) {
  switch (kind) {
    case "arithmetic":
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="4" width="18" height="18" rx="5" fill={color} fillOpacity="0.18" />
          <path d="M13 9v8M9 13h8" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
          <rect x="26" y="4" width="18" height="18" rx="5" fill={color} fillOpacity="0.12" />
          <path d="M31 13h8" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
          <rect x="4" y="26" width="18" height="18" rx="5" fill={color} fillOpacity="0.12" />
          <path d="M10 32l6 6M16 32l-6 6" stroke={color} strokeWidth="2.3" strokeLinecap="round" />
          <rect x="26" y="26" width="18" height="18" rx="5" fill={color} />
          <path d="M31 35h8" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="35" cy="31" r="1.4" fill="#ffffff" />
          <circle cx="35" cy="39" r="1.4" fill="#ffffff" />
        </svg>
      );
    case "trigonometry":
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <circle cx="15" cy="24" r="10" stroke={color} strokeOpacity="0.32" strokeWidth="2" />
          <path d="M15 24L22 17" stroke={color} strokeWidth="2.3" strokeLinecap="round" />
          <path
            d="M6 24c4-12 8-12 12 0s8 12 12 0 8-12 12 0"
            stroke={color}
            strokeWidth="2.7"
            strokeLinecap="round"
          />
          <circle cx="22" cy="17" r="2.7" fill={color} />
        </svg>
      );
    case "fractions":
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <circle cx="24" cy="24" r="18" fill={color} fillOpacity="0.16" stroke={color} strokeWidth="2.1" />
          <path d="M24 24V6a18 18 0 0 1 18 18H24Z" fill={color} />
          <path d="M24 24H6a18 18 0 0 0 18 18V24Z" fill={color} fillOpacity="0.45" />
        </svg>
      );
    case "powers":
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <rect x="8" y="32" width="7" height="10" rx="2.2" fill={color} fillOpacity="0.28" />
          <rect x="19" y="23" width="7" height="19" rx="2.2" fill={color} fillOpacity="0.58" />
          <rect x="30" y="10" width="7" height="32" rx="2.2" fill={color} />
          <path d="M8 29C18 27 26 19 38 7" stroke={color} strokeWidth="2.3" strokeLinecap="round" />
          <path d="M32 7h6v6" stroke={color} strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "formulas":
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <rect x="6" y="6" width="22" height="22" rx="4.5" fill={color} fillOpacity="0.88" />
          <rect x="30" y="6" width="12" height="22" rx="3.5" fill={color} fillOpacity="0.32" />
          <rect x="6" y="30" width="22" height="12" rx="3.5" fill={color} fillOpacity="0.32" />
          <rect x="30" y="30" width="12" height="12" rx="3.5" fill={color} fillOpacity="0.58" />
        </svg>
      );
    case "roots":
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="4" width="40" height="40" rx="12" fill={color} fillOpacity="0.14" />
          <path
            d="M11 26l5 9 8-20h14"
            stroke={color}
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="31" cy="28" r="3" fill={color} />
        </svg>
      );
    case "geometry":
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M24 7L41 37H7L24 7Z" fill={color} fillOpacity="0.16" stroke={color} strokeWidth="2.4" strokeLinejoin="round" />
          <circle cx="24" cy="27" r="6" fill={color} fillOpacity="0.8" />
        </svg>
      );
    case "equations":
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="4" width="40" height="40" rx="12" fill={color} fillOpacity="0.14" />
          <path d="M12 18l9 12M21 18l-9 12" stroke={color} strokeWidth="2.8" strokeLinecap="round" />
          <path d="M27 21h10M27 27h10" stroke={color} strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );
    case "functions":
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M10 38V10M10 38h28" stroke={color} strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round" />
          <path d="M14 14c4 22 14 22 22 4" stroke={color} strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="23" cy="29" r="3" fill={color} />
        </svg>
      );
  }
}
