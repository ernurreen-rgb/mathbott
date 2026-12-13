"use client";
import Icon from "@/components/ui/Icon";


import MathFieldInput from "@/components/ui/MathFieldInput";

interface AcceptedAnswersEditorProps {
  value?: string[] | null;
  onChange: (answers: string[]) => void;
  disabled?: boolean;
  className?: string;
}

export const normalizeAcceptedAnswers = (answers?: string[] | null): string[] => {
  const seen = new Set<string>();
  return (answers || [])
    .map((answer) => answer.trim())
    .filter((answer) => {
      if (!answer || seen.has(answer)) return false;
      seen.add(answer);
      return true;
    })
    .slice(0, 20);
};

export default function AcceptedAnswersEditor({
  value,
  onChange,
  disabled = false,
  className = "",
}: AcceptedAnswersEditorProps) {
  const answers = Array.isArray(value) ? value : [];

  const updateAnswer = (index: number, answer: string) => {
    const next = [...answers];
    next[index] = answer;
    onChange(next);
  };

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-qmu-fg-2">Қосымша қабылданатын жауаптар</div>
          <div className="mt-1 text-xs text-qmu-muted">
            Негізгі жауаптан басқа дұрыс деп саналатын жазбалар. Ең көбі 20.
          </div>
        </div>
        <button
          type="button"
          disabled={disabled || answers.length >= 20}
          onClick={() => onChange([...answers, ""])}
          className="shrink-0 rounded-xl border border-qmu-brand-line bg-qmu-brand-soft px-3 py-2 text-sm font-bold text-qmu-brand-ink hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Icon name="plus" /> Жауап
        </button>
      </div>

      {answers.length > 0 && (
        <div className="mt-3 space-y-2">
          {answers.map((answer, index) => (
            <div key={index} className="flex items-center gap-2">
              <MathFieldInput
                value={answer}
                onChange={(next) => updateAnswer(index, next)}
                readOnly={disabled}
                className="min-w-0 flex-1 rounded-xl border border-qmu-border bg-qmu-surface px-3 py-2 text-qmu-fg"
                placeholder={`Балама жауап ${index + 1}`}
              />
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(answers.filter((_, answerIndex) => answerIndex !== index))}
                aria-label={`Балама жауапты жою ${index + 1}`}
                className="rounded-xl border border-qmu-danger-line bg-qmu-danger-soft px-3 py-2 text-qmu-danger hover:opacity-90 disabled:opacity-50"
              >
                <Icon name="close" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
