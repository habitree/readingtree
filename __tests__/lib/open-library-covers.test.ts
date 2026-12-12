import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveOpenLibraryCoverUrl } from "@/lib/api/open-library-covers";

/**
 * Open Library 표지 존재 확인 (2026-11-22)
 *
 * Open Library 는 표지가 없는 ISBN 에도 200 + 43바이트 1x1 GIF 를 돌려준다.
 * HEAD 200 만 보고 저장해 빈 표지가 DB 에 들어갔다(9791185415161).
 * `?default=false` 를 붙이면 없는 표지는 404 가 되므로 그걸로 판정한다.
 */
describe("resolveOpenLibraryCoverUrl", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("default=false 로 확인해 표지가 없으면(404) null 을 반환한다", async () => {
    fetchMock.mockImplementation(async (input) =>
      String(input).includes("default=false")
        ? new Response(null, { status: 404 })
        : new Response(null, { status: 200, headers: { "Content-Type": "image/gif" } })
    );

    await expect(resolveOpenLibraryCoverUrl("9791185415161")).resolves.toBeNull();
  });

  it("표지가 있으면 쿼리 없는 표지 URL 을 반환한다", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200, headers: { "Content-Type": "image/jpeg" } }));

    await expect(resolveOpenLibraryCoverUrl("978-0-14-032872-1")).resolves.toBe(
      "https://covers.openlibrary.org/b/isbn/9780140328721-M.jpg"
    );
  });
});
