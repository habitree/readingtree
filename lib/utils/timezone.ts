/**
 * KST(UTC+9) 표준 시간 헬퍼 — 통계/결산 집계의 단일 출처(SSOT).
 *
 * 이전에는 `app/actions/stats.ts` 와 `app/actions/recap/compute.ts` 가
 * 동일한 KST 월경계/날짜키 로직을 각자 정의("동일 공식" 주석까지)했다.
 * 월말 off-by-one을 한 곳에서 보장하기 위해 본 모듈로 통합한다.
 *
 * 순수 모듈("use server" 없음) — 서버 액션/컴포넌트 어디서든 import 가능.
 */

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** UTC Date를 KST 기준 "YYYY-MM-DD" 날짜키로 변환 */
export function toKSTDateKey(date: Date): string {
  const kst = new Date(date.getTime() + KST_OFFSET_MS);
  return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, "0")}-${String(kst.getUTCDate()).padStart(2, "0")}`;
}

/** KST 기준 Date의 연/월(1~12)/일/요일(0=일) 컴포넌트 반환 */
export function getKSTComponents(date: Date): {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
} {
  const kst = new Date(date.getTime() + KST_OFFSET_MS);
  return {
    year: kst.getUTCFullYear(),
    month: kst.getUTCMonth() + 1,
    day: kst.getUTCDate(),
    dayOfWeek: kst.getUTCDay(),
  };
}

/** KST 기준 지정 날짜(month: 1~12)의 자정(00:00:00) UTC Date 반환 */
export function toKSTMidnight(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day) - KST_OFFSET_MS);
}

/** KST 기준 오늘 자정(00:00:00) UTC Date 반환 */
export function getKSTToday(): Date {
  const { year, month, day } = getKSTComponents(new Date());
  return toKSTMidnight(year, month, day);
}

/** KST 기준 해당 월 1일 자정(month: 1~12)의 UTC Date 반환 */
export function kstMonthStart(year: number, month: number): Date {
  return new Date(Date.UTC(year, month - 1, 1) - KST_OFFSET_MS);
}

/** KST 기준 해당 월 마지막 순간(23:59:59.999, month: 1~12)의 UTC Date 반환 */
export function kstMonthEnd(year: number, month: number): Date {
  return new Date(Date.UTC(year, month, 0, 23, 59, 59, 999) - KST_OFFSET_MS);
}

/** UTC Date의 KST 기준 시(0~23) 반환 */
export function kstHour(date: Date): number {
  return new Date(date.getTime() + KST_OFFSET_MS).getUTCHours();
}

/** UTC Date를 KST 기준 "YYYY.MM.DD HH:mm"으로 변환 (공유 카드·사진 스탬프 표시용) */
export function formatKSTDateTime(date: Date): string {
  const iso = new Date(date.getTime() + KST_OFFSET_MS).toISOString();
  return `${iso.slice(0, 10).replace(/-/g, ".")} ${iso.slice(11, 16)}`;
}

/** KST 기준 현재 연/월(month: 1~12) */
export function getKSTYearMonth(): { year: number; month: number } {
  const kst = new Date(Date.now() + KST_OFFSET_MS);
  return { year: kst.getUTCFullYear(), month: kst.getUTCMonth() + 1 };
}

/**
 * 기록 날짜("YYYY-MM-DD", KST) → 저장할 created_at.
 *  - 비어 있거나 오늘 → null (호출자는 기존대로 저장 시각을 쓴다)
 *  - 과거 → 그날 KST 12:00
 *  - 형식 오류·없는 날짜·미래 → throw
 */
export function resolvePastRecordDate(
  dateKey: string | null | undefined,
  now: Date = new Date(),
): Date | null {
  if (!dateKey) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) throw new Error("기록 날짜 형식이 올바르지 않습니다.");
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const noon = new Date(Date.UTC(year, month - 1, day, 12) - KST_OFFSET_MS);
  if (toKSTDateKey(noon) !== dateKey) throw new Error("존재하지 않는 날짜입니다.");

  const todayKey = toKSTDateKey(now);
  if (dateKey > todayKey) throw new Error("미래 날짜로는 기록할 수 없습니다.");
  if (dateKey === todayKey) return null;
  return noon;
}

/** (year, month: 1~12)가 현재 KST 월보다 미래인지 */
export function isFutureKSTMonth(year: number, month: number): boolean {
  const cur = getKSTYearMonth();
  return year > cur.year || (year === cur.year && month > cur.month);
}
