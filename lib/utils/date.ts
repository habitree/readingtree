import { differenceInCalendarDays, format, formatDistanceToNow, formatRelative } from "date-fns";
import { ko } from "date-fns/locale";

/**
 * 날짜를 포맷팅하는 유틸리티 함수들
 *
 * 표시는 항상 KST 기준이다. 서버(Vercel)는 UTC 라서 실행 환경 시간대를 쓰면
 * 서버 렌더 결과가 9시간 어긋난 채 화면에 남는다.
 */

/** 로컬 필드(getHours 등)가 KST 시각이 되도록 옮긴 Date. 표시 전용 */
function toKST(date: Date | string): Date {
  const dateObj = typeof date === "string" ? new Date(date) : date;
  return new Date(dateObj.getTime() + (9 * 60 + dateObj.getTimezoneOffset()) * 60_000);
}

/**
 * 상대 시간 표시 (예: "3시간 전", "2일 전")
 */
export function formatRelativeTime(date: Date | string): string {
  const dateObj = typeof date === "string" ? new Date(date) : date;
  return formatDistanceToNow(dateObj, { addSuffix: true, locale: ko });
}

/**
 * 날짜를 "YYYY년 MM월 DD일" 형식으로 포맷
 */
export function formatDate(date: Date | string): string {
  return format(toKST(date), "yyyy년 MM월 dd일", { locale: ko });
}

/**
 * 날짜를 "YYYY-MM-DD" 형식으로 포맷
 */
export function formatDateISO(date: Date | string): string {
  return format(toKST(date), "yyyy-MM-dd");
}

/**
 * 날짜와 시간을 "YYYY년 MM월 DD일 HH:mm" 형식으로 포맷
 */
export function formatDateTime(date: Date | string): string {
  return format(toKST(date), "yyyy년 MM월 dd일 HH:mm", { locale: ko });
}

/**
 * 스마트 날짜 포맷 (오늘/어제는 상대 시간, 그 외는 날짜)
 */
export function formatSmartDate(date: Date | string): string {
  const dateObj = typeof date === "string" ? new Date(date) : date;
  const kst = toKST(dateObj);
  const kstNow = toKST(new Date());
  const calendarDays = differenceInCalendarDays(kstNow, kst);

  if (calendarDays === 0) {
    return format(kst, "HH:mm", { locale: ko });
  }

  if (calendarDays === 1) {
    return `어제 ${format(kst, "HH:mm", { locale: ko })}`;
  }

  // 일주일 이내는 상대 시간
  const daysDiff = Math.floor(
    (new Date().getTime() - dateObj.getTime()) / (1000 * 60 * 60 * 24)
  );

  if (daysDiff < 7) {
    return formatRelative(kst, kstNow, { locale: ko });
  }

  // 그 외는 날짜
  return formatDate(dateObj);
}

/**
 * 월별 그룹 키 생성 (예: "2024년 12월")
 */
export function getMonthKey(date: Date | string): string {
  return format(toKST(date), "yyyy년 MM월", { locale: ko });
}

/**
 * 날짜를 "yyyy - MM - dd" 형식으로 포맷 (완독일용)
 */
export function formatDateWithDashes(date: Date | string): string {
  return format(toKST(date), "yyyy - MM - dd");
}
