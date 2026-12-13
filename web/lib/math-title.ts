// Lightweight parser for inline math expressions inside CMS titles, descriptions, and guides
// (e.g. "sin^2 α + cos^2 α = 1 және туынды тепе-теңдіктер", "(sin α ± cos α)^2", "(a + b)²", "π/2 ± α").
// Renders using KaTeX_Main / KaTeX_Math fonts already loaded via mathlive/static.css.

export type MathInlineNode =
  | { type: "roman"; text: string }
  | { type: "italic"; text: string }
  | { type: "op"; text: string }
  | { type: "sup"; children: MathInlineNode[] }
  | { type: "sub"; children: MathInlineNode[] }
  | { type: "sqrt"; children: MathInlineNode[] };

export type MathTextSegment =
  | { type: "text"; text: string }
  | { type: "math"; raw: string; nodes: MathInlineNode[]; nowrap: boolean };

const MATH_FUNCTIONS = new Set([
  "sin",
  "cos",
  "tan",
  "tg",
  "ctg",
  "cot",
  "sec",
  "csc",
  "arcsin",
  "arccos",
  "arctan",
  "arctg",
  "arcctg",
  "sinh",
  "cosh",
  "tanh",
  "log",
  "ln",
  "lg",
  "lim",
  "max",
  "min",
  "mod",
  "det",
  "exp",
  "const",
]);

const UNICODE_SUP_MAP: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "ⁿ": "n",
  "⁻": "-",
  "⁺": "+",
};

const UNICODE_SUB_MAP: Record<string, string> = {
  "₀": "0",
  "₁": "1",
  "₂": "2",
  "₃": "3",
  "₄": "4",
  "₅": "5",
  "₆": "6",
  "₇": "7",
  "₈": "8",
  "₉": "9",
  "ₙ": "n",
};

const LATEX_SYMBOLS: Array<[RegExp, string]> = [
  [/\\alpha\b/g, "α"],
  [/\\beta\b/g, "β"],
  [/\\gamma\b/g, "γ"],
  [/\\delta\b/g, "δ"],
  [/\\Delta\b/g, "Δ"],
  [/\\theta\b/g, "θ"],
  [/\\phi\b|\\varphi\b/g, "φ"],
  [/\\lambda\b/g, "λ"],
  [/\\omega\b/g, "ω"],
  [/\\pi\b/g, "π"],
  [/\\pm\b/g, "±"],
  [/\\mp\b/g, "∓"],
  [/\\le\b|\\leq\b/g, "≤"],
  [/\\ge\b|\\geq\b/g, "≥"],
  [/\\ne\b|\\neq\b/g, "≠"],
  [/\\approx\b/g, "≈"],
  [/\\cdot\b/g, "·"],
  [/\\times\b/g, "×"],
  [/\\div\b/g, "÷"],
  [/\\infty\b/g, "∞"],
  [/\\in\b/g, "∈"],
  [/\\to\b|\\rightarrow\b/g, "→"],
  [/\\circ\b/g, "°"],
  [/\\degree\b/g, "°"],
  [/\\(arcsin|arccos|arctan|arctg|arcctg|sin|cos|tan|tg|ctg|cot|log|ln|lg|lim|max|min)\b/g, "$1"],
  [/\\operatorname\{([A-Za-z]+)\}/g, "$1"],
];

const HAS_CYRILLIC = /[\u0400-\u04FF]/;
const GREEK_LOWER = /[αβγδεζηθικλμνξοπρστυφχψω]/;
const UNICODE_SUP_RUN = /[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ⁻⁺]+/g;
const UNICODE_SUB_RUN = /[₀₁₂₃₄₅₆₇₈₉ₙ]+/g;
const MATH_SIGNAL =
  /[αβγδεζηθικλμνξοπρστυφχψωΔπ±∓≤≥≠≈×÷·∞√∈→^_=<>⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ₀₁₂₃₄₅₆₇₈₉ₙ]|^(?:arcsin|arccos|arctan|arctg|arcctg|sin|cos|tan|tg|ctg|cot|log|ln|lg|lim)$/i;

/** Normalize LaTeX commands and Unicode super/subscripts inside plain title text. */
function normalizeTitleMath(input: string): string {
  let out = input;
  // Unwrap inline $...$ or \(...\) delimiters if pasted from LaTeX.
  out = out.replace(/\\\(([^)]+)\\\)/g, "$1");
  out = out.replace(/\$([^$]+)\$/g, "$1");
  // Simple \frac{a}{b} -> a/b for inline title readability.
  out = out.replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g, "$1/$2");
  // \sqrt{x} -> √x or √(x)
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, (_, inner: string) =>
    inner.length <= 2 ? `√${inner}` : `√(${inner})`,
  );
  for (const [re, replacement] of LATEX_SYMBOLS) {
    out = out.replace(re, replacement);
  }
  // Convert Unicode superscripts (², ³) and subscripts (₁, ₙ) into ^{...} / _{...}
  out = out.replace(UNICODE_SUP_RUN, (run) => {
    const mapped = [...run].map((ch) => UNICODE_SUP_MAP[ch] ?? ch).join("");
    return mapped.length === 1 ? `^${mapped}` : `^{${mapped}}`;
  });
  out = out.replace(UNICODE_SUB_RUN, (run) => {
    const mapped = [...run].map((ch) => UNICODE_SUB_MAP[ch] ?? ch).join("");
    return mapped.length === 1 ? `_${mapped}` : `_{${mapped}}`;
  });
  return out;
}

/** Whether a whitespace-separated token belongs to a math expression. */
function isMathToken(raw: string): boolean {
  const token = raw.trim();
  if (!token) return false;
  if (HAS_CYRILLIC.test(token)) return false;

  const core = token.replace(/^[,;:]+|[,;:.!?]+$/g, "");
  if (!core) return false;

  // Reject en-dash ranges like "0°–90°" or Roman numeral ranges like "II–IV"
  if (/–/.test(core)) return false;
  if (/^[A-Z]{2,}$/.test(core)) return false;

  if (MATH_SIGNAL.test(core)) return true;

  // Parenthesized math fragment like "(a", "b)^2", "(sin", "cos", "2α)"
  if (/^[(\[{]+(?:[A-Za-zα-ωΑ-Ω0-9^_+\-−*/=±∓≤≥≠≈·×÷°.,;]+)[)\]}]*$|^(?:[A-Za-zα-ωΑ-Ω0-9^_+\-−*/=±∓≤≥≠≈·×÷°.,;]+)[)\]}]+$/.test(core)) {
    const inner = core.replace(/[()[\]{}]/g, "");
    if (!inner || /^[A-Z]{2,}$/.test(inner)) return false;
    if (MATH_SIGNAL.test(inner)) return true;
    if (MATH_FUNCTIONS.has(inner.toLowerCase())) return true;
    if (/^[+-]?\d*[A-Za-z]'?$/.test(inner) && inner.replace(/^[+-]?\d+|'$/g, "").length === 1) return true;
    if (/[+\-−*/=^_]/.test(inner)) return true;
  }

  // Known math function (possibly prefixed with digits like 2sin, 3cos, -tg)
  const fnMatch = core.match(/^[+-]?\d*([A-Za-z]+)(?:\^.+|_.+)?$/);
  if (fnMatch && MATH_FUNCTIONS.has(fnMatch[1].toLowerCase())) return true;

  // Single algebraic variable or coefficient+variable (a, b, x, y, 2x, 3a, f')
  if (/^[+-]?\d*[A-Za-z]'?$/.test(core) && core.replace(/^[+-]?\d+|'$/g, "").length === 1) {
    return true;
  }

  return false;
}

/** Operators/numbers that bridge adjacent math tokens (e.g. "+", "-", "−", "=", "1", "0", "±"). */
function isMathConnector(raw: string): boolean {
  const core = raw.trim().replace(/[,;:.!?]+$/g, "");
  return /^(?:[+\-−=±∓·×÷/<>≤≥≠≈|]+|[+-]?\d+(?:[.,]\d+)?°?)$/.test(core);
}

/** Parse the inside of a math expression into KaTeX-ready roman/italic/op/sup/sub/sqrt nodes. */
function parseMathNodes(expr: string): MathInlineNode[] {
  const nodes: MathInlineNode[] = [];
  let i = 0;

  const readGroup = (start: number): { content: string; next: number } => {
    if (start >= expr.length) return { content: "", next: start };
    if (expr[start] === "{") {
      let depth = 0;
      for (let j = start; j < expr.length; j += 1) {
        if (expr[j] === "{") depth += 1;
        else if (expr[j] === "}") {
          depth -= 1;
          if (depth === 0) return { content: expr.slice(start + 1, j), next: j + 1 };
        }
      }
      return { content: expr.slice(start + 1), next: expr.length };
    }
    if (expr[start] === "(") {
      let depth = 0;
      for (let j = start; j < expr.length; j += 1) {
        if (expr[j] === "(") depth += 1;
        else if (expr[j] === ")") {
          depth -= 1;
          if (depth === 0) return { content: expr.slice(start + 1, j), next: j + 1 };
        }
      }
      return { content: expr.slice(start + 1), next: expr.length };
    }
    const m = expr.slice(start).match(/^(?:[+-]?\d+|[A-Za-zα-ωΑ-Ω])/);
    if (m) return { content: m[0], next: start + m[0].length };
    return { content: expr[start], next: start + 1 };
  };

  while (i < expr.length) {
    const ch = expr[i];

    if (ch === "^" && i + 1 < expr.length) {
      const { content, next } = readGroup(i + 1);
      nodes.push({ type: "sup", children: parseMathNodes(content) });
      i = next;
      continue;
    }

    if (ch === "_" && i + 1 < expr.length) {
      const { content, next } = readGroup(i + 1);
      nodes.push({ type: "sub", children: parseMathNodes(content) });
      i = next;
      continue;
    }

    if (ch === "√" && i + 1 < expr.length) {
      const { content, next } = readGroup(i + 1);
      nodes.push({ type: "sqrt", children: parseMathNodes(content) });
      i = next;
      continue;
    }

    if (/\s/.test(ch)) {
      let j = i + 1;
      while (j < expr.length && /\s/.test(expr[j])) j += 1;
      nodes.push({ type: "roman", text: " " });
      i = j;
      continue;
    }

    // Binary / relation operators
    if (
      /[+=±∓≤≥≠≈<>·×÷−]/.test(ch) ||
      (ch === "-" && i > 0 && expr[i - 1] !== "(" && expr[i - 1] !== "^" && expr[i - 1] !== "_")
    ) {
      nodes.push({ type: "op", text: ch === "-" ? "−" : ch });
      i += 1;
      continue;
    }

    if (/[A-Za-z]/.test(ch)) {
      let j = i + 1;
      while (j < expr.length && /[A-Za-z]/.test(expr[j])) j += 1;
      const word = expr.slice(i, j);
      if (MATH_FUNCTIONS.has(word.toLowerCase())) {
        nodes.push({ type: "roman", text: word });
      } else {
        nodes.push({ type: "italic", text: word });
      }
      i = j;
      continue;
    }

    if (GREEK_LOWER.test(ch)) {
      nodes.push({ type: ch === "π" ? "roman" : "italic", text: ch });
      i += 1;
      continue;
    }

    let j = i + 1;
    while (j < expr.length && !/[\s^_√+=±∓≤≥≠≈<>·×÷−\-A-Za-zα-ω]/.test(expr[j])) {
      j += 1;
    }
    nodes.push({ type: "roman", text: expr.slice(i, j).replace(/-/g, "−") });
    i = j;
  }

  // Collapse explicit spaces immediately around binary operators so "a+b" and "a + b"
  // get identical textbook operator spacing via CSS.
  const cleaned: MathInlineNode[] = [];
  for (let k = 0; k < nodes.length; k += 1) {
    const cur = nodes[k];
    const prev = cleaned[cleaned.length - 1];
    const next = nodes[k + 1];
    if (cur.type === "roman" && cur.text === " ") {
      if (prev?.type === "op" || next?.type === "op") continue;
    }
    cleaned.push(cur);
  }

  return cleaned;
}

/**
 * Splits a title/description string into plain text and structured math segments.
 * Plain strings without math syntax return a single `{ type: "text" }` segment.
 */
export function parseMathTitle(input: string): MathTextSegment[] {
  if (!input) return [];
  const normalized = normalizeTitleMath(input);

  // Fast exit: no math signal anywhere in the string.
  if (
    !MATH_SIGNAL.test(normalized) &&
    !/\b(?:arcsin|arccos|arctan|arctg|arcctg|sin|cos|tan|tg|ctg|cot|log|ln|lg)\b/i.test(normalized)
  ) {
    return [{ type: "text", text: input }];
  }

  const rawTokens = normalized.split(/(\s+)/);
  const kinds: Array<"space" | "math" | "connector" | "text"> = rawTokens.map((tok) => {
    if (!tok) return "text";
    if (/^\s+$/.test(tok)) return "space";
    if (isMathToken(tok)) return "math";
    if (isMathConnector(tok)) return "connector";
    return "text";
  });

  // Promote operators/numbers that sit immediately adjacent to a math token
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < kinds.length; i += 1) {
      if (kinds[i] !== "connector") continue;
      let prev = i - 1;
      while (prev >= 0 && kinds[prev] === "space" && !rawTokens[prev].includes("\n")) prev -= 1;
      let next = i + 1;
      while (next < kinds.length && kinds[next] === "space" && !rawTokens[next].includes("\n")) next += 1;
      const prevMath = prev >= 0 && kinds[prev] === "math";
      const nextMath = next < kinds.length && kinds[next] === "math";
      const prevEndsComma = prev >= 0 && /[,;:!?]$/.test(rawTokens[prev]);
      if ((prevMath && !prevEndsComma) || nextMath) {
        kinds[i] = "math";
        changed = true;
      }
    }
  }

  const segments: MathTextSegment[] = [];
  let i = 0;

  while (i < rawTokens.length) {
    if (kinds[i] === "math") {
      let end = i;
      while (end < rawTokens.length) {
        if (kinds[end] === "math") {
          const endsWithListPunct = /[,;:]$/.test(rawTokens[end]);
          end += 1;
          if (endsWithListPunct) break;
          continue;
        }
        if (
          kinds[end] === "space" &&
          !rawTokens[end].includes("\n") &&
          end + 1 < rawTokens.length &&
          kinds[end + 1] === "math"
        ) {
          end += 1;
          continue;
        }
        break;
      }

      let mathRaw = rawTokens.slice(i, end).join("");
      let leadingPunct = "";
      let trailingPunct = "";

      // Peel unbalanced leading "(" (e.g. "(sin 2α, cos 2α, tg 2α)" where "(" opens a list)
      if (mathRaw.startsWith("(") && !mathRaw.includes(")")) {
        leadingPunct = "(";
        mathRaw = mathRaw.slice(1);
      }

      const trailingMatch = mathRaw.match(/([,;:.!?]+)$/);
      if (trailingMatch) {
        trailingPunct = trailingMatch[1];
        mathRaw = mathRaw.slice(0, -trailingPunct.length);
      }

      // Peel unbalanced trailing ")" (closing a parenthesized list like "tg 2α)")
      if (mathRaw.endsWith(")") && !mathRaw.includes("(")) {
        trailingPunct = ")" + trailingPunct;
        mathRaw = mathRaw.slice(0, -1);
      }

      if (leadingPunct) {
        const last = segments[segments.length - 1];
        if (last && last.type === "text") last.text += leadingPunct;
        else segments.push({ type: "text", text: leadingPunct });
      }

      if (mathRaw) {
        segments.push({
          type: "math",
          raw: mathRaw,
          nodes: parseMathNodes(mathRaw),
          // Keep compact formulas intact on one line so "(sin α ± cos α)²" never breaks mid-expression
          nowrap: mathRaw.length <= 24,
        });
      }

      if (trailingPunct) {
        segments.push({ type: "text", text: trailingPunct });
      }
      i = end;
    } else {
      let textBuf = rawTokens[i];
      i += 1;
      while (i < rawTokens.length && kinds[i] !== "math") {
        textBuf += rawTokens[i];
        i += 1;
      }
      if (textBuf) {
        const last = segments[segments.length - 1];
        if (last && last.type === "text") last.text += textBuf;
        else segments.push({ type: "text", text: textBuf });
      }
    }
  }

  return segments;
}
