import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import type { NoteWithBook } from "@/types/note";

vi.mock("@/lib/i18n", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock("@/components/notes/book-link-renderer", () => ({ BookLinkRenderer: () => null }));

import { ShareNoteCard } from "@/components/share/share-note-card";

// 운영 서버(Vercel)는 UTC — 서버 렌더 결과가 KST 여야 한다
const originalTz = process.env.TZ;
beforeAll(() => { process.env.TZ = "UTC"; });
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

const render = (created_at: string) =>
  renderToString(
    <ShareNoteCard
      hideActions
      note={{ id: "n", type: "transcription", content: null, image_url: "https://example.com/a.jpg", created_at } as NoteWithBook}
    />,
  );

describe("공유 카드 시각", () => {
  it("UTC 서버에서도 KST 시각으로 표시한다", () => {
    expect(render("2026-12-23T13:39:23Z")).toContain("2026.12.23 22:39");
  });
  it("KST 자정 이후 기록은 날짜도 KST 기준이다", () => {
    const html = render("2026-12-23T15:05:00Z");
    expect(html).toContain("2026.12.24 00:05");
    expect(html).not.toContain("2026.12.23");
  });
});
