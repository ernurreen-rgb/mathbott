import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { hostLabel } from "@/app/admin/statistics/_components/format";
import QuizSessionView from "@/app/admin/statistics/quizzes/[sessionId]/_components/QuizSessionView";
import { buildQuizAnalysisSheets, plainMath, quizAnalysisFilename } from "@/lib/quiz-analysis-export";
import type { QuizSessionAnalysis } from "@/types";

// The admin breakdown of one live quiz game (/admin/statistics/quizzes/[sessionId]) and its Excel export.

const analysis = (): QuizSessionAnalysis => ({
  session: {
    session_id: 59, quiz_id: 3, title: "Бөлшектер квизі", host_nickname: "Yera", status: "in_progress",
    shuffle_questions: true, created_at: "2026-11-28T07:08:46Z", started_at: "2026-11-28T07:10:44Z",
    finished_at: null, last_activity_at: "2026-11-28T07:16:19Z", stale: true,
  },
  summary: {
    questions: 2, players: 2, guests: 1, finished_players: 1, answers: 4, correct: 2, accuracy: 0.5,
    timeouts: 1, late: 1, median_time_seconds: 6, guessing_players: 1,
    first_answer_at: "2026-11-28T07:10:52Z", last_answer_at: "2026-11-28T07:16:19Z",
  },
  thresholds: { fast_answer_seconds: 1.5, guess_fast_share: 0.3, guess_min_answers: 5, stale_hours: 6 },
  questions: [
    {
      question_id: 6, position: 0, question_text: "\\frac{2}{3} + \\frac{1}{6} = ?", question_type: "mcq",
      time_limit_seconds: 30, options: [{ id: "A", text: "2/3" }, { id: "C", text: "\\frac{5}{6}" }],
      correct_answer: "C", answers: 2, correct: 1, accuracy: 0.5, median_time_seconds: 15.6, timeouts: 0, late: 1,
      choices: [{ id: "A", text: "2/3", count: 1, correct: false }, { id: "C", text: "\\frac{5}{6}", count: 1, correct: true }],
      other_answers: [],
    },
    {
      question_id: 7, position: 1, question_text: "0,5 \\times 4 = ?", question_type: "input", time_limit_seconds: 20,
      options: [], correct_answer: "2", answers: 2, correct: 1, accuracy: 0.25, median_time_seconds: 6, timeouts: 1, late: 0,
      choices: [], other_answers: [{ answer: "2", count: 1, correct: true }],
    },
  ],
  players: [
    {
      participant_id: 1, rank: 1, nickname: "Shatnik", user_id: null, account_nickname: null, score: 1500, answers: 2,
      correct: 2, accuracy: 1, is_finished: true, median_time_seconds: 18.2, fast_answers: 0, late: 1, timeouts: 0,
      guessing: false, joined_at: "2026-11-28T07:09:56Z", duration_seconds: 40,
    },
    {
      participant_id: 2, rank: 2, nickname: "Mbape", user_id: 40, account_nickname: "mbape", email: "mbape@example.test",
      score: 0, answers: 2, correct: 0, accuracy: 0, is_finished: false, median_time_seconds: 0.9, fast_answers: 1,
      late: 0, timeouts: 1, guessing: true, joined_at: "2026-11-28T07:10:00Z", duration_seconds: 75,
    },
  ],
  answers: [
    { participant_id: 1, question_id: 6, answer: "C", timeout: false, correct: true, time_seconds: 30.4, points: 500 },
    { participant_id: 1, question_id: 7, answer: "2", timeout: false, correct: true, time_seconds: 6, points: 1000 },
    { participant_id: 2, question_id: 6, answer: "A", timeout: false, correct: false, time_seconds: 0.9, points: 0 },
    { participant_id: 2, question_id: 7, answer: "", timeout: true, correct: false, time_seconds: 20.5, points: 0 },
  ],
});

const render = (props: Partial<Parameters<typeof QuizSessionView>[0]> = {}) =>
  renderToStaticMarkup(createElement(QuizSessionView, {
    data: analysis(), onFinish: () => {}, finishing: false, onExport: () => {}, exporting: false, ...props,
  }));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("plainMath (task text in a spreadsheet cell)", () => {
  it("turns the common LaTeX into readable text", () => {
    expect(plainMath("\\frac{2}{3} + \\frac{1}{6} = ?")).toBe("2/3 + 1/6 = ?");
    expect(plainMath("0,5 \\times 4 \\div 2")).toBe("0,5 × 4 : 2");
    expect(plainMath("\\text{1 2/3-ті бұрыс бөлшекке айналдыр}")).toBe("1 2/3-ті бұрыс бөлшекке айналдыр");
    expect(plainMath("18^\\circ = \\frac{\\pi}{10}")).toBe("18° = π/10");
  });
});

describe("quiz game Excel export", () => {
  it("has players, questions and a players × questions answer grid", () => {
    const [players, questions, grid] = buildQuizAnalysisSheets(analysis());
    expect([players.name, questions.name, grid.name]).toEqual(["Ойыншылар", "Сұрақтар", "Жауаптар"]);
    expect(players.rows[0][8]).toBe("Тез жауап (<1,5 с)");
    expect(players.rows[1].slice(0, 7)).toEqual([1, "Shatnik", "қонақ", 1500, 2, 2, 100]);
    expect(players.rows[2].slice(0, 3)).toEqual([2, "Mbape", "mbape@example.test"]);
    expect(players.rows[2].slice(11, 14)).toEqual(["Тез басқан", "жоқ", 1.3]);
    expect(questions.rows[1].slice(0, 3)).toEqual([1, "2/3 + 1/6 = ?", "C (5/6)"]);
    expect(questions.rows[1][9]).toBe("A: 1 · C ✓: 1");
    expect(questions.rows[2][9]).toBe("2 ✓: 1");
    expect(grid.rows).toEqual([
      ["Ойыншы", 1, 2],
      ["Shatnik", "C ✓ (30,4 с)", "2 ✓ (6 с)"],
      ["Mbape", "A ✗ (0,9 с)", "— уақыт бітті"],
    ]);
  });

  it("names the file after the game", () => {
    expect(quizAnalysisFilename(analysis())).toBe("Квиз 59 2026-11-28 — Бөлшектер квизі.xlsx");
  });
});

describe("who hosted the game", () => {
  it("is the nickname, with the email when the viewer may see it", () => {
    expect(hostLabel("Yera", "yera@example.test")).toEqual({ main: "Yera", sub: "yera@example.test" });
    expect(hostLabel("Yera", undefined)).toEqual({ main: "Yera", sub: null });
    expect(hostLabel(null, "teacher@example.test")).toEqual({ main: "teacher@example.test", sub: null });
    expect(hostLabel("  ", null)).toEqual({ main: null, sub: null });
  });

  it("shows on the game page", () => {
    const withEmail = analysis();
    withEmail.session.host_email = "yera@example.test";
    expect(text(render({ data: withEmail }))).toContain("жүргізуші Yera (yera@example.test)");
    const emailOnly = analysis();
    emailOnly.session.host_nickname = null;
    emailOnly.session.host_email = "teacher@example.test";
    expect(text(render({ data: emailOnly }))).toContain("жүргізуші teacher@example.test");
    expect(text(render())).toContain("жүргізуші Yera ·");
  });
});

describe("QuizSessionView", () => {
  it("shows the game, its open state and the finish and export actions", () => {
    const words = text(render());
    expect(words).toContain("Бөлшектер квизі");
    expect(words).toContain("Ойын #59");
    expect(words).toContain("сұрақтар араласқан");
    expect(words).toContain("Жүріп жатыр");
    expect(words).toContain("6 сағаттан астам қозғалыссыз");
    expect(words).toContain("Ойынды аяқтау");
    expect(words).toContain("Excel жүктеу");
    expect(words).toContain("5 мин 27 с"); // first to last answer
  });

  it("lists questions with what was chosen and players with their flags", () => {
    const markup = render();
    expect(markup).toContain('data-hard="true"');
    expect(text(markup)).toContain("A: 1");
    expect(text(markup)).toContain("C: 1");
    expect(text(markup)).toContain("Тез басқан");
    expect(text(markup)).toContain("Аяқтамады");
    expect(text(markup)).toContain("mbape@example.test");
    expect(text(markup)).toContain("қонақ");
  });

  it("has no finish button once the game is over", () => {
    expect(text(render({ onFinish: null }))).not.toContain("Ойынды аяқтау");
  });
});
