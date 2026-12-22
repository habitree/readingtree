import { describe, it, expect } from "vitest";
import { resolvePastRecordDate } from "@/lib/utils/timezone";

// 기준 시각: 2026-12-22 08:00 KST (= 12-21 23:00 UTC) — UTC 날짜와 KST 날짜가 다른 시점
const NOW = new Date("2026-12-21T23:00:00Z");

describe("resolvePastRecordDate (REQ-0024)", () => {
  it("비어 있으면 null (기존대로 저장 시각 사용)", () => {
    expect(resolvePastRecordDate(undefined, NOW)).toBeNull();
    expect(resolvePastRecordDate("", NOW)).toBeNull();
  });

  it("KST 오늘이면 null", () => {
    expect(resolvePastRecordDate("2026-12-22", NOW)).toBeNull();
  });

  it("과거면 그날 KST 12:00", () => {
    expect(resolvePastRecordDate("2026-12-21", NOW)?.toISOString()).toBe("2026-12-21T03:00:00.000Z");
    expect(resolvePastRecordDate("2020-02-29", NOW)?.toISOString()).toBe("2020-02-29T03:00:00.000Z");
  });

  it("미래·형식 오류·없는 날짜는 거부", () => {
    expect(() => resolvePastRecordDate("2026-12-23", NOW)).toThrow("미래 날짜");
    expect(() => resolvePastRecordDate("2026/12/01", NOW)).toThrow("형식");
    expect(() => resolvePastRecordDate("2026-02-30", NOW)).toThrow("존재하지 않는");
  });
});
