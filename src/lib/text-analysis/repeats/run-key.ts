import type { Chapter, ProjectMode } from "@/db/schemas";
import { hashText } from "@/lib/hash";
import type { HoleDelimiters } from "@/lib/holes";

/**
 * Fingerprint everything a repeated-passages run read: which chapters,
 * in what order, with what text, parsed how. A differing key means the
 * results on screen no longer reflect the manuscript. A content hash
 * keeps results current when leaving a chapter bumps `updatedAt` without
 * changing its text. Keep only the previous comparison's hashes so an
 * edit doesn't rehash the whole manuscript.
 */
export function createRepeatRunKey() {
  type Revision = { updatedAt: string; hash: string };
  let previous = new Map<Chapter["id"], Revision>();

  return (
    chapters: readonly Pick<Chapter, "id" | "content" | "updatedAt">[],
    mode: ProjectMode,
    delimiters: HoleDelimiters,
  ): string => {
    const current = new Map<Chapter["id"], Revision>();
    const revisions = chapters.map(({ id, content, updatedAt }) => {
      const cached = previous.get(id);
      const hash =
        cached?.updatedAt === updatedAt ? cached.hash : hashText(content);
      current.set(id, { updatedAt, hash });
      return `${id}@${hash}`;
    });
    previous = current;
    return `${mode}|${delimiters.open}|${delimiters.close}|${revisions.join(",")}`;
  };
}
