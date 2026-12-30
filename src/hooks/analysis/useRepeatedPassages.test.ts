// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useChaptersByProject } from "@/hooks/data/useChapter";
import { hashText } from "@/lib/hash";
import { idle } from "@/lib/idle";
import { makeChapter, makeProject } from "@/test/helpers";
import { useRepeatedPassages } from "./useRepeatedPassages";

vi.mock("@/hooks/data/useChapter", () => ({ useChaptersByProject: vi.fn() }));
vi.mock("@/hooks/data/useAppSettings", () => ({
  useAppSettings: () => undefined,
}));
vi.mock("@/lib/idle", () => ({ idle: vi.fn(async () => {}) }));
vi.mock("@/lib/hash", { spy: true });

it("cancels a running comparison when the project changes", async () => {
  const a = makeProject({ title: "First" });
  const b = makeProject({ title: "Second" });
  const chapter = makeChapter({ projectId: a.id, title: "Opening" });
  const pause = Promise.withResolvers<void>();
  vi.mocked(idle).mockReturnValueOnce(pause.promise);
  vi.mocked(useChaptersByProject).mockReturnValue([chapter]);
  const { result, rerender } = renderHook(
    (id) => useRepeatedPassages(id, "prose"),
    { initialProps: a.id },
  );
  act(() => result.current.run());
  expect(result.current.running).toBe(true);

  vi.mocked(useChaptersByProject).mockReturnValue([]);
  rerender(b.id);
  expect(result.current.running).toBe(false);
  expect(result.current.progress).toEqual({ done: 0, total: 0 });
  await act(async () => pause.resolve());
  expect(result.current.result).toBeNull();
});

it("only hashes changed chapters and restores each project's own run", async () => {
  const a = makeProject({ title: "First" });
  const b = makeProject({ title: "Second" });
  const first = makeChapter({ projectId: a.id, title: "A", content: "One." });
  const second = makeChapter({ projectId: a.id, title: "B", content: "Two." });
  vi.mocked(useChaptersByProject).mockReturnValue([first, second]);
  const { result, rerender } = renderHook(
    (id) => useRepeatedPassages(id, "prose"),
    { initialProps: a.id },
  );
  act(() => result.current.run());
  await waitFor(() => expect(result.current.result).not.toBeNull());
  const report = result.current.result?.report;
  vi.mocked(hashText).mockClear();

  const edited = {
    ...second,
    updatedAt: "2099-01-01T00:00:00.000Z",
    content: "Edit.",
  };
  vi.mocked(useChaptersByProject).mockReturnValue([{ ...first }, edited]);
  rerender(a.id);
  expect(result.current.isStale).toBe(true);
  expect(hashText).toHaveBeenCalledExactlyOnceWith("Edit.");

  vi.mocked(useChaptersByProject).mockReturnValue([]);
  rerender(b.id);
  expect(result.current.result).toBeNull();
  vi.mocked(useChaptersByProject).mockReturnValue([first, second]);
  rerender(a.id);
  expect(result.current.result?.report).toBe(report);
  expect(result.current.isStale).toBe(false);
});
