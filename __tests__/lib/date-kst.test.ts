import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { formatDate, formatDateTime, formatSmartDate } from "@/lib/utils/date";

// 운영 서버(UTC)에서도 KST 로 표시되어야 한다
const originalTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "UTC";
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-22T23:30:00Z")); // KST 12-23 08:30
});
afterAll(() => {
  vi.useRealTimers();
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

describe("date.ts KST 표시", () => {
  it("오늘·어제 판정과 시각이 KST 기준이다", () => {
    expect(formatSmartDate("2026-12-22T15:10:00Z")).toBe("00:10");
    expect(formatSmartDate("2026-12-22T14:00:00Z")).toBe("어제 23:00");
  });
  it("오래된 날짜와 날짜·시각 표시도 KST 기준이다", () => {
    expect(formatSmartDate("2026-12-10T16:00:00Z")).toBe("2026년 12월 11일");
    expect(formatDate("2026-12-10T16:00:00Z")).toBe("2026년 12월 11일");
    expect(formatDateTime("2026-12-23T13:39:23Z")).toBe("2026년 12월 23일 22:39");
  });
});
