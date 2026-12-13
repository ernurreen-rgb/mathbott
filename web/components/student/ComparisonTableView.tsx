"use client";

import MathRender from "@/components/ui/MathRender";
import type { ComparisonTaskParts } from "@/lib/comparison-task";

interface ComparisonTableViewProps {
  parts: ComparisonTaskParts;
  compact?: boolean;
  className?: string;
}

export default function ComparisonTableView({
  parts,
  compact = false,
  className = "",
}: ComparisonTableViewProps) {
  return (
    <div className={`w-full space-y-2.5 ${className}`.trim()}>
      {parts.condition ? (
        <div
          className={`min-w-0 flex flex-col items-center justify-center text-center font-semibold text-qmu-fg break-words ${
            compact ? "text-sm leading-snug" : "leading-relaxed"
          }`}
        >
          <MathRender latex={parts.condition} />
        </div>
      ) : null}

      <div className="qmu-comparison-box w-full overflow-hidden rounded-xl border border-qmu-border bg-qmu-surface">
        <div className="qmu-comparison-head qmu-comparison-divider grid grid-cols-2 divide-x divide-qmu-border border-b border-qmu-border bg-qmu-surface-2">
          <div
            className={`text-center font-bold tracking-wide text-qmu-fg-2 ${
              compact ? "px-2 py-1 text-xs" : "px-3 py-2 text-xs sm:text-sm"
            }`}
          >
            A
          </div>
          <div
            className={`text-center font-bold tracking-wide text-qmu-fg-2 ${
              compact ? "px-2 py-1 text-xs" : "px-3 py-2 text-xs sm:text-sm"
            }`}
          >
            B
          </div>
        </div>
        <div className="qmu-comparison-divider grid grid-cols-2 divide-x divide-qmu-border">
          <div
            className={`min-w-0 flex items-center justify-center text-center break-words font-medium text-qmu-fg ${
              compact ? "px-2.5 py-2 text-sm" : "px-3 py-3 sm:px-4 sm:py-4"
            }`}
          >
            <MathRender latex={parts.columnA} />
          </div>
          <div
            className={`min-w-0 flex items-center justify-center text-center break-words font-medium text-qmu-fg ${
              compact ? "px-2.5 py-2 text-sm" : "px-3 py-3 sm:px-4 sm:py-4"
            }`}
          >
            <MathRender latex={parts.columnB} />
          </div>
        </div>
      </div>
    </div>
  );
}
