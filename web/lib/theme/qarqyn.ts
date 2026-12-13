// Unified Qarqyn (Spatial Play) design system helpers: module color worlds and WCAG contrast math.

export type ModuleArtKind =
  | "arithmetic"
  | "trigonometry"
  | "fractions"
  | "powers"
  | "formulas"
  | "roots"
  | "geometry"
  | "equations"
  | "functions";

export type ModuleColorKey = "cobalt" | "violet" | "teal" | "orange" | "rose" | "sky";

export interface ModuleVisualTheme {
  colorKey: ModuleColorKey;
  art: ModuleArtKind;
  /** CSS class providing --qmu-mod-bg, --qmu-mod-accent, --qmu-mod-line, --qmu-mod-edge. */
  themeClass: string;
}

const KEYWORD_RULES: Array<{ pattern: RegExp; colorKey: ModuleColorKey; art: ModuleArtKind }> = [
  { pattern: /қысқаша|формул|көпмүше|многочлен|өрнек/i, colorKey: "rose", art: "formulas" },
  { pattern: /арифмет|қосу|азайт|көбейт|бөлу|сандар/i, colorKey: "cobalt", art: "arithmetic" },
  { pattern: /тригоном|синус|косинус|тангенс/i, colorKey: "violet", art: "trigonometry" },
  { pattern: /бөлшек|дроб|пропорц|пайыз|процент/i, colorKey: "teal", art: "fractions" },
  { pattern: /дәреже|степен|көрсеткіш|логарифм/i, colorKey: "orange", art: "powers" },
  { pattern: /түбір|корен|иррационал|радикал/i, colorKey: "sky", art: "roots" },
  { pattern: /геометр|үшбұрыш|шеңбер|фигура|аудан|бұрыш|треугольн/i, colorKey: "teal", art: "geometry" },
  { pattern: /теңдеу|теңсіздік|уравнен|неравенств/i, colorKey: "cobalt", art: "equations" },
  { pattern: /функц|график|туынды|интеграл|производн/i, colorKey: "violet", art: "functions" },
];

const FALLBACK_CYCLE: Array<{ colorKey: ModuleColorKey; art: ModuleArtKind }> = [
  { colorKey: "cobalt", art: "arithmetic" },
  { colorKey: "violet", art: "trigonometry" },
  { colorKey: "teal", art: "fractions" },
  { colorKey: "orange", art: "powers" },
  { colorKey: "rose", art: "formulas" },
  { colorKey: "sky", art: "roots" },
];

/** Deterministic color world + math illustration for any module from CMS. */
export function resolveModuleVisual(name: string, index: number): ModuleVisualTheme {
  const normalized = name.trim().toLowerCase();
  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(normalized)) {
      return {
        colorKey: rule.colorKey,
        art: rule.art,
        themeClass: `qmu-mod-${rule.colorKey}`,
      };
    }
  }
  const fallback = FALLBACK_CYCLE[((index % FALLBACK_CYCLE.length) + FALLBACK_CYCLE.length) % FALLBACK_CYCLE.length];
  return {
    colorKey: fallback.colorKey,
    art: fallback.art,
    themeClass: `qmu-mod-${fallback.colorKey}`,
  };
}

/** Parses a #RRGGBB hex string into 0–255 RGB channel values. */
export function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(value)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio between two #RRGGBB colors (1 to 21). */
export function contrast(first: string, second: string): number {
  const l1 = relativeLuminance(first);
  const l2 = relativeLuminance(second);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
