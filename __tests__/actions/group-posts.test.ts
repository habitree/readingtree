import { describe, it, expect, vi, beforeEach } from "vitest";

const { checkGroupAccess, insert, update, deleteEq, single } = vi.hoisted(() => ({
  checkGroupAccess: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  deleteEq: vi.fn(),
  single: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/actions/groups/_shared", () => ({ checkGroupAccess }));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(async () => ({
    from: () => ({
      insert: (row: unknown) => {
        insert(row);
        return { select: () => ({ single: async () => ({ data: { id: "post-new" }, error: null }) }) };
      },
      update: (row: unknown) => {
        update(row);
        return { eq: async () => ({ error: null }) };
      },
      select: () => ({ eq: () => ({ single }) }),
      delete: () => ({ eq: deleteEq }),
    }),
  })),
}));

import {
  createGroupPost,
  updateGroupPost,
  deleteGroupPost,
  setGroupPostPinned,
  addGroupPostComment,
} from "@/app/actions/groups/posts";

const GROUP_ID = "22222222-2222-4222-8222-222222222222";
const POST_ID = "11111111-1111-4111-8111-111111111111";
const STORAGE = "https://proj.supabase.co";
const OWN_IMAGE = `${STORAGE}/storage/v1/object/public/images/photos/u1/a.jpg`;
const validInput = { category: "free" as const, title: " 첫 글 ", content: " 안녕하세요 " };

const member = { user: { id: "user-1" }, isLeader: false, isModerator: false };
const moderator = { user: { id: "user-2" }, isLeader: false, isModerator: true };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = STORAGE;
  checkGroupAccess.mockResolvedValue(member);
  single.mockResolvedValue({ data: { group_id: GROUP_ID, author_id: "user-1" }, error: null });
  deleteEq.mockResolvedValue({ error: null });
});

describe("createGroupPost", () => {
  it("승인 멤버가 본인 이름으로 글을 쓴다", async () => {
    await createGroupPost(GROUP_ID, { ...validInput, imageUrls: [OWN_IMAGE] });

    expect(checkGroupAccess).toHaveBeenCalledWith(expect.anything(), GROUP_ID, "member");
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        group_id: GROUP_ID,
        author_id: "user-1",
        category: "free",
        title: "첫 글",
        content: "안녕하세요",
        image_urls: [OWN_IMAGE],
        is_pinned: false,
      }),
    );
  });

  it("비멤버는 글을 쓸 수 없다", async () => {
    checkGroupAccess.mockRejectedValue(new Error("모임 멤버만 이 작업을 수행할 수 있습니다."));

    await expect(createGroupPost(GROUP_ID, validInput)).rejects.toThrow("모임 멤버만");
    expect(insert).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...validInput, category: "notice" as const }, "공지"],
    [{ ...validInput, isPinned: true }, "고정"],
    [{ ...validInput, title: " " }, "제목"],
    [{ ...validInput, content: "" }, "내용"],
    [{ ...validInput, imageUrls: ["https://evil.example/a.jpg"] }, "사진"],
    [{ ...validInput, imageUrls: Array(6).fill(OWN_IMAGE) }, "5장"],
  ])("일반 멤버의 잘못된 요청은 거부한다 %#", async (input, message) => {
    await expect(createGroupPost(GROUP_ID, input)).rejects.toThrow(message);
    expect(insert).not.toHaveBeenCalled();
  });

  it("부리더는 공지를 고정해서 쓸 수 있다", async () => {
    checkGroupAccess.mockResolvedValue(moderator);

    await createGroupPost(GROUP_ID, { ...validInput, category: "notice", isPinned: true });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ category: "notice", is_pinned: true, author_id: "user-2" }),
    );
  });
});

describe("updateGroupPost", () => {
  it("작성자가 아니면 리더·부리더라도 수정할 수 없다", async () => {
    checkGroupAccess.mockResolvedValue(moderator);

    await expect(updateGroupPost(POST_ID, validInput)).rejects.toThrow("작성자만");
    expect(update).not.toHaveBeenCalled();
  });
});

describe("deleteGroupPost", () => {
  it("작성자가 아닌 일반 멤버는 삭제할 수 없다", async () => {
    checkGroupAccess.mockResolvedValue({ ...member, user: { id: "user-9" } });

    await expect(deleteGroupPost(POST_ID)).rejects.toThrow("작성자 또는 리더·부리더만");
    expect(deleteEq).not.toHaveBeenCalled();
  });

  it("부리더는 남의 글을 삭제할 수 있다", async () => {
    checkGroupAccess.mockResolvedValue(moderator);

    await deleteGroupPost(POST_ID);
    expect(deleteEq).toHaveBeenCalledWith("id", POST_ID);
  });
});

describe("setGroupPostPinned", () => {
  it("리더·부리더 권한을 요구한다", async () => {
    await setGroupPostPinned(POST_ID, true);
    expect(checkGroupAccess).toHaveBeenCalledWith(expect.anything(), GROUP_ID, "moderator");
  });
});

describe("addGroupPostComment", () => {
  it("빈 댓글과 1000자 초과는 거부한다", async () => {
    await expect(addGroupPostComment(POST_ID, "  ")).rejects.toThrow("내용");
    await expect(addGroupPostComment(POST_ID, "가".repeat(1001))).rejects.toThrow("1000자");
    expect(insert).not.toHaveBeenCalled();
  });
});
