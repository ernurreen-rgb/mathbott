import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// Admin announcements: the modules map banner (components/modules/AnnouncementBanner.tsx), its
// helpers (lib/announcements.ts) and the admin page's parts (app/admin/announcements/_components).
// Components render on the server here; the API side is bot/tests/test_announcements.py.

import AnnouncementComposer from "@/app/admin/announcements/_components/AnnouncementComposer";
import AnnouncementHistory from "@/app/admin/announcements/_components/AnnouncementHistory";
import ConfirmSendDialog from "@/app/admin/announcements/_components/ConfirmSendDialog";
import AnnouncementBanner from "@/components/modules/AnnouncementBanner";
import {
  linkInputToPath,
  makeClientRequestId,
  normalizeModulesMap,
  readClosedAnnouncements,
  readableApiError,
  rememberClosedAnnouncement,
  safeAnnouncementPath,
  validateAnnouncementForm,
} from "@/lib/announcements";
import { LocaleOverride } from "@/lib/i18n/provider";
import { pathRequiresProxyUserEmail } from "@/lib/proxy-auth-paths";
import type { AdminAnnouncement } from "@/types";

const ORIGIN = "https://qazmath.vercel.app";
const render = (element: ReactElement) => renderToStaticMarkup(element);
const inRussian = (element: ReactElement) =>
  createElement(LocaleOverride, { locale: "ru" } as ComponentProps<typeof LocaleOverride>, element);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("safeAnnouncementPath", () => {
  it("keeps paths inside the site", () => {
    expect(safeAnnouncementPath("/modules/3")).toBe("/modules/3");
    expect(safeAnnouncementPath("/trial-test?tab=history#top")).toBe("/trial-test?tab=history#top");
  });

  it("never links to another site, /api or a script", () => {
    for (const bad of [
      "https://evil.example.com", "//evil.example.com", "/\\evil.example.com", "javascript:alert(1)",
      "/api/auth/signout", "/modules/../api/x", "/.//evil.example.com", "/a b", '/a"onmouseover=x', "modules",
      "", null, 42, "/" + "a".repeat(200),
    ]) {
      expect(safeAnnouncementPath(bad), String(bad)).toBeNull();
    }
  });
});

describe("normalizeModulesMap", () => {
  const modules = [{ id: 1, name: "M1" }];

  it("reads the map with its banner", () => {
    const announcement = { id: 4, title: "T", body: "B", link_path: "/modules/1", created_at: "2026-12-01 10:00:00" };
    expect(normalizeModulesMap({ modules, announcement })).toEqual({ modules, announcement });
    expect(normalizeModulesMap({ modules, announcement: null })).toEqual({ modules, announcement: null });
  });

  it("still reads the plain list of an older API", () => {
    expect(normalizeModulesMap(modules)).toEqual({ modules, announcement: null });
  });

  it("drops a broken banner and an unsafe link", () => {
    expect(normalizeModulesMap({ modules, announcement: { id: "4", title: "T", body: "B" } }).announcement).toBeNull();
    expect(normalizeModulesMap({ modules, announcement: { id: 4, title: " ", body: "B" } }).announcement).toBeNull();
    const unsafe = normalizeModulesMap({ modules, announcement: { id: 4, title: "T", body: "B", link_path: "//evil.example.com" } });
    expect(unsafe.announcement?.link_path).toBeNull();
    expect(normalizeModulesMap(null)).toEqual({ modules: [], announcement: null });
  });
});

describe("closed announcements on this device", () => {
  it("are kept per account", () => {
    vi.stubGlobal("localStorage", memoryStorage());
    rememberClosedAnnouncement("Student@Example.com", 3);
    rememberClosedAnnouncement("student@example.com", 5);
    rememberClosedAnnouncement("student@example.com", 3);
    expect(readClosedAnnouncements("student@example.com")).toEqual([3, 5]);
    expect(readClosedAnnouncements("other@example.com")).toEqual([]);
    expect(readClosedAnnouncements(null)).toEqual([]);
  });

  it("work without storage", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => rememberClosedAnnouncement("student@example.com", 3)).not.toThrow();
    expect(readClosedAnnouncements("student@example.com")).toEqual([]);
  });
});

describe("admin form helpers", () => {
  it("turns this site's full URL into its path", () => {
    expect(linkInputToPath(`${ORIGIN}/modules/2`, ORIGIN)).toBe("/modules/2");
    expect(linkInputToPath(`  ${ORIGIN}  `, ORIGIN)).toBe("/");
    expect(linkInputToPath("/modules/2", ORIGIN)).toBe("/modules/2");
    expect(linkInputToPath("https://evil.example.com/x", ORIGIN)).toBe("https://evil.example.com/x");
  });

  it("checks the form like the API does", () => {
    expect(validateAnnouncementForm({ title: "T", body: "B", link: "" }, ORIGIN)).toEqual({});
    expect(validateAnnouncementForm({ title: "T", body: "B", link: `${ORIGIN}/modules/1` }, ORIGIN)).toEqual({});
    const errors = validateAnnouncementForm({ title: " ", body: "б".repeat(301), link: "https://evil.example.com" }, ORIGIN);
    expect(errors.title).toBe("Тақырыпты жазыңыз.");
    expect(errors.body).toBe("Мәтін 300 таңбадан аспауы керек.");
    expect(errors.link).toContain("/modules/1");
    expect(validateAnnouncementForm({ title: "ә".repeat(81), body: "B", link: "" }, ORIGIN).title).toBe(
      "Тақырып 80 таңбадан аспауы керек."
    );
  });

  it("makes a fresh request id each time, in the format the API accepts", () => {
    const first = makeClientRequestId();
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(makeClientRequestId()).not.toBe(first);
  });

  it("shows FastAPI's validation messages instead of its JSON", () => {
    const raw = JSON.stringify([{ type: "value_error", loc: ["body", "title"], msg: "Value error, Тақырыпты жазыңыз." }]);
    expect(readableApiError(raw)).toBe("Тақырыпты жазыңыз.");
    expect(readableApiError("Access denied")).toBe("Access denied");
  });

  it("the proxy signs the dismissal with the signed-in account", () => {
    expect(pathRequiresProxyUserEmail(["announcements", "5", "dismiss"], "POST")).toBe(true);
    expect(pathRequiresProxyUserEmail(["admin", "announcements"], "POST")).toBe(true);
  });
});

describe("AnnouncementBanner", () => {
  const announcement = { id: 7, title: "<b>Жаңа</b> модуль", body: "Бірінші жол\nЕкінші жол", link_path: "/modules/4" };

  it("renders the title and text as text, with the link and a close button", () => {
    const markup = render(createElement(AnnouncementBanner, { announcement, onClose: vi.fn() }));
    expect(markup).toContain("&lt;b&gt;Жаңа&lt;/b&gt; модуль");
    expect(markup).not.toContain("<b>");
    expect(markup).toContain('href="/modules/4"');
    expect(markup).toContain('aria-label="Хабарландыруды жабу"');
    expect(markup).toContain('aria-labelledby="announcement-7-title"');
    expect(markup).toContain("whitespace-pre-line");
    const words = text(markup);
    expect(words).toContain("Хабарландыру");
    expect(words).toContain("Ашу");
  });

  it("speaks Russian to a Russian-speaking student", () => {
    const markup = render(inRussian(createElement(AnnouncementBanner, { announcement, onClose: vi.fn() })));
    expect(markup).toContain('aria-label="Закрыть объявление"');
    expect(text(markup)).toContain("Объявление");
    expect(text(markup)).toContain("Открыть");
  });

  it("drops an unsafe link and has no close button in the admin preview", () => {
    const markup = render(createElement(AnnouncementBanner, { announcement: { ...announcement, link_path: "javascript:alert(1)" } }));
    expect(markup).not.toContain("href=");
    expect(markup).not.toContain("javascript:");
    expect(markup).not.toContain("<button");
  });
});

describe("ConfirmSendDialog", () => {
  const props = {
    open: true, title: "Жаңа модуль", sendPush: true, devices: 12, students: 9, sending: false, error: null,
    onCancel: vi.fn(), onConfirm: vi.fn(),
  };

  it("renders nothing while closed", () => {
    expect(render(createElement(ConfirmSendDialog, { ...props, open: false }))).toBe("");
  });

  it("says what will happen and puts the safe choice first", () => {
    const markup = render(createElement(ConfirmSendDialog, props));
    expect(markup).toContain('role="alertdialog"');
    const words = text(markup);
    expect(words).toContain("Барлық оқушыларға жіберу керек пе?");
    expect(words).toContain("12 құрылғыға (9 оқушы)");
    expect(markup.indexOf("Бас тарту")).toBeLessThan(markup.indexOf("Иә, жіберу"));
  });

  it("without push, and while sending", () => {
    expect(text(render(createElement(ConfirmSendDialog, { ...props, sendPush: false })))).toContain("Push хабарландыру жіберілмейді.");
    const sending = render(createElement(ConfirmSendDialog, { ...props, sending: true, error: "Қате" }));
    expect(sending).toContain("Жіберілуде...");
    expect(sending.match(/disabled=""/g)?.length).toBe(2);
    expect(sending).toContain('role="alert"');
  });
});

const item = (fields: Partial<AdminAnnouncement>): AdminAnnouncement => ({
  id: 1,
  title: "Жаңа модуль",
  body: "Геометрия қосылды.",
  link_path: "/modules/4",
  created_at: "2026-12-01 10:00:00",
  created_by_email: "super@example.com",
  ended_at: null,
  ended_by_email: null,
  active: true,
  dismissed_count: 4,
  push: { status: "done", sent: 10, failed: 1, removed: 2, started_at: null, finished_at: null, can_resume: false },
  ...fields,
});

describe("AnnouncementHistory", () => {
  const handlers = { onEnd: vi.fn(), onResume: vi.fn(), busyId: null, now: new Date("2026-12-02T06:00:00Z") };

  it("lists who sent what and how the push went", () => {
    const markup = render(createElement(AnnouncementHistory, { ...handlers, items: [item({})], canManage: true }));
    const words = text(markup);
    expect(words).toContain("Белсенді");
    expect(words).toContain("Жіберілді");
    expect(words).toContain("super@example.com");
    expect(words).toContain("жеткізілді 10, қате 1, ескірген жазылым өшірілді 2");
    expect(words).toContain("Баннерді жапқандар: 4");
    expect(words).toContain("Аяқтау");
    expect(words).not.toContain("Жіберуді жалғастыру");
  });

  it("offers to resume a partial delivery and shows ended ones", () => {
    const partial = item({ id: 2, push: { ...item({}).push, status: "partial", can_resume: true } });
    const ended = item({ id: 3, active: false, ended_at: "2026-12-01 12:00:00", ended_by_email: "other@example.com",
      push: { ...item({}).push, status: "none" } });
    const words = text(render(createElement(AnnouncementHistory, { ...handlers, items: [partial, ended], canManage: true })));
    expect(words).toContain("Толық жіберілмеді");
    expect(words).toContain("Жіберуді жалғастыру");
    expect(words).toContain("Аяқталған");
    expect(words).toContain("other@example.com");
    expect(words).toContain("Push жіберілмеді");
  });

  it("reviewers only read", () => {
    const markup = render(createElement(AnnouncementHistory, { ...handlers, items: [item({ push: { ...item({}).push, can_resume: true } })], canManage: false }));
    expect(markup).not.toContain("<button");
  });

  it("an empty history", () => {
    expect(text(render(createElement(AnnouncementHistory, { ...handlers, items: [], canManage: true })))).toContain("Әзірге хабарландыру жоқ");
  });
});

describe("AnnouncementComposer", () => {
  const props = {
    draft: { title: "Жаңа модуль", body: "Геометрия", link: `${ORIGIN}/modules/4`, sendPush: true },
    errors: {},
    push: { enabled: true, devices: 12, students: 9 },
    siteOrigin: ORIGIN,
    busy: false,
    onChange: vi.fn(),
    onSubmit: vi.fn(),
  };

  it("counts characters and previews the banner with the link as a path", () => {
    const markup = render(createElement(AnnouncementComposer, props));
    const words = text(markup);
    expect(words).toContain("11 / 80");
    expect(words).toContain("9 / 300");
    expect(words).toContain("Еске салуды қосқан 9 оқушының 12 құрылғысына.");
    expect(markup).toContain('href="/modules/4"');
  });

  it("without push keys only the banner can go out", () => {
    const markup = render(createElement(AnnouncementComposer, { ...props, push: { enabled: false, devices: 0, students: 0 } }));
    expect(text(markup)).toContain("Push бапталмаған");
    expect(markup).toMatch(/type="checkbox"[^>]*disabled=""/);
  });

  it("shows the errors next to their fields", () => {
    const markup = render(createElement(AnnouncementComposer, { ...props, errors: { title: "Тақырыпты жазыңыз." } }));
    expect(markup).toContain('aria-invalid="true"');
    expect(text(markup)).toContain("Тақырыпты жазыңыз.");
  });
});
