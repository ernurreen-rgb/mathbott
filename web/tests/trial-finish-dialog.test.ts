import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// «Тестті аяқтау» asks before the test is sent and reminds of the tasks without a full answer.
// The dialog renders on the server here; the browser flow is in e2e/student-path.spec.ts.

import FinishTestDialog from "@/app/trial-test/[id]/_components/FinishTestDialog";
import { LocaleOverride } from "@/lib/i18n/provider";
import { getUnfinishedTrialTasks } from "@/lib/trial-test-answer";
import type { LessonTask } from "@/types";

const makeTask = (fields: Partial<LessonTask>): LessonTask =>
  ({ id: 1, text: "", question_type: "input", sort_order: 0, ...fields }) as LessonTask;

type DialogProps = ComponentProps<typeof FinishTestDialog>;
const dialog = (props: Partial<DialogProps>) =>
  createElement(FinishTestDialog, {
    open: true, unanswered: [], partial: [],
    onCancel: vi.fn(), onConfirm: vi.fn(), onGoToTask: vi.fn(),
    ...props,
  });
const render = (element: ReactElement) => renderToStaticMarkup(element);
const inRussian = (element: ReactElement) =>
  createElement(LocaleOverride, { locale: "ru" } as ComponentProps<typeof LocaleOverride>, element);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("getUnfinishedTrialTasks", () => {
  const tasks = [
    makeTask({ id: 11, question_type: "input" }),
    makeTask({ id: 12, question_type: "input" }),
    makeTask({ id: 13, question_type: "select" }),
    makeTask({ id: 14, question_type: "select" }),
    makeTask({ id: 15, question_type: "select", answer_mode: "written" }),
    makeTask({ id: 16, question_type: "mcq" }),
    makeTask({ id: 17, question_type: "tf" }),
  ];

  it("numbers the tasks from 1 and tells no answer from part of one", () => {
    const answers = { 11: "5", 12: " ", 13: '["A",""]', 14: '["A","C"]', 15: '["4",""]', 16: "" };
    expect(getUnfinishedTrialTasks(tasks, answers)).toEqual({ unanswered: [2, 6, 7], partial: [3, 5] });
  });

  it("is empty once every task has a full answer", () => {
    const answers = { 11: "5", 12: "7", 13: '["A","B"]', 14: '["A","C"]', 15: '["4","9"]', 16: "B", 17: "true" };
    expect(getUnfinishedTrialTasks(tasks, answers)).toEqual({ unanswered: [], partial: [] });
  });
});

describe("FinishTestDialog", () => {
  it("renders nothing while closed", () => {
    expect(render(dialog({ open: false, unanswered: [2] }))).toBe("");
  });

  it("asks first and lists the unanswered and partly answered tasks, each a way back to it", () => {
    const markup = render(dialog({ unanswered: [2, 7], partial: [4] }));
    expect(markup).toContain('role="alertdialog"');
    expect(markup).toContain('aria-labelledby="finish-test-title"');
    const words = text(markup);
    expect(words).toContain("Тестті аяқтайсыз ба?");
    expect(words).toContain("Жауап берілмеген тапсырмалар: 2");
    expect(words).toContain("Жауабы толық емес тапсырмалар: 1");
    expect(words).toContain("Жауапсыз тапсырмаға балл берілмейді.");
    for (const n of [2, 7, 4]) expect(markup).toContain(`aria-label="${n}-тапсырмаға өту"`);
    expect(words).toContain("Тестке оралу");
    expect(words).toContain("Бәрібір аяқтау");
    // The safe choice comes first; Enter on it does not send the test.
    expect(markup.indexOf("Тестке оралу")).toBeLessThan(markup.indexOf("Бәрібір аяқтау"));
  });

  it("only lists the kind of unfinished task there is", () => {
    const words = text(render(dialog({ unanswered: [3] })));
    expect(words).toContain("Жауап берілмеген тапсырмалар: 1");
    expect(words).not.toContain("толық емес");
  });

  it("just confirms when every task is answered", () => {
    const words = text(render(dialog({})));
    expect(words).toContain("Барлық тапсырмаға жауап бердіңіз.");
    expect(words).toContain("Тест аяқталған соң жауаптарды өзгерту мүмкін болмайды.");
    expect(words).toContain("Аяқтау");
    expect(words).not.toContain("Бәрібір");
    expect(words).not.toContain("тапсырмаға өту");
  });

  it("speaks Russian", () => {
    const words = text(render(inRussian(dialog({ unanswered: [5], partial: [6] }))));
    expect(words).toContain("Завершить тест?");
    expect(words).toContain("Задания без ответа: 1");
    expect(words).toContain("Задания с неполным ответом: 1");
    expect(words).toContain("Вернуться к тесту");
    expect(words).toContain("Всё равно завершить");
  });
});
