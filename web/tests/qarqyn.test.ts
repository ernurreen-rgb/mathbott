import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { contrast, resolveModuleVisual } from "@/lib/theme/qarqyn";

const QARQYN_CSS = fs.readFileSync(path.resolve(__dirname, "../app/qarqyn.css"), "utf8");
const GLOBALS_CSS = fs.readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");

function parseThemeBlock(selectorPattern: RegExp): Record<string, string> {
  const match = QARQYN_CSS.match(selectorPattern);
  if (!match) throw new Error(`Missing CSS block for ${selectorPattern}`);
  const vars: Record<string, string> = {};
  for (const [, name, value] of match[1].matchAll(/(--qmu-[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[name] = value.trim();
  }
  return vars;
}

const LIGHT = parseThemeBlock(/:root,\s*\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/);
const DARK = parseThemeBlock(/\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/);

function ratio(fg: string, bg: string): number {
  return contrast(fg, bg);
}

describe("Qarqyn unified theme tokens", () => {
  it("never defines legacy --qm-* tokens in qarqyn.css or globals.css", () => {
    for (const css of [QARQYN_CSS, GLOBALS_CSS]) {
      const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(withoutComments).not.toMatch(/--qm-(?!u-)[a-z0-9-]*\s*:/i);
    }
  });

  it("defines every --qmu-* token in both light and dark themes", () => {
    expect(Object.keys(DARK).sort()).toEqual(Object.keys(LIGHT).sort());
    expect(Object.keys(LIGHT).length).toBeGreaterThan(50);
  });

  it("meets WCAG 2.1 AA (>= 4.5:1) for all core text/surface pairs in light and dark themes", () => {
    const pairs: Array<[string, string]> = [
      ["--qmu-fg", "--qmu-page"],
      ["--qmu-fg-2", "--qmu-page"],
      ["--qmu-muted", "--qmu-page"],
      ["--qmu-fg", "--qmu-surface"],
      ["--qmu-fg-2", "--qmu-surface"],
      ["--qmu-muted", "--qmu-surface"],
      ["--qmu-fg", "--qmu-surface-2"],
      ["--qmu-muted", "--qmu-surface-2"],
      ["--qmu-brand-fg", "--qmu-brand"],
      ["--qmu-brand-fg", "--qmu-brand-hover"],
      ["--qmu-brand-fg", "--qmu-success-solid"],
      ["--qmu-brand-fg", "--qmu-success-hover"],
      ["--qmu-brand-fg", "--qmu-danger-solid"],
      ["--qmu-brand-fg", "--qmu-danger-hover"],
      ["--qmu-brand-fg", "--qmu-warm-solid"],
      ["--qmu-brand-fg", "--qmu-warm-hover"],
      ["--qmu-brand-ink", "--qmu-surface"],
      ["--qmu-brand-ink", "--qmu-brand-soft"],
      ["--qmu-fg", "--qmu-brand-soft"],
      ["--qmu-fg-2", "--qmu-brand-soft"],
      ["--qmu-warm", "--qmu-surface"],
      ["--qmu-warm", "--qmu-warm-soft"],
      ["--qmu-gold", "--qmu-surface"],
      ["--qmu-success", "--qmu-surface"],
      ["--qmu-success", "--qmu-success-soft"],
      ["--qmu-danger", "--qmu-surface"],
      ["--qmu-danger", "--qmu-danger-soft"],
    ];

    for (const [themeName, tokens] of [
      ["light", LIGHT],
      ["dark", DARK],
    ] as const) {
      for (const [fgKey, bgKey] of pairs) {
        const fg = tokens[fgKey];
        const bg = tokens[bgKey];
        expect(fg, `${themeName}: missing ${fgKey}`).toBeDefined();
        expect(bg, `${themeName}: missing ${bgKey}`).toBeDefined();
        expect(
          ratio(fg, bg),
          `${themeName}: ${fgKey} (${fg}) on ${bgKey} (${bg})`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("meets WCAG 2.1 AA (>= 4.5:1) for every module world accent on surface and band", () => {
    const worlds = ["cobalt", "violet", "teal", "orange", "rose", "sky"] as const;
    for (const [themeName, tokens] of [
      ["light", LIGHT],
      ["dark", DARK],
    ] as const) {
      for (const world of worlds) {
        const accent = tokens[`--qmu-mod-${world}-accent`];
        const bg = tokens[`--qmu-mod-${world}-bg`];
        expect(
          ratio(accent, tokens["--qmu-surface"]),
          `${themeName}: ${world} accent (${accent}) on surface`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          ratio(tokens["--qmu-fg"], bg),
          `${themeName}: fg on ${world} bg (${bg})`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          ratio(tokens["--qmu-fg-2"], bg),
          `${themeName}: fg-2 on ${world} bg (${bg})`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("resolveModuleVisual", () => {
  it("maps Kazakh and Russian math module names to bespoke worlds", () => {
    expect(resolveModuleVisual("Арифметика", 0)).toMatchObject({ colorKey: "cobalt", art: "arithmetic" });
    expect(resolveModuleVisual("Тригонометрия", 0)).toMatchObject({ colorKey: "violet", art: "trigonometry" });
    expect(resolveModuleVisual("Бөлшектер және пайыздар", 0)).toMatchObject({ colorKey: "teal", art: "fractions" });
    expect(resolveModuleVisual("Дәрежелер мен логарифмдер", 0)).toMatchObject({ colorKey: "orange", art: "powers" });
    expect(resolveModuleVisual("Қысқаша көбейту", 0)).toMatchObject({ colorKey: "rose", art: "formulas" });
    expect(resolveModuleVisual("Қысқаша көбейту формулалары", 0)).toMatchObject({ colorKey: "rose", art: "formulas" });
    expect(resolveModuleVisual("Квадрат түбір", 0)).toMatchObject({ colorKey: "sky", art: "roots" });
    expect(resolveModuleVisual("Геометрия негіздері", 0)).toMatchObject({ colorKey: "teal", art: "geometry" });
    expect(resolveModuleVisual("Теңдеулер мен теңсіздіктер", 0)).toMatchObject({ colorKey: "cobalt", art: "equations" });
    expect(resolveModuleVisual("Функциялар және графиктер", 0)).toMatchObject({ colorKey: "violet", art: "functions" });
  });

  it("cycles deterministically for custom CMS names and negative indices", () => {
    const a = resolveModuleVisual("Логикалық есептер", 0);
    const b = resolveModuleVisual("Логикалық есептер", 1);
    const c = resolveModuleVisual("Логикалық есептер", 6);
    expect(a.colorKey).not.toBe(b.colorKey);
    expect(a).toEqual(c);
    expect(resolveModuleVisual("Олимпиада", -1).themeClass).toMatch(/^qmu-mod-/);
  });
});
