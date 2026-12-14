"use client";

import katex from "katex";
import React, { useMemo } from "react";

interface MathTextProps {
  text: string;
  className?: string;
  displayOnly?: boolean;
}

type Segment =
  | { kind: "text"; content: string }
  | { kind: "inline"; content: string }
  | { kind: "display"; content: string };

const MATH_TOKEN_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\$)[^$\n]+?\$)/g;

function splitMathSegments(input: string): Segment[] {
  const segments: Segment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  MATH_TOKEN_RE.lastIndex = 0;

  while ((match = MATH_TOKEN_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: "text", content: input.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith("$$") && token.endsWith("$$")) {
      segments.push({ kind: "display", content: token.slice(2, -2) });
    } else if (token.startsWith("\\[") && token.endsWith("\\]")) {
      segments.push({ kind: "display", content: token.slice(2, -2) });
    } else if (token.startsWith("\\(") && token.endsWith("\\)")) {
      segments.push({ kind: "inline", content: token.slice(2, -2) });
    } else if (token.startsWith("$") && token.endsWith("$")) {
      segments.push({ kind: "inline", content: token.slice(1, -1) });
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < input.length) {
    segments.push({ kind: "text", content: input.slice(lastIndex) });
  }
  return segments;
}

function renderKatexSafe(tex: string, displayMode: boolean): string {
  return katex.renderToString(tex, {
    displayMode,
    throwOnError: false,
    strict: false,
    trust: false,
  });
}

export function MathText({ text, className, displayOnly = false }: MathTextProps) {
  const rendered = useMemo(() => {
    if (!text) return [];
    if (displayOnly) {
      return [{ kind: "inline" as const, html: renderKatexSafe(text, false) }];
    }
    return splitMathSegments(text).map((seg) => {
      if (seg.kind === "text") {
        return { kind: "text" as const, content: seg.content };
      }
      return {
        kind: seg.kind,
        html: renderKatexSafe(seg.content, seg.kind === "display"),
      };
    });
  }, [text, displayOnly]);

  return (
    <span className={className}>
      {rendered.map((seg, idx) => {
        if (seg.kind === "text") {
          return <React.Fragment key={idx}>{seg.content}</React.Fragment>;
        }
        if (seg.kind === "display") {
          return (
            <span
              key={idx}
              className="my-2 block overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: seg.html }}
            />
          );
        }
        return <span key={idx} dangerouslySetInnerHTML={{ __html: seg.html }} />;
      })}
    </span>
  );
}
