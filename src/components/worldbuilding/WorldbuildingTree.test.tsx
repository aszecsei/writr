// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db/database";
import { getWorldbuildingDocsByProject } from "@/db/operations";
import type { ProjectId, WorldbuildingDocId } from "@/db/schemas";
import { useWorldbuildingDoc } from "@/hooks/data/useBibleEntries";
import { makeWorldbuildingDoc, resetIdCounter } from "@/test/helpers";
import { WorldbuildingDocDialog } from "./WorldbuildingDocDialog";
import { WorldbuildingTree } from "./WorldbuildingTree";

const projectId = "00000000-0000-4000-8000-0000000000aa" as ProjectId;
const magicId = "00000000-0000-4000-8000-00000000000a" as WorldbuildingDocId;
const runesId = "00000000-0000-4000-8000-00000000000b" as WorldbuildingDocId;
const factionsId = "00000000-0000-4000-8000-00000000000c" as WorldbuildingDocId;

async function openMenuFor(title: string) {
  fireEvent.click(
    await screen.findByRole("button", { name: `Actions for ${title}` }),
  );
}

async function rootTitles() {
  const docs = await getWorldbuildingDocsByProject(projectId);
  return docs.filter((d) => d.parentDocId === null).map((d) => d.title);
}

describe("WorldbuildingTree", () => {
  beforeEach(async () => {
    resetIdCounter();
    await db.worldbuildingDocs.clear();
    await db.worldbuildingDocs.bulkAdd([
      makeWorldbuildingDoc({
        projectId,
        id: magicId,
        title: "Magic",
        order: 0,
      }),
      makeWorldbuildingDoc({
        projectId,
        id: runesId,
        title: "Runes",
        parentDocId: magicId,
        order: 3,
      }),
      makeWorldbuildingDoc({
        projectId,
        id: factionsId,
        title: "Factions",
        tags: ["north", "guild", "war", "trade", "exile", "oath"],
        order: 1,
      }),
    ]);
  });

  it("renames a document from its menu", async () => {
    render(<WorldbuildingTree projectId={projectId} />);
    await openMenuFor("Magic");
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));

    const input = screen.getByRole("textbox", { name: "Document title" });
    fireEvent.change(input, { target: { value: "  Sorcery " } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(async () =>
      expect((await db.worldbuildingDocs.get(magicId))?.title).toBe("Sorcery"),
    );
  });

  it("keeps the old title when a rename is cancelled", async () => {
    render(<WorldbuildingTree projectId={projectId} />);
    await openMenuFor("Magic");
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));

    const input = screen.getByRole("textbox", { name: "Document title" });
    fireEvent.change(input, { target: { value: "Sorcery" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(await screen.findByText("Magic")).toBeInTheDocument();
    expect((await db.worldbuildingDocs.get(magicId))?.title).toBe("Magic");
  });

  it("opens the same menu on right-click", async () => {
    render(<WorldbuildingTree projectId={projectId} />);
    fireEvent.contextMenu(await screen.findByText("Factions"));
    fireEvent.click(screen.getByRole("button", { name: "Add child" }));

    await waitFor(async () => {
      const docs = await getWorldbuildingDocsByProject(projectId);
      expect(docs.filter((d) => d.parentDocId === factionsId)).toHaveLength(1);
    });
  });

  it("closes the menu when its button is clicked again", async () => {
    render(<WorldbuildingTree projectId={projectId} />);
    await openMenuFor("Magic");
    expect(screen.getByRole("button", { name: "Rename" })).toBeInTheDocument();

    const button = screen.getByRole("button", { name: "Actions for Magic" });
    fireEvent.mouseDown(button);
    fireEvent.click(button);
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
  });

  it("deletes a document and re-parents its children", async () => {
    render(<WorldbuildingTree projectId={projectId} />);
    await openMenuFor("Magic");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(async () =>
      expect(await db.worldbuildingDocs.get(magicId)).toBeUndefined(),
    );
    expect((await db.worldbuildingDocs.get(runesId))?.parentDocId).toBeNull();
  });

  it("reorders siblings with the arrows", async () => {
    render(<WorldbuildingTree projectId={projectId} />);
    await screen.findByText("Magic");
    const [magicDown] = screen.getAllByRole("button", { name: "Move down" });
    fireEvent.click(magicDown);

    await waitFor(async () =>
      expect(await rootTitles()).toEqual(["Factions", "Magic"]),
    );
  });

  it("collapses extra tags into a count that names them", async () => {
    render(<WorldbuildingTree projectId={projectId} />);
    expect(await screen.findByText("trade")).toBeInTheDocument();
    expect(screen.queryByText("exile")).not.toBeInTheDocument();
    expect(screen.getByText("+2")).toHaveAttribute("title", "exile, oath");
  });

  it("puts a document last when its parent changes", async () => {
    render(<WorldbuildingTree projectId={projectId} />);
    await openMenuFor("Factions");
    fireEvent.click(screen.getByRole("button", { name: "Change parent…" }));
    fireEvent.change(await screen.findByRole("combobox", { name: "Parent" }), {
      target: { value: magicId },
    });

    await waitFor(async () =>
      expect(await db.worldbuildingDocs.get(factionsId)).toMatchObject({
        parentDocId: magicId,
        order: 4,
      }),
    );
  });

  it("keeps unsaved edits when the parent changes", async () => {
    // Subscribed after the dialog to the same query, so once this shows the new
    // parent the dialog has received the saved document too.
    function SavedParent() {
      return <output>{useWorldbuildingDoc(runesId)?.parentDocId}</output>;
    }
    render(
      <>
        <WorldbuildingDocDialog
          docId={runesId}
          allDocs={await getWorldbuildingDocsByProject(projectId)}
          onClose={() => {}}
        />
        <SavedParent />
      </>,
    );
    const title = await screen.findByDisplayValue("Runes");
    fireEvent.change(title, { target: { value: "Glyphs" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Parent" }), {
      target: { value: factionsId },
    });

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(factionsId),
    );
    expect(title).toHaveValue("Glyphs");
  });
});
