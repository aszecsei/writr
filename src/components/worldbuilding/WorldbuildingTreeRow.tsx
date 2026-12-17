"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleDot,
  CornerDownRight,
  Ellipsis,
  FolderTree,
  Pencil,
  Trash2,
} from "lucide-react";
import { type CSSProperties, useRef, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/components/ui/ContextMenu";
import { ToolbarButton } from "@/components/ui/ToolbarButton";
import type { DocNode } from "@/lib/worldbuilding-tree";

const INDENT_PX = 24;
const MAX_VISIBLE_TAGS = 4;
const TAG_CLASS =
  "max-w-40 truncate bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400";

interface WorldbuildingTreeRowProps {
  node: DocNode;
  isFirst: boolean;
  isLast: boolean;
  isExpanded: boolean;
  isRenaming: boolean;
  onToggleExpand: () => void;
  onOpen: () => void;
  onRenameStart: () => void;
  onRenameCommit: (title: string) => void;
  onRenameCancel: () => void;
  onAddChild: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
}

/** One document in the worldbuilding tree: its title, tags and actions. */
export function WorldbuildingTreeRow({
  node,
  isFirst,
  isLast,
  isExpanded,
  isRenaming,
  onToggleExpand,
  onOpen,
  onRenameStart,
  onRenameCommit,
  onRenameCancel,
  onAddChild,
  onMoveUp,
  onMoveDown,
  onDelete,
}: WorldbuildingTreeRowProps) {
  const [menuPosition, setMenuPosition] = useState<{
    x: number;
    y: number;
  } | null>(null);
  // ContextMenu closes itself on any outside mousedown, so by the time a click
  // on the menu button arrives the menu already looks closed.
  const wasOpenOnPress = useRef(false);

  const { doc, depth, children } = node;
  const isHeading = !doc.content.trim();

  function runFromMenu(action: () => void) {
    setMenuPosition(null);
    action();
  }

  return (
    <div
      className={`ml-[min(var(--indent),30%)] flex items-start gap-2 rounded-lg border px-4 py-density-item ${
        isHeading
          ? "border-neutral-300 bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800/50"
          : "border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
      }`}
      style={{ "--indent": `${depth * INDENT_PX}px` } as CSSProperties}
    >
      {children.length > 0 ? (
        <button
          type="button"
          aria-label={isExpanded ? "Collapse" : "Expand"}
          aria-expanded={isExpanded}
          onClick={onToggleExpand}
          className="flex h-6 w-4 shrink-0 items-center justify-center text-neutral-400 hover:text-neutral-600 dark:text-neutral-500 dark:hover:text-neutral-300"
        >
          {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
      ) : (
        <span className="flex h-6 w-4 shrink-0 items-center justify-center text-neutral-300 dark:text-neutral-600">
          {isHeading ? <Circle size={10} /> : <CircleDot size={10} />}
        </span>
      )}

      {isRenaming ? (
        <RenameInput
          initialTitle={doc.title}
          onCommit={onRenameCommit}
          onCancel={onRenameCancel}
        />
      ) : (
        <button
          type="button"
          onClick={onOpen}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenuPosition({ x: e.clientX, y: e.clientY });
          }}
          className="min-w-0 flex-1 text-left"
        >
          <span
            title={doc.title}
            className={`block truncate text-sm leading-6 ${isHeading ? "font-semibold" : "font-medium"} text-neutral-900 dark:text-neutral-100`}
          >
            {doc.title}
          </span>
          {doc.tags.length > 0 && <TagList tags={doc.tags} />}
        </button>
      )}

      <div className="flex h-6 shrink-0 items-center gap-0.5">
        <ToolbarButton
          icon={ArrowUp}
          title="Move up"
          size="sm"
          iconSize={14}
          disabled={isFirst}
          onClick={onMoveUp}
        />
        <ToolbarButton
          icon={ArrowDown}
          title="Move down"
          size="sm"
          iconSize={14}
          disabled={isLast}
          onClick={onMoveDown}
        />
        <button
          type="button"
          title="More actions"
          aria-label={`Actions for ${doc.title}`}
          aria-expanded={menuPosition !== null}
          onMouseDown={() => {
            wasOpenOnPress.current = menuPosition !== null;
          }}
          onClick={(e) => {
            const wasOpen = wasOpenOnPress.current || menuPosition !== null;
            wasOpenOnPress.current = false;
            if (wasOpen) {
              setMenuPosition(null);
              return;
            }
            const rect = e.currentTarget.getBoundingClientRect();
            setMenuPosition({ x: rect.left, y: rect.bottom });
          }}
          className="rounded p-0.5 text-neutral-500 transition-colors hover:bg-neutral-100 focus-visible:ring-2 focus-visible:ring-neutral-400 dark:hover:bg-neutral-800"
        >
          <Ellipsis size={16} />
        </button>
        {menuPosition && (
          <ContextMenu
            position={menuPosition}
            onClose={() => setMenuPosition(null)}
          >
            <ContextMenuItem
              icon={Pencil}
              onClick={() => runFromMenu(onRenameStart)}
            >
              Rename
            </ContextMenuItem>
            <ContextMenuItem
              icon={CornerDownRight}
              onClick={() => runFromMenu(onAddChild)}
            >
              Add child
            </ContextMenuItem>
            <ContextMenuItem
              icon={FolderTree}
              onClick={() => runFromMenu(onOpen)}
            >
              Change parent…
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              icon={Trash2}
              variant="danger"
              onClick={() => runFromMenu(onDelete)}
            >
              Delete
            </ContextMenuItem>
          </ContextMenu>
        )}
      </div>
    </div>
  );
}

function TagList({ tags }: { tags: string[] }) {
  const visible = tags.slice(0, MAX_VISIBLE_TAGS);
  const hidden = tags.slice(MAX_VISIBLE_TAGS);

  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {visible.map((tag) => (
        <Badge key={tag} label={tag} title={tag} className={TAG_CLASS} />
      ))}
      {hidden.length > 0 && (
        <Badge
          label={`+${hidden.length}`}
          title={hidden.join(", ")}
          className={TAG_CLASS}
        />
      )}
    </span>
  );
}

function RenameInput({
  initialTitle,
  onCommit,
  onCancel,
}: {
  initialTitle: string;
  onCommit: (title: string) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(initialTitle);

  return (
    <input
      type="text"
      aria-label="Document title"
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={() => onCommit(title)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onCommit(title);
        if (e.key === "Escape") onCancel();
      }}
      className="min-w-0 flex-1 rounded border border-neutral-300 bg-white px-2 py-0.5 text-sm font-semibold dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
      ref={(el) => el?.focus()}
    />
  );
}
