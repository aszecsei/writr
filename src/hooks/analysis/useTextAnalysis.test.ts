// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import nlp from "compromise";
import { expect, it, vi } from "vitest";
import { db } from "@/db/database";
import { makeAppSettings, makeChapter, makeProject } from "@/test/helpers";
import { useTextAnalysis } from "./useTextAnalysis";

it("stops computing and retries after NLP initialization fails", async () => {
  const project = makeProject({ title: "Draft" });
  const chapter = makeChapter({
    projectId: project.id,
    title: "Opening",
    content: "Waves rolled in.",
  });
  await db.appSettings.put(makeAppSettings());
  await db.projects.add(project);
  await db.chapters.add(chapter);
  const extend = vi.spyOn(nlp, "extend").mockImplementationOnce(() => {
    throw new Error("NLP unavailable");
  });

  try {
    const { result } = renderHook(() =>
      useTextAnalysis({ level: "chapter", chapterId: chapter.id }),
    );
    await waitFor(() => expect(result.current.status).toBe("error"));
    act(() => result.current.retry?.());
    await waitFor(() => expect(result.current.status).toBe("done"));
    expect(result.current.chapter?.counts.words).toBe(3);
    expect(extend).toHaveBeenCalledTimes(2);
  } finally {
    extend.mockRestore();
  }
});

it("reparses unchanged content after a project mode switch", async () => {
  const project = makeProject({ title: "Second draft" });
  const chapter = makeChapter({
    projectId: project.id,
    title: "Opening",
    content: "# Sunrise",
  });
  await db.appSettings.put(makeAppSettings());
  await db.projects.add(project);
  await db.chapters.add(chapter);
  const scope = { level: "chapter" as const, chapterId: chapter.id };
  const prose = renderHook(() => useTextAnalysis(scope));
  await waitFor(() =>
    expect(prose.result.current.chapter?.counts.words).toBe(0),
  );
  prose.unmount();

  await db.projects.update(project.id, { mode: "screenplay" });
  const script = renderHook(() => useTextAnalysis(scope));
  await waitFor(() =>
    expect(script.result.current.chapter?.counts.words).toBeGreaterThan(0),
  );
});
