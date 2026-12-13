import { describe, expect, it } from "vitest";

import { parseMathTitle, type MathInlineNode } from "@/lib/math-title";

function flattenNodes(nodes: MathInlineNode[]): string {
  return nodes
    .map((n) => {
      if (n.type === "sup") return `^(${flattenNodes(n.children)})`;
      if (n.type === "sub") return `_(${flattenNodes(n.children)})`;
      if (n.type === "sqrt") return `√(${flattenNodes(n.children)})`;
      if (n.type === "italic") return `<i>${n.text}</i>`;
      if (n.type === "op") return ` ${n.text} `;
      return n.text;
    })
    .join("");
}

describe("parseMathTitle", () => {
  it("formats trigonometric identities with real superscripts and italic Greek", () => {
    const parts = parseMathTitle("sin^2 α + cos^2 α = 1 және туынды тепе-теңдіктер");
    expect(parts[0]).toMatchObject({ type: "math", raw: "sin^2 α + cos^2 α = 1", nowrap: true });
    if (parts[0].type === "math") {
      expect(flattenNodes(parts[0].nodes)).toBe("sin^(2) <i>α</i> + cos^(2) <i>α</i> = 1");
    }
    expect(parts[1]).toEqual({ type: "text", text: " және туынды тепе-теңдіктер" });
  });

  it("keeps parenthesized formulas unbroken and formats ^2 as superscript", () => {
    const parts = parseMathTitle("Біртекті бөлшектер және (sin α ± cos α)^2");
    expect(parts).toHaveLength(2);
    expect(parts[0]).toEqual({ type: "text", text: "Біртекті бөлшектер және " });
    expect(parts[1]).toMatchObject({ type: "math", raw: "(sin α ± cos α)^2", nowrap: true });
    if (parts[1].type === "math") {
      expect(flattenNodes(parts[1].nodes)).toBe("(sin <i>α</i> ± cos <i>α</i>)^(2)");
    }
  });

  it("handles Unicode superscripts and converts ASCII minus in (a - b)²", () => {
    const parts = parseMathTitle("Айырымның квадраты (a - b)²");
    expect(parts[0]).toEqual({ type: "text", text: "Айырымның квадраты " });
    expect(parts[1]).toMatchObject({ type: "math", nowrap: true });
    if (parts[1].type === "math") {
      expect(flattenNodes(parts[1].nodes)).toBe("(<i>a</i> − <i>b</i>)^(2)");
    }
  });

  it("separates comma-delimited formulas like tg α, ctg α and parenthesized lists", () => {
    const tg = parseMathTitle("tg α, ctg α және квадраттық қатынастар");
    expect(tg.filter((p) => p.type === "math").map((p) => p.raw)).toEqual(["tg α", "ctg α"]);

    const list = parseMathTitle("Қос бұрыш формулалары (sin 2α, cos 2α, tg 2α)");
    expect(list.filter((p) => p.type === "math").map((p) => p.raw)).toEqual(["sin 2α", "cos 2α", "tg 2α"]);
    expect(list[0]).toEqual({ type: "text", text: "Қос бұрыш формулалары (" });
    expect(list[list.length - 1]).toEqual({ type: "text", text: ")" });
  });

  it("leaves plain Kazakh titles, degree ranges, and Roman numerals untouched", () => {
    expect(parseMathTitle("Тепе-теңдіктер мен ҚКФ арқылы ықшамдау")).toEqual([
      { type: "text", text: "Тепе-теңдіктер мен ҚКФ арқылы ықшамдау" },
    ]);
    expect(parseMathTitle("II–IV ширек және теріс бұрыштардың мәндері")).toEqual([
      { type: "text", text: "II–IV ширек және теріс бұрыштардың мәндері" },
    ]);
    expect(parseMathTitle("0°–90° негізгі кестелік мәндер")).toEqual([
      { type: "text", text: "0°–90° негізгі кестелік мәндер" },
    ]);
  });

  it("handles pi fractions and subtraction cleanly", () => {
    const parts = parseMathTitle("π/2 ± α және 3π/2 ± α (кофункцияға ауысу)");
    expect(parts.filter((p) => p.type === "math").map((p) => p.raw)).toEqual(["π/2 ± α", "3π/2 ± α"]);
  });

  it("preserves newlines in multi-line section guides", () => {
    const guide = "Негізгі тепе-теңдік:\n1. sin^2 α + cos^2 α = 1\n2. tg α · ctg α = 1";
    const parts = parseMathTitle(guide);
    const reconstructed = parts.map((p) => (p.type === "text" ? p.text : p.raw)).join("");
    expect(reconstructed).toContain("\n1. ");
    expect(reconstructed).toContain("\n2. ");
    expect(parts.filter((p) => p.type === "math").length).toBeGreaterThanOrEqual(2);
  });
});
