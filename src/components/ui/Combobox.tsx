"use client";

import { ChevronDown } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { match } from "ts-pattern";
import { useClickOutside } from "@/hooks/useClickOutside";
import { INPUT_CLASS } from "./form-styles";

export interface ComboboxOption {
  value: string;
  /** Display name, shown above `value` when the two differ. */
  label?: string;
}

interface ComboboxProps {
  id: string;
  /** The input text, which is the value: options only suggest. */
  value: string;
  onChange: (value: string) => void;
  options: readonly ComboboxOption[];
  /** Called as the list opens and closes, e.g. to load options while open. */
  onOpenChange?: (open: boolean) => void;
  /** A row above the options, such as a loading or error message. */
  status?: ReactNode;
  placeholder?: string;
  required?: boolean;
}

const MAX_RENDERED_OPTIONS = 100;
const PANEL_MAX_HEIGHT = 288;
const PANEL_MIN_HEIGHT = 120;
const PANEL_MIN_WIDTH = 256;
const PANEL_GAP = 4;
const VIEWPORT_MARGIN = 8;

function matchesTerms(option: ComboboxOption, terms: string[]): boolean {
  const haystack = `${option.value} ${option.label ?? ""}`.toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

/**
 * Where the list goes: under the input, or over it when there's more room
 * above. Fixed, so a scrolling ancestor such as `Modal`'s panel can't clip
 * it; it stays in the input's DOM subtree so clicks on it count as inside
 * that ancestor.
 */
function placePanel(input: HTMLElement): CSSProperties {
  const rect = input.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom - VIEWPORT_MARGIN - PANEL_GAP;
  const above = rect.top - VIEWPORT_MARGIN - PANEL_GAP;
  const flip = below < PANEL_MAX_HEIGHT && above > below;
  const width = Math.min(
    Math.max(rect.width, PANEL_MIN_WIDTH),
    window.innerWidth - 2 * VIEWPORT_MARGIN,
  );
  const left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(rect.left, window.innerWidth - width - VIEWPORT_MARGIN),
  );
  const maxHeight = Math.max(
    PANEL_MIN_HEIGHT,
    Math.min(PANEL_MAX_HEIGHT, flip ? above : below),
  );
  return flip
    ? {
        left,
        width,
        maxHeight,
        bottom: window.innerHeight - rect.top + PANEL_GAP,
      }
    : { left, width, maxHeight, top: rect.bottom + PANEL_GAP };
}

/**
 * A text input with a filterable list of suggestions. Any typed text is a
 * valid value. Opening shows every option; typing then filters on every
 * whitespace-separated word, against both value and label.
 */
export function Combobox({
  id,
  value,
  onChange,
  options,
  onOpenChange,
  status,
  placeholder,
  required,
}: ComboboxProps) {
  const listId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  // False until the user types after opening, so a saved value doesn't
  // narrow the list down to itself.
  const [filtering, setFiltering] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [placement, setPlacement] = useState<CSSProperties | null>(null);

  const terms = filtering
    ? value.toLowerCase().split(/\s+/).filter(Boolean)
    : [];
  const matches =
    terms.length > 0 ? options.filter((o) => matchesTerms(o, terms)) : options;
  const shown = matches.slice(0, MAX_RENDERED_OPTIONS);
  const activeIndex = highlight < shown.length ? highlight : -1;
  const optionIdPrefix = `${listId}-option-`;

  function openList(initialHighlight = -1) {
    if (open) return;
    setOpen(true);
    setFiltering(false);
    setHighlight(initialHighlight);
    onOpenChange?.(true);
  }

  function closeList() {
    if (!open) return;
    setOpen(false);
    setHighlight(-1);
    onOpenChange?.(false);
  }

  function choose(option: ComboboxOption) {
    onChange(option.value);
    closeList();
  }

  useClickOutside(containerRef, closeList, open);

  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      if (inputRef.current) setPlacement(placePanel(inputRef.current));
    }
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    document
      .getElementById(`${optionIdPrefix}${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, optionIdPrefix]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    match(e.key)
      .with("ArrowDown", () => {
        e.preventDefault();
        if (!open) {
          openList(0);
          return;
        }
        setHighlight((h) => Math.min(h + 1, shown.length - 1));
      })
      .with("ArrowUp", () => {
        e.preventDefault();
        if (!open) {
          openList();
          return;
        }
        setHighlight((h) => (h > 0 ? h - 1 : -1));
      })
      .with("Enter", () => {
        if (!open) return;
        // While the list is open, Enter belongs to it: picking a suggestion,
        // or closing on search words, must not also submit the form.
        e.preventDefault();
        const option = shown[activeIndex];
        if (option) choose(option);
        else closeList();
      })
      .with("Escape", () => {
        if (!open) return;
        // Marks the key handled, so Modal doesn't also close the whole dialog
        // and discard its unsaved draft.
        e.preventDefault();
        closeList();
      })
      .with("Tab", () => closeList())
      .otherwise(() => {});
  }

  return (
    <div ref={containerRef} className="relative mt-1">
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && activeIndex >= 0
            ? `${optionIdPrefix}${activeIndex}`
            : undefined
        }
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          openList();
          setFiltering(true);
          setHighlight(-1);
        }}
        onClick={() => openList()}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        required={required}
        className={`${INPUT_CLASS} mt-0 pr-9`}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={open ? "Hide suggestions" : "Show suggestions"}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (open) {
            closeList();
          } else {
            inputRef.current?.focus();
            openList();
          }
        }}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-500 transition-colors hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200"
      >
        <ChevronDown size={16} />
      </button>
      {open && (
        // Any press inside the list keeps focus on the input, which owns
        // the keyboard (and Escape) while the list is open.
        // biome-ignore lint/a11y/noStaticElementInteractions: only cancels the focus change
        <div
          className="fixed z-50 overflow-y-auto rounded-md border border-neutral-200 bg-white py-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
          style={{ ...placement, visibility: placement ? "visible" : "hidden" }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {status && (
            <div className="px-3 py-1.5 text-xs text-neutral-500 dark:text-neutral-400">
              {status}
            </div>
          )}
          <div id={listId} role="listbox">
            {shown.map((option, index) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: keys go to the input, which points here with aria-activedescendant
              <div
                key={option.value}
                id={`${optionIdPrefix}${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === activeIndex}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => choose(option)}
                className={`cursor-pointer px-3 py-1.5 text-sm ${
                  index === activeIndex
                    ? "bg-neutral-100 text-neutral-900 dark:bg-neutral-700 dark:text-neutral-100"
                    : "text-neutral-700 dark:text-neutral-300"
                }`}
              >
                {option.label && option.label !== option.value ? (
                  <>
                    <span className="block">{option.label}</span>
                    <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                      {option.value}
                    </span>
                  </>
                ) : (
                  option.value
                )}
              </div>
            ))}
          </div>
          {shown.length === 0 && !status && (
            <div className="px-3 py-1.5 text-xs text-neutral-500 dark:text-neutral-400">
              No matches
            </div>
          )}
          {matches.length > shown.length && (
            <div className="px-3 py-1.5 text-xs text-neutral-500 dark:text-neutral-400">
              Showing {shown.length} of {matches.length}. Keep typing to narrow
              the list.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
