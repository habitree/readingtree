import { describe, expect, it } from "vitest";
import { toast } from "sonner";
import "@/components/ui/sonner";
import { ERROR_MESSAGES } from "@/lib/errors";

const last = () => (toast.getHistory().at(-1) as { title?: unknown }).title;

describe("toast.error 영문 프레임워크 오류 치환", () => {
  it("서버 액션 오류 문구를 한국어로 바꾼다", () => {
    toast.error("An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.");
    expect(last()).toBe(ERROR_MESSAGES.INTERNAL_ERROR);
  });
  it("일반 메시지는 그대로 둔다", () => {
    toast.error("Failed to copy");
    expect(last()).toBe("Failed to copy");
  });
});
