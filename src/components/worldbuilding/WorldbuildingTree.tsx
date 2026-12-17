"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BUTTON_PRIMARY } from "@/components/ui/button-styles";
import {
  createWorldbuildingDoc,
  deleteWorldbuildingDoc,
  reorderWorldbuildingDocs,
  updateWorldbuildingDoc,
} from "@/db/operations";
import type { ProjectId, WorldbuildingDocId } from "@/db/schemas";
import { useWorldbuildingDocsByProject } from "@/hooks/data/useBibleEntries";
import {
  buildWorldbuildingTree,
  compileWorldbuildingToMarkdown,
  type DocNode,
} from "@/lib/worldbuilding-tree";
import { CompiledView } from "./CompiledView";
import { WorldbuildingDocDialog } from "./WorldbuildingDocDialog";
import { WorldbuildingTreeRow } from "./WorldbuildingTreeRow";

type Tab = "tree" | "compiled";

export interface WorldbuildingTreeProps {
  projectId: ProjectId;
}

export function WorldbuildingTree({ projectId }: WorldbuildingTreeProps) {
  const docs = useWorldbuildingDocsByProject(projectId);
  const [tab, setTab] = useState<Tab>("tree");
  const [expanded, setExpanded] = useState<Set<WorldbuildingDocId>>(
    () => new Set(),
  );
  const [editingDocId, setEditingDocId] = useState<WorldbuildingDocId | null>(
    null,
  );
  const [selectedDocId, setSelectedDocId] = useState<WorldbuildingDocId | null>(
    null,
  );

  const tree = useMemo(() => buildWorldbuildingTree(docs ?? []), [docs]);

  const compiled = useMemo(() => compileWorldbuildingToMarkdown(tree), [tree]);

  // Expand all by default the first time docs load.
  const didInitExpansion = useRef(false);
  useEffect(() => {
    if (!didInitExpansion.current && docs && docs.length > 0) {
      setExpanded(new Set(docs.map((d) => d.id)));
      didInitExpansion.current = true;
    }
  }, [docs]);

  function toggleExpand(id: WorldbuildingDocId) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleAddDoc(parentDocId: WorldbuildingDocId | null = null) {
    const doc = await createWorldbuildingDoc({
      projectId,
      title: "New Document",
      parentDocId,
    });
    setExpanded((prev) => new Set(prev).add(doc.id));
    setEditingDocId(doc.id);
  }

  async function handleRenameDoc(id: WorldbuildingDocId, title: string) {
    if (title.trim()) {
      await updateWorldbuildingDoc(id, { title: title.trim() });
    }
    setEditingDocId(null);
  }

  async function handleMoveUp(node: DocNode, siblings: DocNode[]) {
    const idx = siblings.findIndex((s) => s.doc.id === node.doc.id);
    if (idx <= 0) return;
    const ids = siblings.map((s) => s.doc.id);
    [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
    await reorderWorldbuildingDocs(ids);
  }

  async function handleMoveDown(node: DocNode, siblings: DocNode[]) {
    const idx = siblings.findIndex((s) => s.doc.id === node.doc.id);
    if (idx < 0 || idx >= siblings.length - 1) return;
    const ids = siblings.map((s) => s.doc.id);
    [ids[idx], ids[idx + 1]] = [ids[idx + 1], ids[idx]];
    await reorderWorldbuildingDocs(ids);
  }

  function renderDocNode(node: DocNode, siblings: DocNode[]) {
    const { id } = node.doc;
    const isExpanded = expanded.has(id);
    const idx = siblings.findIndex((s) => s.doc.id === id);

    return (
      <div key={id}>
        <WorldbuildingTreeRow
          node={node}
          isFirst={idx === 0}
          isLast={idx === siblings.length - 1}
          isExpanded={isExpanded}
          isRenaming={editingDocId === id}
          onToggleExpand={() => toggleExpand(id)}
          onOpen={() => setSelectedDocId(id)}
          onRenameStart={() => setEditingDocId(id)}
          onRenameCommit={(title) => handleRenameDoc(id, title)}
          onRenameCancel={() => setEditingDocId(null)}
          onAddChild={() => handleAddDoc(id)}
          onMoveUp={() => handleMoveUp(node, siblings)}
          onMoveDown={() => handleMoveDown(node, siblings)}
          onDelete={() => deleteWorldbuildingDoc(id)}
        />
        {isExpanded && node.children.length > 0 && (
          <div className="mt-1.5 space-y-1.5">
            {node.children.map((child) => renderDocNode(child, node.children))}
          </div>
        )}
      </div>
    );
  }

  const isEmpty = !docs || docs.length === 0;

  return (
    <div className="mx-auto max-w-4xl px-8 py-8">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
          Worldbuilding
        </h2>
        <button
          type="button"
          onClick={() => handleAddDoc(null)}
          className={BUTTON_PRIMARY}
        >
          Add Document
        </button>
      </div>

      <div className="mt-6 flex border-b border-neutral-200 dark:border-neutral-800">
        <button
          type="button"
          onClick={() => setTab("tree")}
          className={`px-4 py-2 text-sm font-medium ${
            tab === "tree"
              ? "border-b-2 border-primary-600 text-primary-600 dark:border-primary-400 dark:text-primary-400"
              : "text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-300"
          }`}
        >
          Tree
        </button>
        <button
          type="button"
          onClick={() => setTab("compiled")}
          className={`px-4 py-2 text-sm font-medium ${
            tab === "compiled"
              ? "border-b-2 border-primary-600 text-primary-600 dark:border-primary-400 dark:text-primary-400"
              : "text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-300"
          }`}
        >
          Compiled
        </button>
      </div>

      <div className="mt-6">
        {tab === "tree" ? (
          isEmpty ? (
            <p className="py-12 text-center text-sm text-neutral-400 dark:text-neutral-500">
              No worldbuilding content yet.
            </p>
          ) : (
            <div className="space-y-1.5">
              {tree.roots.map((node) => renderDocNode(node, tree.roots))}
            </div>
          )
        ) : (
          <CompiledView markdown={compiled} />
        )}
      </div>

      {selectedDocId && (
        <WorldbuildingDocDialog
          docId={selectedDocId}
          allDocs={docs ?? []}
          onClose={() => setSelectedDocId(null)}
        />
      )}
    </div>
  );
}
