/**
 * 모임 게시글 순수 헬퍼 — 분류, 사진 주소 검증, 사진첩 항목 만들기.
 *
 * 순수 모듈("use server" 없음).
 */

export const GROUP_POST_CATEGORIES = ["free", "review", "notice"] as const;
export type GroupPostCategory = (typeof GROUP_POST_CATEGORIES)[number];

export const GROUP_IMAGE_MAX = 5;

export interface GroupPostAuthor {
  id: string;
  name: string | null;
  avatar_url: string | null;
}

export interface GroupPost {
  id: string;
  group_id: string;
  author_id: string;
  category: GroupPostCategory;
  title: string;
  content: string;
  image_urls: string[];
  is_pinned: boolean;
  event_id: string | null;
  created_at: string;
  updated_at: string;
  author: GroupPostAuthor | null;
  like_count: number;
  comment_count: number;
  liked_by_me: boolean;
}

export interface GroupPostComment {
  id: string;
  post_id: string;
  user_id: string;
  content: string;
  created_at: string;
  author: GroupPostAuthor | null;
}

export function isGroupPostCategory(value: unknown): value is GroupPostCategory {
  return typeof value === "string" && (GROUP_POST_CATEGORIES as readonly string[]).includes(value);
}

/**
 * 저장해도 되는 사진 주소인지 — 이 서비스의 `images` 버킷 공개 주소만 받는다.
 * 바깥 주소를 받으면 모임 화면이 임의의 서버에서 이미지를 불러오게 된다.
 */
export function isOwnStorageImageUrl(url: string, supabaseUrl: string | undefined): boolean {
  if (!supabaseUrl) return false;
  try {
    const parsed = new URL(url);
    const base = new URL(supabaseUrl);
    return (
      parsed.protocol === "https:" &&
      parsed.host === base.host &&
      parsed.pathname.startsWith("/storage/v1/object/public/images/")
    );
  } catch {
    return false;
  }
}

/** 사진 주소 목록 검증. 통과하면 정리된 목록을, 아니면 오류 문구를 던진다 */
export function normalizeImageUrls(
  urls: string[] | undefined,
  supabaseUrl: string | undefined,
): string[] {
  const list = (urls ?? []).map((url) => url.trim()).filter(Boolean);
  if (list.length > GROUP_IMAGE_MAX) {
    throw new Error(`사진은 ${GROUP_IMAGE_MAX}장까지 첨부할 수 있습니다.`);
  }
  if (!list.every((url) => isOwnStorageImageUrl(url, supabaseUrl))) {
    throw new Error("올릴 수 없는 사진 주소가 있습니다. 사진을 다시 첨부해주세요.");
  }
  return list;
}

/** 고정글 먼저, 그다음 최신순 */
export function sortGroupPosts<T extends { is_pinned: boolean; created_at: string }>(posts: T[]): T[] {
  return [...posts].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    return b.created_at.localeCompare(a.created_at);
  });
}

export interface GroupAlbumItem {
  url: string;
  source: "post" | "event";
  sourceId: string;
  title: string;
  /** 정렬 기준 시각 (게시글은 작성 시각, 일정은 시작 시각) */
  at: string;
}

/** 게시글과 일정의 사진을 최신순 사진첩 항목으로 모은다 */
export function buildGroupAlbum(
  posts: Pick<GroupPost, "id" | "title" | "image_urls" | "created_at">[],
  events: { id: string; title: string; image_urls: string[]; starts_at: string }[],
): GroupAlbumItem[] {
  const items: GroupAlbumItem[] = [];
  for (const post of posts) {
    for (const url of post.image_urls) {
      items.push({ url, source: "post", sourceId: post.id, title: post.title, at: post.created_at });
    }
  }
  for (const event of events) {
    for (const url of event.image_urls) {
      items.push({ url, source: "event", sourceId: event.id, title: event.title, at: event.starts_at });
    }
  }
  return items.sort((a, b) => b.at.localeCompare(a.at));
}
