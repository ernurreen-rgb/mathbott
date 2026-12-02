/**
 * The Excel export of one quiz game's breakdown: players, questions, and every answer as a
 * players × questions grid. Headers are in Kazakh, like the admin pages.
 */
import type { QuizSessionAnalysis } from "@/types";
import type { XlsxCell, XlsxSheet } from "./xlsx";

/** LaTeX a teacher can still read in a spreadsheet cell: \frac{a}{b} → a/b, \times → ×. */
export function plainMath(text: string): string {
  let value = text;
  for (let pass = 0; pass < 4 && /\\[dt]?frac\{/.test(value); pass++) {
    value = value.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1/$2");
  }
  return value
    .replace(/\\text\{([^{}]*)\}/g, "$1")
    .replace(/\\(?:times|cdot)/g, "×")
    .replace(/\\div/g, ":")
    .replace(/\\pi/g, "π")
    .replace(/\\sqrt\{([^{}]*)\}/g, "√($1)")
    .replace(/\^\{\\circ\}|\^\\circ/g, "°")
    .replace(/\\(?:left|right|,|;|!|quad)/g, "")
    .replace(/\\([a-zA-Z]+)/g, "$1")
    .replace(/[{}$]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const percent = (share: number | null) => (share === null ? null : Math.round(share * 100));

function correctAnswerText(question: QuizSessionAnalysis["questions"][number]): string {
  const right = question.choices.filter((choice) => choice.correct);
  if (!right.length) return plainMath(question.correct_answer);
  return right.map((choice) => `${choice.id} (${plainMath(choice.text)})`).join(", ");
}

function choicesText(question: QuizSessionAnalysis["questions"][number]): string {
  const parts = question.choices.map((choice) => `${choice.id}${choice.correct ? " ✓" : ""}: ${choice.count}`);
  for (const other of question.other_answers) parts.push(`${plainMath(other.answer)}${other.correct ? " ✓" : ""}: ${other.count}`);
  return parts.join(" · ");
}

export function buildQuizAnalysisSheets(data: QuizSessionAnalysis): XlsxSheet[] {
  const players: XlsxCell[][] = [[
    "Орын", "Лақап ат", "Аккаунт", "Ұпай", "Дұрыс", "Жауап", "Дәлдік, %", "Медиана, с",
    `Тез жауап (<${String(data.thresholds.fast_answer_seconds).replace(".", ",")} с)`, "Кеш", "Уақыт бітті",
    "Белгі", "Аяқтады", "Ұзақтығы, мин",
  ]];
  for (const player of data.players) {
    players.push([
      player.rank, player.nickname,
      player.email || player.account_nickname || (player.user_id === null ? "қонақ" : `#${player.user_id}`),
      player.score, player.correct, player.answers, percent(player.accuracy), player.median_time_seconds,
      player.fast_answers, player.late, player.timeouts, player.guessing ? "Тез басқан" : "",
      player.is_finished ? "иә" : "жоқ",
      player.duration_seconds === null ? null : Math.round((player.duration_seconds / 60) * 10) / 10,
    ]);
  }

  const questions: XlsxCell[][] = [[
    "№", "Сұрақ", "Дұрыс жауап", "Жауап", "Дұрыс", "Дәлдік, %", "Медиана, с", "Уақыт бітті", "Кеш", "Таңдаулар",
  ]];
  for (const question of data.questions) {
    questions.push([
      question.position + 1, plainMath(question.question_text), correctAnswerText(question), question.answers,
      question.correct, percent(question.accuracy), question.median_time_seconds, question.timeouts, question.late,
      choicesText(question),
    ]);
  }

  const cell = new Map(data.answers.map((answer) => [`${answer.participant_id}:${answer.question_id}`, answer]));
  const grid: XlsxCell[][] = [["Ойыншы", ...data.questions.map((question) => question.position + 1)]];
  for (const player of data.players) {
    grid.push([player.nickname, ...data.questions.map((question) => {
      const answer = cell.get(`${player.participant_id}:${question.question_id}`);
      if (!answer) return "";
      if (answer.timeout) return "— уақыт бітті";
      return `${plainMath(answer.answer)} ${answer.correct ? "✓" : "✗"} (${String(answer.time_seconds).replace(".", ",")} с)`;
    })]);
  }

  return [
    { name: "Ойыншылар", rows: players, columnWidths: [7, 24, 26, 9, 8, 8, 10, 11, 16, 7, 12, 13, 10, 13] },
    { name: "Сұрақтар", rows: questions, columnWidths: [5, 48, 22, 8, 8, 10, 11, 12, 7, 40] },
    { name: "Жауаптар", rows: grid, columnWidths: [24, ...data.questions.map(() => 16)] },
  ];
}

export function quizAnalysisFilename(data: QuizSessionAnalysis): string {
  const date = (data.session.started_at || data.session.created_at || "").slice(0, 10);
  const title = data.session.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").replace(/[. ]+$/g, "").slice(0, 80);
  return `Квиз ${data.session.session_id}${date ? ` ${date}` : ""}${title ? ` — ${title}` : ""}.xlsx`;
}
