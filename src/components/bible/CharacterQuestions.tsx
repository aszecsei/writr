"use client";

import { ChevronRight, X } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { BUTTON_PRIMARY } from "@/components/ui/button-styles";
import { Combobox } from "@/components/ui/Combobox";
import { INPUT_CLASS } from "@/components/ui/form-styles";
import { MarkdownField } from "@/components/ui/MarkdownField";
import type { CharacterQuestion, CharacterQuestionId } from "@/db/schemas";
import { useAppSettings } from "@/hooks/data/useAppSettings";
import { useUiStore } from "@/store/uiStore";

interface CharacterQuestionsProps {
  questions: CharacterQuestion[];
  readOnly: boolean;
  /** Returns the new entry's id, or `null` if nothing was added. */
  onAdd: (question: string) => CharacterQuestionId | null;
  onUpdate: (
    id: CharacterQuestionId,
    patch: Partial<Pick<CharacterQuestion, "question" | "answer">>,
  ) => void;
  onRemove: (id: CharacterQuestionId) => void;
}

/**
 * In-character Q&A for the character page's Voice section. Collapsed to a
 * one-line count by default; open, it lists only this character's questions,
 * with one row to add a default question or a write-in.
 */
export function CharacterQuestions({
  questions,
  readOnly,
  onAdd,
  onUpdate,
  onRemove,
}: CharacterQuestionsProps) {
  const panelId = useId();
  const comboboxId = useId();
  const openModal = useUiStore((s) => s.openModal);
  const defaults = useAppSettings()?.characterQuestions ?? [];
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState("");
  // Combobox reports a picked suggestion during the same Enter keydown that
  // reaches handleKeyDown, before `draft` re-renders; the ref sees it.
  const draftRef = useRef("");
  const [justAddedId, setJustAddedId] = useState<CharacterQuestionId | null>(
    null,
  );

  if (readOnly && questions.length === 0) return null;

  const asked = new Set(questions.map((q) => q.question.trim()));
  const unasked = defaults
    .filter((text) => !asked.has(text.trim()))
    .map((value) => ({ value }));
  const answeredCount = questions.filter((q) => q.answer.trim()).length;
  const canAdd = draft.trim() !== "" && !asked.has(draft.trim());

  function changeDraft(value: string) {
    draftRef.current = value;
    setDraft(value);
  }

  function addDraft() {
    const id = onAdd(draftRef.current);
    if (!id) return;
    changeDraft("");
    setJustAddedId(id);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Enter") return;
    // Also keeps Enter from submitting the surrounding character form.
    e.preventDefault();
    addDraft();
  }

  return (
    <div>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={() => {
          setIsOpen((open) => !open);
          setJustAddedId(null);
        }}
        className="flex items-center gap-1.5 rounded-md py-1 text-sm font-medium text-neutral-700 transition-colors hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-neutral-100"
      >
        <ChevronRight
          size={14}
          className={`text-neutral-400 transition-transform dark:text-neutral-500 ${isOpen ? "rotate-90" : ""}`}
        />
        In-character Q&amp;A
        <span className="font-normal text-neutral-400 dark:text-neutral-500">
          · {questions.length === 0 ? "none yet" : `${answeredCount} answered`}
        </span>
      </button>

      {isOpen && (
        <div
          id={panelId}
          className="mt-3 space-y-5 border-l-2 border-neutral-200 pl-4 dark:border-neutral-800"
        >
          {questions.map((q) => (
            <div key={q.id}>
              <div className="flex items-start gap-2">
                {readOnly ? (
                  <p className="flex-1 text-sm font-medium text-neutral-700 dark:text-neutral-300">
                    {q.question}
                  </p>
                ) : (
                  <input
                    type="text"
                    value={q.question}
                    onChange={(e) =>
                      onUpdate(q.id, { question: e.target.value })
                    }
                    aria-label="Question"
                    className="min-w-0 flex-1 border-none bg-transparent p-0 text-sm font-medium text-neutral-700 outline-none dark:text-neutral-300"
                  />
                )}
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => onRemove(q.id)}
                    aria-label={`Remove question: ${q.question}`}
                    className="rounded-md p-1 text-neutral-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:text-neutral-500 dark:hover:bg-red-950 dark:hover:text-red-400"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <MarkdownField
                value={q.answer}
                onChange={(answer) => onUpdate(q.id, { answer })}
                readOnly={readOnly}
                minRows={2}
                className={INPUT_CLASS}
                placeholder="Answer in their voice…"
                startEditing={q.id === justAddedId}
              />
            </div>
          ))}

          {!readOnly && (
            <div>
              <label htmlFor={comboboxId} className="sr-only">
                Add a question
              </label>
              {/* biome-ignore lint/a11y/noStaticElementInteractions: catches Enter bubbling up from the combobox input */}
              <div className="flex items-end gap-2" onKeyDown={handleKeyDown}>
                <div className="min-w-0 flex-1">
                  <Combobox
                    id={comboboxId}
                    value={draft}
                    onChange={changeDraft}
                    options={unasked}
                    placeholder={
                      unasked.length > 0
                        ? "Pick a question or write your own…"
                        : "Write a question…"
                    }
                  />
                </div>
                <button
                  type="button"
                  onClick={addDraft}
                  disabled={!canAdd}
                  className={BUTTON_PRIMARY}
                >
                  Add
                </button>
              </div>
              <button
                type="button"
                onClick={() => openModal({ id: "character-questions" })}
                className="mt-2 text-xs text-neutral-500 underline underline-offset-2 transition-colors hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200"
              >
                Manage default questions…
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
