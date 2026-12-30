// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import nlp from "compromise";
import { expect, it, vi } from "vitest";
import { db } from "@/db/database";
import * as analysis from "@/lib/text-analysis";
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
  const failure = new Error("NLP unavailable");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const extend = vi.spyOn(nlp, "extend").mockImplementationOnce(() => {
    throw failure;
  });

  try {
    const { result } = renderHook(() =>
      useTextAnalysis({ level: "chapter", chapterId: chapter.id }),
    );
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.chapter).toBeNull();
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("useTextAnalysis"),
      failure,
    );
    act(() => result.current.retry?.());
    await waitFor(() => expect(result.current.status).toBe("done"));
    expect(result.current.chapter?.counts.words).toBe(3);
    expect(extend).toHaveBeenCalledTimes(2);
  } finally {
    extend.mockRestore();
    log.mockRestore();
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

it("debounces saves after a failed refresh but retries immediately on request", async () => {
  const project = makeProject({ title: "Draft" });
  const chapter = makeChapter({
    projectId: project.id,
    title: "Opening",
    content: "Waves rolled in.",
  });
  await db.appSettings.put(makeAppSettings());
  await db.projects.add(project);
  await db.chapters.add(chapter);
  const { result } = renderHook(() =>
    useTextAnalysis({ level: "chapter", chapterId: chapter.id }),
  );
  await waitFor(() => expect(result.current.status).toBe("done"));
  const parse = vi.spyOn(analysis, "parseParagraph");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const failure = new Error("Invalid edit");
  parse.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);

  try {
    await db.chapters.update(chapter.id, {
      updatedAt: "2026-02-01T00:00:00.000Z",
      content: "A wave rolled in.",
    });
    await waitFor(() => expect(result.current.status).toBe("error"), {
      timeout: 4000,
    });
    expect(result.current.chapter?.counts.words).toBe(3);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const previous = result.current;
    await db.chapters.update(chapter.id, {
      updatedAt: "2026-02-02T00:00:00.000Z",
      content: "Another wave rolled in.",
    });
    await vi.waitFor(() => expect(result.current).not.toBe(previous));
    expect(parse).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(parse).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("error");

    act(() => result.current.retry?.());
    expect(parse).toHaveBeenCalledTimes(3);
    await act(async () => vi.runAllTimersAsync());
    expect(result.current.chapter?.counts.words).toBe(4);

    const refreshed = result.current;
    await db.chapters.update(chapter.id, {
      updatedAt: "2026-02-03T00:00:00.000Z",
      content: "The waves rolled in again.",
    });
    await vi.waitFor(() => expect(result.current).not.toBe(refreshed));
    expect(parse).toHaveBeenCalledTimes(3);
    await act(async () => vi.runAllTimersAsync());
    expect(result.current.chapter?.counts.words).toBe(5);
  } finally {
    vi.useRealTimers();
    parse.mockRestore();
    log.mockRestore();
  }
});
