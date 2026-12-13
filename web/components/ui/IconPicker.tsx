"use client";

import Icon, { resolveIconName, type IconName } from "./Icon";

const options: Array<{ name: IconName; label: string }> = [
  { name: "book", label: "Кітап" }, { name: "graduation", label: "Оқу" },
  { name: "layers", label: "Бөлімдер" }, { name: "test", label: "Тест" },
  { name: "quiz", label: "Квиз" }, { name: "compass", label: "Бағыт" },
  { name: "star", label: "Жұлдыз" }, { name: "bolt", label: "Ұпай" },
  { name: "trophy", label: "Кубок" }, { name: "award", label: "Жетістік" },
];

export default function IconPicker({ value, onChange, label = "Белгіше" }: {
  value: string; onChange: (value: string) => void; label?: string;
}) {
  return (
    <span className="flex items-center gap-3">
      <Icon name={resolveIconName(value, "book")} size={24} className="text-qmu-brand-ink" />
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}
        className="min-w-0 flex-1 rounded-xl border border-qmu-border bg-qmu-surface px-3 py-2 text-sm text-qmu-fg focus:border-qmu-brand focus:outline-none">
        <option value="">Әдепкі белгіше</option>
        {value && !options.some((option) => option.name === value) && <option value={value}>Қазіргі белгіше</option>}
        {options.map((option) => <option key={option.name} value={option.name}>{option.label}</option>)}
      </select>
    </span>
  );
}
