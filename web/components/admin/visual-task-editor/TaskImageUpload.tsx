"use client";
import Icon from "@/components/ui/Icon";

import { LessonTask } from "@/types";

type Props = {
  isEditing: boolean;
  tempImagePreview: string | null;
  taskData: Partial<LessonTask>;
  removeImage: boolean;
  tempImageFile: File | null;
  setTempImageFile: React.Dispatch<React.SetStateAction<File | null>>;
  setRemoveImage: React.Dispatch<React.SetStateAction<boolean>>;
  setIsDirty: React.Dispatch<React.SetStateAction<boolean>>;
};

export default function TaskImageUpload({ isEditing, tempImagePreview, taskData, removeImage, tempImageFile, setTempImageFile, setRemoveImage, setIsDirty }: Props) {
  return (
    <>
      {isEditing && (
        <div className="mb-4">
          <label className="block text-sm font-bold text-qmu-fg-2 mb-2">Сурет</label>
          {(tempImagePreview || taskData.image_filename || removeImage) && (
            <div className="mb-2 p-2.5 bg-qmu-surface-2 rounded-xl border border-qmu-border">
              <div className="text-xs text-qmu-muted">
                {removeImage
                  ? "Сақтаған кезде сурет жойылады"
                  : tempImageFile
                    ? "Жаңа сурет (сақталады)"
                    : taskData.image_filename
                      ? `Ағымдағы: ${taskData.image_filename}`
                      : null}
              </div>
            </div>
          )}
          <div className="flex gap-2">
            <label className="flex-1 cursor-pointer">
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  if (file) {
                    setTempImageFile(file);
                    setRemoveImage(false);
                    setIsDirty(true);
                  }
                  e.target.value = "";
                }}
                className="hidden"
              />
              <div className="w-full border border-qmu-brand-line rounded-xl px-3 py-2 text-center bg-qmu-brand-soft hover:opacity-90 text-qmu-brand-ink font-bold text-sm transition-opacity">
                {removeImage ? "Сурет қосу" : tempImageFile || taskData.image_filename ? "Суретті ауыстыру" : "Сурет қосу"}
              </div>
            </label>
            {removeImage ? (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setRemoveImage(false);
                  setIsDirty(true);
                }}
                className="shrink-0 qmu-btn-secondary px-4 py-2 text-sm select-none"
              >
                Жоюды болдырмау
              </button>
            ) : (tempImageFile || taskData.image_filename) ? (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setTempImageFile(null);
                  setRemoveImage(true);
                  setIsDirty(true);
                }}
                className="shrink-0 px-4 py-2 bg-qmu-danger-solid hover:bg-qmu-danger-hover text-white font-bold text-sm rounded-xl shadow-qmu-danger transition-colors cursor-pointer select-none"
              >
                Жою
              </button>
            ) : null}
          </div>
          <div className="text-xs text-qmu-muted mt-1.5">
            <Icon name="bulb" /> Суретті Ctrl+V арқылы да қоюға болады
          </div>
        </div>
      )}
    </>
  );
}
