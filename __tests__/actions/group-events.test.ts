import { describe, it, expect, vi, beforeEach } from "vitest";

const { checkGroupAccess, insert, deleteEq, single } = vi.hoisted(() => ({
  checkGroupAccess: vi.fn(),
  insert: vi.fn(),
  deleteEq: vi.fn(),
  single: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/actions/groups/_shared", () => ({ checkGroupAccess }));
vi.mock("@/lib/supabase/server", () => ({
  createAdminSupabaseClient: vi.fn(),
  createServerSupabaseClient: vi.fn(async () => ({
    from: () => ({
      insert: (row: unknown) => {
        insert(row);
        return { select: () => ({ single: async () => ({ data: row, error: null }) }) };
      },
      select: () => ({ eq: () => ({ single }) }),
      delete: () => ({ eq: deleteEq }),
    }),
  })),
}));

import { createGroupEvent, deleteGroupEvent } from "@/app/actions/groups/events";

const GROUP_ID = "22222222-2222-4222-8222-222222222222";
const EVENT_ID = "11111111-1111-4111-8111-111111111111";
const validInput = { title: " 1월 모임 ", date: "2027-01-15", startTime: "19:30" };

beforeEach(() => {
  vi.clearAllMocks();
  checkGroupAccess.mockResolvedValue({ user: { id: "user-1" } });
  single.mockResolvedValue({ data: { group_id: GROUP_ID }, error: null });
  deleteEq.mockResolvedValue({ error: null });
});

describe("createGroupEvent", () => {
  it("리더·부리더 권한을 요구하고 KST 입력을 UTC로 저장한다", async () => {
    await createGroupEvent(GROUP_ID, { ...validInput, endTime: "21:00" });

    expect(checkGroupAccess).toHaveBeenCalledWith(expect.anything(), GROUP_ID, "moderator");
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        group_id: GROUP_ID,
        created_by: "user-1",
        title: "1월 모임",
        starts_at: "2027-01-15T10:30:00.000Z",
        ends_at: "2027-01-15T12:00:00.000Z",
      }),
    );
  });

  it("권한이 없으면 저장하지 않는다", async () => {
    checkGroupAccess.mockRejectedValue(new Error("리더 또는 부리더만 이 작업을 수행할 수 있습니다."));

    await expect(createGroupEvent(GROUP_ID, validInput)).rejects.toThrow("리더 또는 부리더만");
    expect(insert).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...validInput, title: "  " }, "제목"],
    [{ ...validInput, date: "2027-02-30" }, "날짜"],
    [{ ...validInput, endTime: "18:00" }, "끝 시각"],
    [{ ...validInput, onlineUrl: "javascript:alert(1)" }, "http"],
  ])("잘못된 입력은 거부한다 %#", async (input, message) => {
    await expect(createGroupEvent(GROUP_ID, input)).rejects.toThrow(message);
    expect(insert).not.toHaveBeenCalled();
  });
});

describe("deleteGroupEvent", () => {
  it("일정이 속한 모임의 리더·부리더 권한을 요구한다", async () => {
    await deleteGroupEvent(EVENT_ID);

    expect(checkGroupAccess).toHaveBeenCalledWith(expect.anything(), GROUP_ID, "moderator");
    expect(deleteEq).toHaveBeenCalledWith("id", EVENT_ID);
  });

  it("권한이 없으면 삭제하지 않는다", async () => {
    checkGroupAccess.mockRejectedValue(new Error("리더 또는 부리더만 이 작업을 수행할 수 있습니다."));

    await expect(deleteGroupEvent(EVENT_ID)).rejects.toThrow();
    expect(deleteEq).not.toHaveBeenCalled();
  });
});
