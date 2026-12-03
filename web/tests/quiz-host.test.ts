import { describe, expect, it } from "vitest";

import { translate } from "@/lib/i18n/translate";
import { unfinishedPlayers } from "@/lib/quiz-host";

// Ending a live game while players are still answering (/quiz/host/[sessionId]).

const players = (finished: number, playing: number) => [
  ...Array.from({ length: finished }, () => ({ is_finished: true })),
  ...Array.from({ length: playing }, () => ({ is_finished: false })),
];

describe("ending a game early", () => {
  it("counts the players who have not finished", () => {
    expect(unfinishedPlayers(players(38, 18))).toEqual({ count: 18, total: 56 });
    expect(unfinishedPlayers(players(5, 0))).toEqual({ count: 0, total: 5 });
    expect(unfinishedPlayers([])).toEqual({ count: 0, total: 0 });
  });

  it("tells the host how many would be cut off, in both languages", () => {
    expect(translate("kk", "host.confirmFinishUnfinished", { count: 18, total: 56 }))
      .toBe("18 оқушы әлі аяқтаған жоқ (барлығы 56). Қазір тоқтатсаңыз, олар қалған сұрақтарға жауап бере алмайды. Бәрібір ойынды тоқтатасыз ба?");
    expect(translate("ru", "host.confirmFinishUnfinished", { count: 1, total: 30 }))
      .toMatch(/^Ещё не закончил 1 ученик из 30\. .*он не сможет/);
    expect(translate("ru", "host.confirmFinishUnfinished", { count: 3, total: 30 })).toMatch(/^Ещё не закончили 3 ученика из 30/);
    expect(translate("ru", "host.confirmFinishUnfinished", { count: 18, total: 56 })).toMatch(/^Ещё не закончили 18 учеников из 56/);
    expect(translate("ru", "host.confirmFinishUnfinished", { count: 21, total: 56 })).toMatch(/^Ещё не закончил 21 ученик из 56/);
  });
});
