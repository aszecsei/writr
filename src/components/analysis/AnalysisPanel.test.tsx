// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { db } from "@/db/database";
import { idle } from "@/lib/idle";
import * as analysis from "@/lib/text-analysis";
import { useProjectStore } from "@/store/projectStore";
import { makeAppSettings, makeChapter, makeProject } from "@/test/helpers";
import { AnalysisPanel } from "./AnalysisPanel";

vi.mock("@/lib/idle", () => ({ idle: vi.fn(async () => {}) }));

it("keeps project metrics and an active comparison through a failed refresh", async () => {
  const project = makeProject({ title: "Draft" });
  const chapter = makeChapter({
    projectId: project.id,
    title: "Opening",
    content: "Waves rolled in.",
  });
  await db.appSettings.put(makeAppSettings());
  await db.projects.add(project);
  await db.chapters.add(chapter);
  const previous = useProjectStore.getState().activeProjectId;
  useProjectStore.setState({ activeProjectId: project.id });
  const comparison = Promise.withResolvers<void>();
  const parse = vi.spyOn(analysis, "parseParagraph");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});

  try {
    render(<AnalysisPanel />);
    const metrics = await screen.findByText(/^3 words/);
    vi.mocked(idle).mockReturnValueOnce(comparison.promise);
    fireEvent.click(await screen.findByRole("button", { name: "Run" }));
    const cancel = await screen.findByRole("button", { name: "Cancel" });

    parse.mockRejectedValueOnce(new Error("Could not parse the edit"));
    await db.chapters.update(chapter.id, {
      updatedAt: "2026-02-01T00:00:00.000Z",
      content: "A new wave rolled in.",
    });
    await screen.findByRole("alert", {}, { timeout: 4000 });
    expect(metrics).toHaveTextContent(/^3 words/);
    expect(cancel).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/^5 words/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => comparison.resolve());
    expect(await screen.findByRole("button", { name: "Re-run" })).toBeEnabled();
  } finally {
    comparison.resolve();
    parse.mockRestore();
    log.mockRestore();
    useProjectStore.setState({ activeProjectId: previous });
  }
});
