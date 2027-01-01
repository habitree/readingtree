"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { checkGroupAccess, type SupabaseClient } from "./_shared";
import {
  isGroupPostCategory,
  normalizeImageUrls,
  sortGroupPosts,
  type GroupPost,
  type GroupPostAuthor,
  type GroupPostCategory,
  type GroupPostComment,
} from "@/lib/utils/group-post";

const POST_COLUMNS =
  "id, group_id, author_id, category, title, content, image_urls, is_pinned, event_id, created_at, updated_at";
const AUTHOR_COLUMNS = "id, name, avatar_url";
const POSTS_LIMIT = 200;

export interface GroupPostInput {
  category: GroupPostCategory;
  title: string;
  content: string;
  imageUrls?: string[];
  /** 리더·부리더만 */
  isPinned?: boolean;
  /** 일정 후기일 때 연결할 일정 */
  eventId?: string | null;
}

type AuthorField = GroupPostAuthor | GroupPostAuthor[] | null;

function firstAuthor(field: AuthorField): GroupPostAuthor | null {
  return Array.isArray(field) ? field[0] ?? null : field;
}

/** 입력 검증. 공지 분류와 고정은 리더·부리더만 */
async function toPostRow(
  supabase: SupabaseClient,
  groupId: string,
  input: GroupPostInput,
  isManager: boolean,
) {
  if (!isGroupPostCategory(input.category)) {
    throw new Error("글 분류를 확인해주세요.");
  }
  if (input.category === "notice" && !isManager) {
    throw new Error("공지는 리더 또는 부리더만 쓸 수 있습니다.");
  }
  if (input.isPinned && !isManager) {
    throw new Error("글 고정은 리더 또는 부리더만 할 수 있습니다.");
  }

  const title = input.title.trim();
  if (!title) throw new Error("제목을 입력해주세요.");
  if (title.length > 200) throw new Error("제목은 200자 이하여야 합니다.");

  const content = input.content.trim();
  if (!content) throw new Error("내용을 입력해주세요.");
  if (content.length > 5000) throw new Error("내용은 5000자 이하여야 합니다.");

  const eventId = input.eventId || null;
  if (eventId) {
    const { data: event } = await supabase
      .from("group_events")
      .select("group_id")
      .eq("id", eventId)
      .maybeSingle();
    if (!event || event.group_id !== groupId) {
      throw new Error("연결할 일정을 찾을 수 없습니다.");
    }
  }

  return {
    category: input.category,
    title,
    content,
    image_urls: normalizeImageUrls(input.imageUrls, process.env.NEXT_PUBLIC_SUPABASE_URL),
    is_pinned: !!input.isPinned,
    event_id: eventId,
  };
}

/**
 * 모임 게시글 목록 (승인된 멤버·리더). 고정글 먼저, 그다음 최신순
 */
export async function getGroupPosts(groupId: string): Promise<GroupPost[]> {
  const supabase = await createServerSupabaseClient();
  const { user } = await checkGroupAccess(supabase, groupId, "member");

  const { data: rows, error } = await supabase
    .from("group_posts")
    .select(`${POST_COLUMNS}, author:users!group_posts_author_id_fkey(${AUTHOR_COLUMNS})`)
    .eq("group_id", groupId)
    .order("created_at", { ascending: false })
    .limit(POSTS_LIMIT);

  if (error) {
    throw new Error(`게시글 조회 실패: ${error.message}`);
  }
  if (!rows || rows.length === 0) return [];

  const postIds = rows.map((row) => row.id);
  const [likesResult, commentsResult] = await Promise.all([
    supabase.from("group_post_likes").select("post_id, user_id").in("post_id", postIds),
    supabase.from("group_post_comments").select("post_id").in("post_id", postIds),
  ]);

  const likeCounts = new Map<string, number>();
  const likedByMe = new Set<string>();
  for (const like of likesResult.data ?? []) {
    likeCounts.set(like.post_id, (likeCounts.get(like.post_id) ?? 0) + 1);
    if (like.user_id === user.id) likedByMe.add(like.post_id);
  }
  const commentCounts = new Map<string, number>();
  for (const comment of commentsResult.data ?? []) {
    commentCounts.set(comment.post_id, (commentCounts.get(comment.post_id) ?? 0) + 1);
  }

  return sortGroupPosts(
    rows.map((row) => {
      const { author, ...post } = row as typeof row & { author: AuthorField };
      return {
        ...post,
        category: post.category as GroupPostCategory,
        author: firstAuthor(author),
        like_count: likeCounts.get(post.id) ?? 0,
        comment_count: commentCounts.get(post.id) ?? 0,
        liked_by_me: likedByMe.has(post.id),
      };
    }),
  );
}

/**
 * 게시글 작성 (승인된 멤버·리더)
 */
export async function createGroupPost(
  groupId: string,
  input: GroupPostInput,
): Promise<{ id: string }> {
  const supabase = await createServerSupabaseClient();
  const access = await checkGroupAccess(supabase, groupId, "member");
  const row = await toPostRow(supabase, groupId, input, access.isLeader || access.isModerator);

  const { data, error } = await supabase
    .from("group_posts")
    .insert({ ...row, group_id: groupId, author_id: access.user.id })
    .select("id")
    .single();

  if (error || !data) {
    throw new Error(`게시글 등록 실패: ${error?.message ?? "알 수 없는 오류"}`);
  }

  revalidatePath(`/groups/${groupId}`);
  return { id: data.id };
}

async function getPostOwner(
  supabase: SupabaseClient,
  postId: string,
): Promise<{ group_id: string; author_id: string }> {
  const { data: post, error } = await supabase
    .from("group_posts")
    .select("group_id, author_id")
    .eq("id", postId)
    .single();

  if (error || !post) {
    throw new Error("게시글을 찾을 수 없습니다.");
  }
  return post;
}

/**
 * 게시글 수정 (작성자만)
 */
export async function updateGroupPost(
  postId: string,
  input: GroupPostInput,
): Promise<{ success: boolean }> {
  const supabase = await createServerSupabaseClient();
  const post = await getPostOwner(supabase, postId);
  const access = await checkGroupAccess(supabase, post.group_id, "member");

  if (post.author_id !== access.user.id) {
    throw new Error("작성자만 글을 수정할 수 있습니다.");
  }

  const row = await toPostRow(
    supabase,
    post.group_id,
    input,
    access.isLeader || access.isModerator,
  );

  const { error } = await supabase
    .from("group_posts")
    .update({ ...row, updated_at: new Date().toISOString() })
    .eq("id", postId);

  if (error) {
    throw new Error(`게시글 수정 실패: ${error.message}`);
  }

  revalidatePath(`/groups/${post.group_id}`);
  return { success: true };
}

/**
 * 게시글 상단 고정·해제 (리더·부리더)
 */
export async function setGroupPostPinned(
  postId: string,
  isPinned: boolean,
): Promise<{ success: boolean }> {
  const supabase = await createServerSupabaseClient();
  const post = await getPostOwner(supabase, postId);
  await checkGroupAccess(supabase, post.group_id, "moderator");

  const { error } = await supabase
    .from("group_posts")
    .update({ is_pinned: isPinned })
    .eq("id", postId);

  if (error) {
    throw new Error(`글 고정 변경 실패: ${error.message}`);
  }

  revalidatePath(`/groups/${post.group_id}`);
  return { success: true };
}

/**
 * 게시글 삭제 (작성자, 리더·부리더)
 */
export async function deleteGroupPost(postId: string): Promise<{ success: boolean }> {
  const supabase = await createServerSupabaseClient();
  const post = await getPostOwner(supabase, postId);
  const access = await checkGroupAccess(supabase, post.group_id, "member");

  if (post.author_id !== access.user.id && !access.isLeader && !access.isModerator) {
    throw new Error("작성자 또는 리더·부리더만 글을 삭제할 수 있습니다.");
  }

  const { error } = await supabase.from("group_posts").delete().eq("id", postId);

  if (error) {
    throw new Error(`게시글 삭제 실패: ${error.message}`);
  }

  revalidatePath(`/groups/${post.group_id}`);
  return { success: true };
}

/**
 * 좋아요 켜기·끄기 (승인된 멤버·리더)
 */
export async function toggleGroupPostLike(postId: string): Promise<{ liked: boolean }> {
  const supabase = await createServerSupabaseClient();
  const post = await getPostOwner(supabase, postId);
  const { user } = await checkGroupAccess(supabase, post.group_id, "member");

  const { data: existing } = await supabase
    .from("group_post_likes")
    .select("post_id")
    .eq("post_id", postId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (existing) {
    const { error } = await supabase
      .from("group_post_likes")
      .delete()
      .eq("post_id", postId)
      .eq("user_id", user.id);
    if (error) throw new Error(`좋아요 취소 실패: ${error.message}`);
    return { liked: false };
  }

  const { error } = await supabase
    .from("group_post_likes")
    .insert({ post_id: postId, user_id: user.id });
  if (error) throw new Error(`좋아요 실패: ${error.message}`);
  return { liked: true };
}

/**
 * 게시글 댓글 목록 (승인된 멤버·리더). 오래된 순
 */
export async function getGroupPostComments(postId: string): Promise<GroupPostComment[]> {
  const supabase = await createServerSupabaseClient();
  const post = await getPostOwner(supabase, postId);
  await checkGroupAccess(supabase, post.group_id, "member");

  const { data, error } = await supabase
    .from("group_post_comments")
    .select(
      `id, post_id, user_id, content, created_at, author:users!group_post_comments_user_id_fkey(${AUTHOR_COLUMNS})`,
    )
    .eq("post_id", postId)
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(`댓글 조회 실패: ${error.message}`);
  }

  return (data ?? []).map((row) => {
    const { author, ...comment } = row as typeof row & { author: AuthorField };
    return { ...comment, author: firstAuthor(author) };
  });
}

/**
 * 댓글 작성 (승인된 멤버·리더)
 */
export async function addGroupPostComment(
  postId: string,
  content: string,
): Promise<{ success: boolean }> {
  const trimmed = content.trim();
  if (!trimmed) throw new Error("댓글 내용을 입력해주세요.");
  if (trimmed.length > 1000) throw new Error("댓글은 1000자 이하여야 합니다.");

  const supabase = await createServerSupabaseClient();
  const post = await getPostOwner(supabase, postId);
  const { user } = await checkGroupAccess(supabase, post.group_id, "member");

  const { error } = await supabase
    .from("group_post_comments")
    .insert({ post_id: postId, user_id: user.id, content: trimmed });

  if (error) {
    throw new Error(`댓글 등록 실패: ${error.message}`);
  }
  return { success: true };
}

/**
 * 댓글 삭제 (작성자, 리더·부리더)
 */
export async function deleteGroupPostComment(commentId: string): Promise<{ success: boolean }> {
  const supabase = await createServerSupabaseClient();

  const { data: comment, error: commentError } = await supabase
    .from("group_post_comments")
    .select("post_id, user_id")
    .eq("id", commentId)
    .single();

  if (commentError || !comment) {
    throw new Error("댓글을 찾을 수 없습니다.");
  }

  const post = await getPostOwner(supabase, comment.post_id);
  const access = await checkGroupAccess(supabase, post.group_id, "member");

  if (comment.user_id !== access.user.id && !access.isLeader && !access.isModerator) {
    throw new Error("작성자 또는 리더·부리더만 댓글을 삭제할 수 있습니다.");
  }

  const { error } = await supabase.from("group_post_comments").delete().eq("id", commentId);

  if (error) {
    throw new Error(`댓글 삭제 실패: ${error.message}`);
  }
  return { success: true };
}
