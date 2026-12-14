import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { contrast } from "@/lib/theme/qarqyn";
import {
  THEME_COLOR,
  THEME_COLOR_META_ID,
  THEME_STORAGE_KEY,
  applyTheme,
  effectivePreference,
  hasSessionCookie,
  parseThemePreference,
  readThemePreference,
  resolveTheme,
  saveThemePreference,
  themeInitScript,
} from "@/lib/theme/preference";

type FakeNode = { id: string; name: string; content: string; remove: () => void };

/** Just enough of `document` for the theme code: <html> attributes and <head> children. */
function fakeDocument() {
  const attributes = new Map<string, string>();
  const head: FakeNode[] = [];
  const doc = {
    documentElement: {
      getAttribute: (name: string) => attributes.get(name) ?? null,
      setAttribute: (name: string, value: string) => void attributes.set(name, value),
    },
    head: {
      get firstChild() {
        return head[0] ?? null;
      },
      insertBefore(node: FakeNode, before: FakeNode | null) {
        head.splice(before ? head.indexOf(before) : head.length, 0, node);
      },
    },
    createElement: (): FakeNode => {
      const node: FakeNode = { id: "", name: "", content: "", remove: () => void head.splice(head.indexOf(node), 1) };
      return node;
    },
    getElementById: (id: string) => head.find((node) => node.id === id) ?? null,
  };
  return { doc, attributes, head };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const blockedStorage = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
};

/** Runs the inline script the way a browser would, before React. */
function runInitScript(options: { signedIn: boolean; saved?: string; systemDark: boolean; storage?: unknown }) {
  const { doc, attributes, head } = fakeDocument();
  const storage = options.storage ?? memoryStorage(options.saved ? { [THEME_STORAGE_KEY]: options.saved } : {});
  const window = { matchMedia: (query: string) => ({ matches: options.systemDark && query === "(prefers-color-scheme: dark)" }) };
  new Function("window", "document", "localStorage", themeInitScript(options.signedIn))(window, doc, storage);
  return { theme: attributes.get("data-theme"), head };
}

describe("theme choice", () => {
  it("defaults to light and ignores unknown values", () => {
    expect(parseThemePreference(null)).toBe("light");
    expect(parseThemePreference("blue")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("system")).toBe("system");
    expect(readThemePreference(memoryStorage())).toBe("light");
    expect(readThemePreference(blockedStorage)).toBe("light");
    expect(readThemePreference(null)).toBe("light");
  });

  it("saves dark and system, and forgets the key for the default light choice", () => {
    const storage = memoryStorage();
    saveThemePreference("dark", storage);
    expect(storage.data.get(THEME_STORAGE_KEY)).toBe("dark");
    expect(readThemePreference(storage)).toBe("dark");
    saveThemePreference("system", storage);
    expect(storage.data.get(THEME_STORAGE_KEY)).toBe("system");
    expect(readThemePreference(storage)).toBe("system");
    saveThemePreference("light", storage);
    expect(storage.data.has(THEME_STORAGE_KEY)).toBe(false);
    expect(readThemePreference(storage)).toBe("light");
    expect(() => saveThemePreference("dark", blockedStorage)).not.toThrow();
  });

  it("resolves the system choice with the device setting", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("applies a saved choice only while signed in", () => {
    expect(effectivePreference("dark", true)).toBe("dark");
    expect(effectivePreference("system", true)).toBe("system");
    expect(effectivePreference("dark", false)).toBe("light");
    expect(effectivePreference("system", false)).toBe("light");
  });

  it("recognises the NextAuth session cookie, also on HTTPS and in chunks", () => {
    expect(hasSessionCookie(["qazmath_locale", "next-auth.session-token"])).toBe(true);
    expect(hasSessionCookie(["__Secure-next-auth.session-token.0"])).toBe(true);
    expect(hasSessionCookie(["next-auth.csrf-token", "next-auth.callback-url"])).toBe(false);
    expect(hasSessionCookie([])).toBe(false);
  });
});

describe("applying the theme", () => {
  it("sets data-theme and adds a dark theme-color meta only when dark is active", () => {
    const { doc, attributes, head } = fakeDocument();
    applyTheme(doc as unknown as Document, "dark");
    expect(attributes.get("data-theme")).toBe("dark");
    expect(head).toHaveLength(1);
    expect(head[0]).toMatchObject({ id: THEME_COLOR_META_ID, name: "theme-color", content: THEME_COLOR.dark });

    // Switching back to light removes the override so the layout's light theme-color meta applies.
    applyTheme(doc as unknown as Document, "light");
    expect(attributes.get("data-theme")).toBe("light");
    expect(head).toHaveLength(0);
  });
});

describe("the inline script before the first paint", () => {
  it("defaults to light even on a dark device", () => {
    expect(runInitScript({ signedIn: true, systemDark: true }).theme).toBe("light");
    expect(runInitScript({ signedIn: true, systemDark: false }).theme).toBe("light");
    expect(runInitScript({ signedIn: true, systemDark: true }).head).toHaveLength(0);
  });

  it("applies a saved dark or system choice for a signed-in student", () => {
    const dark = runInitScript({ signedIn: true, saved: "dark", systemDark: false });
    expect(dark.theme).toBe("dark");
    expect(dark.head[0]).toMatchObject({ id: THEME_COLOR_META_ID, content: THEME_COLOR.dark });

    const systemDark = runInitScript({ signedIn: true, saved: "system", systemDark: true });
    expect(systemDark.theme).toBe("dark");
    expect(systemDark.head[0]).toMatchObject({ id: THEME_COLOR_META_ID, content: THEME_COLOR.dark });

    const systemLight = runInitScript({ signedIn: true, saved: "system", systemDark: false });
    expect(systemLight.theme).toBe("light");
    expect(systemLight.head).toHaveLength(0);

    expect(runInitScript({ signedIn: true, saved: "light", systemDark: true }).theme).toBe("light");
  });

  it("keeps signed-out visitors on light regardless of saved or device preference", () => {
    expect(runInitScript({ signedIn: false, saved: "dark", systemDark: false }).theme).toBe("light");
    expect(runInitScript({ signedIn: false, saved: "dark", systemDark: true }).theme).toBe("light");
    expect(runInitScript({ signedIn: false, saved: "system", systemDark: true }).theme).toBe("light");
  });

  it("agrees with resolveTheme for every combination", () => {
    for (const saved of ["light", "dark", "system", "junk"]) {
      for (const signedIn of [true, false]) {
        for (const systemDark of [true, false]) {
          const expected = resolveTheme(effectivePreference(parseThemePreference(saved), signedIn), systemDark);
          expect(runInitScript({ signedIn, saved, systemDark }).theme).toBe(expected);
        }
      }
    }
  });

  it("survives blocked storage and a browser without matchMedia", () => {
    expect(runInitScript({ signedIn: true, systemDark: true, storage: blockedStorage }).theme).toBe("light");
    const { doc, attributes } = fakeDocument();
    expect(() => new Function("window", "document", "localStorage", themeInitScript(true))({}, doc, null)).not.toThrow();
    expect(attributes.get("data-theme")).toBe("light");
  });
});

const QARQYN_CSS = fs.readFileSync(path.resolve(__dirname, "../app/qarqyn.css"), "utf8");

function parseQarqynTokens(selector: RegExp): Record<string, string> {
  const match = QARQYN_CSS.match(selector);
  if (!match) throw new Error(`Missing CSS block for ${selector}`);
  const vars: Record<string, string> = {};
  for (const [, name, value] of match[1].matchAll(/(--qmu-[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[name] = value.trim();
  }
  return vars;
}

const LIGHT = parseQarqynTokens(/:root,\s*\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/);
const DARK = parseQarqynTokens(/\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/);

describe("unified Qarqyn theme invariants", () => {
  it("uses the Qarqyn brand cobalt and dark canvas colours for the browser UI", () => {
    expect(THEME_COLOR.light).toBe(LIGHT["--qmu-brand"]);
    expect(THEME_COLOR.dark).toBe(DARK["--qmu-page"]);
  });

  it("sets matching color-scheme declarations for light and dark themes", () => {
    expect(QARQYN_CSS).toMatch(/:root,\s*\[data-theme="light"\][\s\S]*?color-scheme:\s*light;/);
    expect(QARQYN_CSS).toMatch(/\[data-theme="dark"\][\s\S]*?color-scheme:\s*dark;/);
  });

  it("keeps state colours distinct and readable across both themes", () => {
    for (const tokens of [LIGHT, DARK]) {
      expect(tokens["--qmu-success"]).not.toBe(tokens["--qmu-danger"]);
      expect(tokens["--qmu-success-soft"]).not.toBe(tokens["--qmu-danger-soft"]);
      expect(contrast(tokens["--qmu-brand-fg"], tokens["--qmu-brand"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens["--qmu-brand"], tokens["--qmu-surface"])).toBeGreaterThanOrEqual(3);
    }
    // In dark mode, green and red stay clearly separated in luminance as well as hue.
    expect(contrast(DARK["--qmu-success"], DARK["--qmu-danger"])).toBeGreaterThan(1.3);
  });
});
