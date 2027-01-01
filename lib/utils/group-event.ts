/**
 * 모임 일정 순수 헬퍼 — 날짜 변환, 달력 격자, 캘린더 내보내기(ICS·구글 캘린더 링크).
 *
 * 순수 모듈("use server" 없음). 시각은 항상 KST 기준으로 다룬다.
 */

import { toKSTDateKey, toKSTMidnight } from "@/lib/utils/timezone";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DEFAULT_DURATION_MS = 60 * 60 * 1000;

export interface GroupEvent {
  id: string;
  group_id: string;
  created_by: string;
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string | null;
  location: string | null;
  online_url: string | null;
  image_urls: string[];
}

/** 입력 폼의 KST 날짜("YYYY-MM-DD")와 시각("HH:mm") → UTC Date. 형식이 틀리거나 없는 날짜면 null */
export function kstInputToDate(dateKey: string, time: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  const hour = Number(t[1]);
  const minute = Number(t[2]);
  if (hour > 23 || minute > 59) return null;
  const date = new Date(
    Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), hour, minute) - KST_OFFSET_MS,
  );
  return toKSTDateKey(date) === dateKey ? date : null;
}

/** UTC 시각 → 입력 폼에 넣을 KST "HH:mm" */
export function toKSTTimeInput(date: Date): string {
  return new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(11, 16);
}

/**
 * 달력 격자에 넣을 날짜키 목록(일요일 시작, 6주 이하). 해당 월이 아닌 칸은 null.
 * @param month 1~12
 */
export function buildMonthGrid(year: number, month: number): (string | null)[] {
  const firstDayOfWeek = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: firstDayOfWeek }, () => null);
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(toKSTDateKey(toKSTMidnight(year, month, day)));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/** 일정을 KST 날짜키별로 묶는다 */
export function groupEventsByDateKey<T extends { starts_at: string }>(
  events: T[],
): Record<string, T[]> {
  const map: Record<string, T[]> = {};
  for (const event of events) {
    const key = toKSTDateKey(new Date(event.starts_at));
    (map[key] ??= []).push(event);
  }
  return map;
}

function eventEnd(event: Pick<GroupEvent, "starts_at" | "ends_at">): Date {
  return event.ends_at
    ? new Date(event.ends_at)
    : new Date(new Date(event.starts_at).getTime() + DEFAULT_DURATION_MS);
}

/** UTC Date → "YYYYMMDDTHHMMSSZ" */
function toCalendarStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** RFC 5545: 한 줄은 75옥텟 이하. 넘으면 CRLF + 공백으로 접는다(UTF-8 글자 단위) */
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (bytes + size > limit) {
      parts.push(current);
      current = char;
      bytes = size;
    } else {
      current += char;
      bytes += size;
    }
  }
  parts.push(current);
  return parts.join("\r\n ");
}

/** 일정 1건의 ICS 본문 */
export function buildEventIcs(
  event: GroupEvent,
  options: { groupName: string; eventUrl: string; now?: Date },
): string {
  const descriptionParts = [
    event.description,
    event.online_url ? `온라인: ${event.online_url}` : null,
    options.eventUrl,
  ].filter((part): part is string => !!part);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ReadTree//Group Events//KO",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${event.id}@readtree`,
    `DTSTAMP:${toCalendarStamp(options.now ?? new Date())}`,
    `DTSTART:${toCalendarStamp(new Date(event.starts_at))}`,
    `DTEND:${toCalendarStamp(eventEnd(event))}`,
    `SUMMARY:${escapeIcsText(`[${options.groupName}] ${event.title}`)}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.join("\n"))}`,
    event.location ? `LOCATION:${escapeIcsText(event.location)}` : null,
    `URL:${options.eventUrl}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter((line): line is string => line !== null);

  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

/** 구글 캘린더 "일정 추가" 링크 */
export function buildGoogleCalendarUrl(
  event: GroupEvent,
  options: { groupName: string; eventUrl: string },
): string {
  const url = new URL("https://calendar.google.com/calendar/render");
  url.searchParams.set("action", "TEMPLATE");
  url.searchParams.set("text", `[${options.groupName}] ${event.title}`);
  url.searchParams.set(
    "dates",
    `${toCalendarStamp(new Date(event.starts_at))}/${toCalendarStamp(eventEnd(event))}`,
  );
  const details = [
    event.description,
    event.online_url ? `온라인: ${event.online_url}` : null,
    options.eventUrl,
  ].filter((part): part is string => !!part);
  url.searchParams.set("details", details.join("\n"));
  if (event.location) url.searchParams.set("location", event.location);
  return url.toString();
}
