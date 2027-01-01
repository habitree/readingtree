import { describe, it, expect } from "vitest";
import {
  buildGroupAlbum,
  isOwnStorageImageUrl,
  normalizeImageUrls,
  sortGroupPosts,
} from "@/lib/utils/group-post";

const BASE = "https://proj.supabase.co";
const OWN = `${BASE}/storage/v1/object/public/images/photos/u1/a.jpg`;

describe("isOwnStorageImageUrl", () => {
  it("이 서비스의 images 버킷 공개 주소만 받는다", () => {
    expect(isOwnStorageImageUrl(OWN, BASE)).toBe(true);
    expect(isOwnStorageImageUrl("https://evil.example/a.jpg", BASE)).toBe(false);
    expect(isOwnStorageImageUrl(`${BASE}/storage/v1/object/public/other/a.jpg`, BASE)).toBe(false);
    expect(isOwnStorageImageUrl(OWN.replace("https:", "http:"), BASE)).toBe(false);
    expect(isOwnStorageImageUrl("javascript:alert(1)", BASE)).toBe(false);
    expect(isOwnStorageImageUrl(OWN, undefined)).toBe(false);
  });

  it("호스트 앞부분만 같은 주소는 거부한다", () => {
    expect(
      isOwnStorageImageUrl(
        "https://proj.supabase.co.evil.example/storage/v1/object/public/images/a.jpg",
        BASE,
      ),
    ).toBe(false);
  });
});

describe("normalizeImageUrls", () => {
  it("비어 있으면 빈 목록", () => {
    expect(normalizeImageUrls(undefined, BASE)).toEqual([]);
  });

  it("6장 이상이면 거부한다", () => {
    expect(() => normalizeImageUrls(Array(6).fill(OWN), BASE)).toThrow("5장");
  });

  it("바깥 주소가 섞이면 거부한다", () => {
    expect(() => normalizeImageUrls([OWN, "https://evil.example/a.jpg"], BASE)).toThrow();
  });
});

describe("sortGroupPosts", () => {
  it("고정글 먼저, 그다음 최신순", () => {
    const sorted = sortGroupPosts([
      { id: "old", is_pinned: false, created_at: "2027-01-01T00:00:00Z" },
      { id: "pinned", is_pinned: true, created_at: "2026-12-01T00:00:00Z" },
      { id: "new", is_pinned: false, created_at: "2027-01-02T00:00:00Z" },
    ]);
    expect(sorted.map((post) => post.id)).toEqual(["pinned", "new", "old"]);
  });
});

describe("buildGroupAlbum", () => {
  it("게시글과 일정 사진을 최신순으로 모은다", () => {
    const album = buildGroupAlbum(
      [{ id: "p1", title: "후기", image_urls: ["a", "b"], created_at: "2027-01-02T00:00:00Z" }],
      [{ id: "e1", title: "정모", image_urls: ["c"], starts_at: "2027-01-03T00:00:00Z" }],
    );
    expect(album.map((item) => item.url)).toEqual(["c", "a", "b"]);
    expect(album[0]).toMatchObject({ source: "event", sourceId: "e1" });
  });
});
