// Design tokens and module theme palettes for the student-facing "Qarqyn" (Spatial Play) UI.
// Admin pages (/admin/**) and /task-builder continue using --qm-* from lib/theme/palette.ts untouched.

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
