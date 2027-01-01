import { describe, it, expect } from "vitest";
import {
  kstInputToDate,
  toKSTTimeInput,
  buildMonthGrid,
  groupEventsByDateKey,
  buildEventIcs,
  buildGoogleCalendarUrl,
  type GroupEvent,
} from "@/lib/utils/group-event";

const baseEvent: GroupEvent = {
  id: "11111111-1111-4111-8111-111111111111",
  group_id: "22222222-2222-4222-8222-222222222222",
  created_by: "33333333-3333-4333-8333-333333333333",
  title: "데미안 3~5장 토론",
  description: "발제문; 미리 읽기, 필수",
  starts_at: "2027-01-15T10:30:00.000Z", // KST 19:30
  ends_at: null,
  location: "강남역 스터디룸",
  online_url: null,
  image_urls: [],
};

describe("kstInputToDate", () => {
  it("KST 날짜·시각을 UTC로 바꾼다", () => {
    expect(kstInputToDate("2027-01-15", "19:30")?.toISOString()).toBe(
      "2027-01-15T10:30:00.000Z",
    );
  });

  it("KST 자정 직후는 UTC로 전날이다", () => {
    expect(kstInputToDate("2027-02-01", "00:10")?.toISOString()).toBe(
      "2027-01-31T15:10:00.000Z",
    );
  });

  it("없는 날짜와 형식 오류는 null", () => {
    expect(kstInputToDate("2027-02-30", "10:00")).toBeNull();
    expect(kstInputToDate("2027-1-5", "10:00")).toBeNull();
    expect(kstInputToDate("2027-01-05", "25:00")).toBeNull();
  });

  it("toKSTTimeInput과 왕복한다", () => {
    const date = kstInputToDate("2027-01-15", "08:05");
    expect(date && toKSTTimeInput(date)).toBe("08:05");
  });
});

describe("buildMonthGrid", () => {
  it("2027년 1월은 금요일에 시작하고 31일까지다", () => {
    const grid = buildMonthGrid(2027, 1);
    expect(grid.length % 7).toBe(0);
    expect(grid.slice(0, 6)).toEqual([null, null, null, null, null, "2027-01-01"]);
    expect(grid.filter(Boolean)).toHaveLength(31);
    expect(grid.filter(Boolean).at(-1)).toBe("2027-01-31");
  });

  it("윤년이 아닌 2월은 28일이다", () => {
    expect(buildMonthGrid(2027, 2).filter(Boolean)).toHaveLength(28);
  });
});

describe("groupEventsByDateKey", () => {
  it("UTC로는 전날인 일정을 KST 날짜에 넣는다", () => {
    const map = groupEventsByDateKey([
      { starts_at: "2027-01-31T15:10:00.000Z" }, // KST 2/1 00:10
      { starts_at: "2027-01-31T14:50:00.000Z" }, // KST 1/31 23:50
    ]);
    expect(Object.keys(map).sort()).toEqual(["2027-01-31", "2027-02-01"]);
  });
});

describe("buildEventIcs", () => {
  const ics = buildEventIcs(baseEvent, {
    groupName: "목요 독서모임",
    eventUrl: "https://read.habitree.io/groups/g?event=e",
    now: new Date("2027-01-01T00:00:00.000Z"),
  });

  it("CRLF로 끝나고 필수 필드가 있다", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTART:20270115T103000Z");
    expect(ics).toContain("DTSTAMP:20270101T000000Z");
  });

  it("끝 시각이 없으면 1시간으로 잡는다", () => {
    expect(ics).toContain("DTEND:20270115T113000Z");
  });

  it("쉼표·세미콜론을 이스케이프한다", () => {
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("발제문\\; 미리 읽기\\, 필수");
  });

  it("모든 줄이 75옥텟 이하다", () => {
    const encoder = new TextEncoder();
    for (const line of ics.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });
});

describe("buildGoogleCalendarUrl", () => {
  it("시작·끝 시각과 장소를 싣는다", () => {
    const url = new URL(
      buildGoogleCalendarUrl(
        { ...baseEvent, ends_at: "2027-01-15T12:00:00.000Z" },
        { groupName: "목요 독서모임", eventUrl: "https://read.habitree.io/x" },
      ),
    );
    expect(url.searchParams.get("dates")).toBe("20270115T103000Z/20270115T120000Z");
    expect(url.searchParams.get("location")).toBe("강남역 스터디룸");
    expect(url.searchParams.get("text")).toBe("[목요 독서모임] 데미안 3~5장 토론");
  });
});
