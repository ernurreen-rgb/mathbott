"use client";

import { Fragment, useMemo } from "react";

import { parseMathTitle, type MathInlineNode } from "@/lib/math-title";

function renderNodes(nodes: MathInlineNode[], keyPrefix: string) {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case "roman":
        return <Fragment key={key}>{node.text}</Fragment>;
      case "italic":
        return (
          <span key={key} className="qmu-math-var">
            {node.text}
          </span>
        );
      case "op":
        return (
          <span key={key} className="qmu-math-op">
            {node.text}
          </span>
        );
      case "sup":
        return (
          <sup key={key} className="qmu-math-sup">
            {renderNodes(node.children, `${key}-sup`)}
          </sup>
        );
      case "sub":
        return (
          <sub key={key} className="qmu-math-sub">
            {renderNodes(node.children, `${key}-sub`)}
          </sub>
        );
      case "sqrt":
        return (
          <span key={key} className="qmu-math-sqrt">
            <span aria-hidden="true">√</span>
            <span className="qmu-math-radicand">{renderNodes(node.children, `${key}-sqrt`)}</span>
          </span>
        );
    }
  });
}

/**
 * Renders plain curriculum text (lesson titles, section names, descriptions, guides)
 * with textbook KaTeX typography for inline formulas like "sin^2 α + cos^2 α = 1" or "(a + b)²".
 */
export default function MathText({ text, className }: { text: string; className?: string }) {
  const segments = useMemo(() => parseMathTitle(text), [text]);

  return (
    <span className={className}>
      {segments.map((seg, idx) =>
        seg.type === "text" ? (
          <Fragment key={idx}>{seg.text}</Fragment>
        ) : (
          <span key={idx} className={`qmu-math${seg.nowrap ? " whitespace-nowrap" : ""}`}>
            {renderNodes(seg.nodes, `m-${idx}`)}
          </span>
        ),
      )}
    </span>
  );
}
