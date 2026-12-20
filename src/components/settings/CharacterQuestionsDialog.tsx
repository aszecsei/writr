"use client";

import { ArrowDown, ArrowUp, Plus, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { BUTTON_PRIMARY } from "@/components/ui/button-styles";
import { DialogFooter } from "@/components/ui/DialogFooter";
import { INPUT_CLASS } from "@/components/ui/form-styles";
import { Modal } from "@/components/ui/Modal";
import { updateAppSettings } from "@/db/operations";
import { DEFAULT_CHARACTER_QUESTIONS } from "@/db/schemas";
import { useAppSettings } from "@/hooks/data/useAppSettings";
import { useUiStore } from "@/store/uiStore";

interface DraftRow {
  /** Stable React key; question text can repeat or change mid-edit. */
  key: string;
  text: string;
}

function toRows(questions: readonly string[]): DraftRow[] {
  return questions.map((text) => ({ key: crypto.randomUUID(), text }));
}

/** Trimmed, non-blank, first occurrence of each question. */
function cleanQuestions(rows: DraftRow[]): string[] {
  const texts = rows.map((r) => r.text.trim()).filter(Boolean);
  return [...new Set(texts)];
}

const ICON_BUTTON_CLASS =
  "rounded-md p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-30 disabled:hover:bg-transparent dark:text-neutral-500 dark:hover:bg-neutral-800 dark:hover:text-neutral-200";

/** Edits the default in-character Q&A questions shared by every project. */
export function CharacterQuestionsDialog() {
  const modal = useUiStore((s) => s.modal);
  const closeModal = useUiStore((s) => s.closeModal);
  const settings = useAppSettings();

  if (modal.id !== "character-questions" || !settings) return null;

  return (
    <CharacterQuestionsEditor
      saved={settings.characterQuestions}
      onClose={closeModal}
    />
  );
}

function CharacterQuestionsEditor({
  saved,
  onClose,
}: {
  saved: string[];
  onClose: () => void;
}) {
  // Seeded once per opening; later settings changes don't overwrite the draft.
  const [rows, setRows] = useState(() => toRows(saved));
  const [addInput, setAddInput] = useState("");

  const cleaned = cleanQuestions(rows);
  const isDirty =
    cleaned.length !== saved.length || cleaned.some((q, i) => q !== saved[i]);
  const isStarterList =
    cleaned.length === DEFAULT_CHARACTER_QUESTIONS.length &&
    cleaned.every((q, i) => q === DEFAULT_CHARACTER_QUESTIONS[i]);

  function handleAdd() {
    const text = addInput.trim();
    if (!text) return;
    setRows((prev) => [...prev, { key: crypto.randomUUID(), text }]);
    setAddInput("");
  }

  function updateRow(key: string, text: string) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, text } : r)));
  }

  function removeRow(key: string) {
    setRows((prev) => prev.filter((r) => r.key !== key));
  }

  function moveRow(index: number, delta: -1 | 1) {
    setRows((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function handleSave() {
    await updateAppSettings({ characterQuestions: cleaned });
    onClose();
  }

  return (
    <Modal
      onClose={onClose}
      maxWidth="max-w-lg"
      title="Default Character Questions"
      description="Offered when adding to a character's in-character Q&A, in every project. Characters keep the questions they already have when you change this list."
      footer={
        <DialogFooter
          onCancel={onClose}
          submitType="button"
          onSubmit={handleSave}
          submitDisabled={!isDirty}
          left={
            <button
              type="button"
              onClick={() => setRows(toRows(DEFAULT_CHARACTER_QUESTIONS))}
              disabled={isStarterList}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 disabled:opacity-40 dark:text-neutral-400 dark:hover:bg-neutral-800"
            >
              <RotateCcw size={13} />
              Reset to defaults
            </button>
          }
        />
      }
    >
      <div className="flex gap-2">
        <input
          type="text"
          value={addInput}
          onChange={(e) => setAddInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAdd();
            }
          }}
          aria-label="New question"
          placeholder="Add a question..."
          className={`${INPUT_CLASS} mt-0 flex-1`}
        />
        <button
          type="button"
          onClick={handleAdd}
          disabled={!addInput.trim()}
          aria-label="Add question"
          className={BUTTON_PRIMARY}
        >
          <Plus size={16} />
        </button>
      </div>

      <div className="mt-3 max-h-[400px] overflow-y-auto rounded-md border border-neutral-200 dark:border-neutral-700">
        {rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-neutral-400 dark:text-neutral-500">
            No default questions. Characters can still have write-in questions.
          </p>
        ) : (
          <ul>
            {rows.map((row, index) => (
              <li
                key={row.key}
                className="flex items-center gap-1 border-b border-neutral-100 px-2 py-1 last:border-b-0 dark:border-neutral-800"
              >
                <input
                  type="text"
                  value={row.text}
                  onChange={(e) => updateRow(row.key, e.target.value)}
                  aria-label={`Question ${index + 1}`}
                  className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-300 dark:text-neutral-100 dark:focus:border-neutral-700"
                />
                <button
                  type="button"
                  onClick={() => moveRow(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move "${row.text}" up`}
                  className={ICON_BUTTON_CLASS}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => moveRow(index, 1)}
                  disabled={index === rows.length - 1}
                  aria-label={`Move "${row.text}" down`}
                  className={ICON_BUTTON_CLASS}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => removeRow(row.key)}
                  aria-label={`Remove "${row.text}"`}
                  className="rounded-md p-1 text-neutral-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:text-neutral-500 dark:hover:bg-red-950 dark:hover:text-red-400"
                >
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
