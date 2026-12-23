import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabaseClient: vi.fn() }));

import { parseServiceAccountKey } from "@/lib/api/cloud-run-ocr";

const key = { project_id: "p", private_key: "-----BEGIN-----\nabc\ndef\n-----END-----\n" };

describe("parseServiceAccountKey", () => {
  it("정상 JSON 은 그대로 읽는다", () => {
    expect(parseServiceAccountKey(JSON.stringify(key))).toEqual(key);
  });
  it("private_key 안의 줄바꿈이 실제 개행으로 바뀐 값도 읽는다", () => {
    const broken = JSON.stringify(key, null, 2).replace(/\\n/g, "\n");
    expect(() => JSON.parse(broken)).toThrow();
    expect(parseServiceAccountKey(broken)).toEqual(key);
  });
  it("그 외 깨진 값은 오류를 던진다", () => {
    expect(() => parseServiceAccountKey("{not json")).toThrow();
  });
});
