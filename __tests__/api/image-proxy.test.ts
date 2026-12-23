import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://own.supabase.co";
const { GET } = await import("@/app/api/image-proxy/route");

const call = (url: string, type = "image/png", finalUrl = url) => {
  vi.stubGlobal("fetch", vi.fn(async () => {
    const res = new Response("x", { headers: { "content-type": type } });
    Object.defineProperty(res, "url", { value: finalUrl });
    return res;
  }));
  return GET(new NextRequest(`http://x/api/image-proxy?url=${encodeURIComponent(url)}`));
};
afterEach(() => vi.unstubAllGlobals());

describe("image-proxy", () => {
  it("Supabase URL 이 비어 있어도 모듈 로드(빌드)가 실패하지 않는다", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    await expect(import("@/app/api/image-proxy/route")).resolves.toBeDefined();
    vi.unstubAllEnvs();
  });
  it("자기 저장소의 이미지는 통과시킨다", async () => {
    expect((await call("https://own.supabase.co/a.png")).status).toBe(200);
  });
  it("Open Library 표지의 archive.org 리다이렉트는 허용한다", async () => {
    const cover = "https://covers.openlibrary.org/b/id/1-L.jpg";
    expect((await call(cover, "image/jpeg", "https://ia802809.us.archive.org/view_archive.php")).status).toBe(200);
    expect((await call("https://archive.org/a.jpg")).status).toBe(403);
  });
  it("다른 Supabase 프로젝트, SVG/HTML, 외부 리다이렉트를 막는다", async () => {
    expect((await call("https://evil.supabase.co/a.png")).status).toBe(403);
    expect((await call("https://own.supabase.co/a.svg", "image/svg+xml")).status).toBe(415);
    expect((await call("https://own.supabase.co/a", "text/html")).status).toBe(415);
    expect((await call("https://own.supabase.co/a.png", "image/png", "https://evil.com/a.png")).status).toBe(403);
  });
});
