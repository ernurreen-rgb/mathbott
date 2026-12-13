"use client";

import MathFieldInput from "@/components/ui/MathFieldInput";
import { useI18n } from "@/lib/i18n/provider";

interface StudentMathAnswerInputProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  compact?: boolean;
  autoFocus?: boolean;
}

export default function StudentMathAnswerInput({
  value,
  onChange,
  disabled = false,
  placeholder: placeholderProp,
  ariaLabel: ariaLabelProp,
  className = "",
  compact = false,
  autoFocus = false,
}: StudentMathAnswerInputProps) {
  const { t } = useI18n();
  const placeholder = placeholderProp ?? t("answer.placeholder");
  const ariaLabel = ariaLabelProp ?? t("answer.mathAria");
  return (
    <div className="relative w-full">
      {!value && placeholder && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-1/2 z-10 -translate-y-1/2 font-medium ${
            compact ? "left-3 text-sm" : "left-4 text-base"
          }`}
          style={{ color: "var(--qmu-muted)" }}
        >
          {placeholder}
        </span>
      )}
      <MathFieldInput
        value={value}
        onChange={onChange}
        readOnly={disabled}
        ariaLabel={ariaLabel}
        autoFocus={autoFocus}
        defaultMode="math"
        smartMode={false}
        virtualKeyboardPolicy="auto"
        virtualKeyboardPreset="student"
        openVirtualKeyboardOnFocus={false}
        className={`${compact ? "student-math-answer-input--compact" : "student-math-answer-input"} ${className}`.trim()}
      />
    </div>
  );
}
