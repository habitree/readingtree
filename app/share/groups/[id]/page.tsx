import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { CalendarDays, Users } from "lucide-react";

import { Button } from "@/components/ui/button";
import { getPublicGroupCalendar } from "@/app/actions/groups";
import { buildShareMetadata, buildShareNotFoundMetadata } from "@/lib/og/meta";
import { getKSTComponents } from "@/lib/utils/timezone";
import { toKSTTimeInput } from "@/lib/utils/group-event";
import { ReferralTracker } from "@/components/share/referral-tracker";

/**
 * 모임 공개 캘린더 페이지.
 *
 * 리더가 설정에서 "일정 공개"를 켠 모임만 열린다. 로그인 없이 누구나 볼 수 있고,
 * 일정의 제목과 날짜만 보여 준다 — 장소·온라인 링크·설명은 멤버에게만 보인다.
 */

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const PAST_EVENTS_LIMIT = 5;

// generateMetadata + 페이지 렌더에서 각각 호출되므로 cache()로 요청 내 DB 중복 조회 제거
const fetchCalendar = cache(async (groupId: string) => {
  const data = await getPublicGroupCalendar(groupId);
  if (!data) return null;

  const now = Date.now();
  return {
    group: data.group,
    upcoming: data.events.filter((e) => new Date(e.starts_at).getTime() >= now),
    past: data.events
      .filter((e) => new Date(e.starts_at).getTime() < now)
      .reverse()
      .slice(0, PAST_EVENTS_LIMIT),
  };
});

function formatEventTime(event: { starts_at: string; ends_at: string | null }): string {
  const start = new Date(event.starts_at);
  const { year, month, day, dayOfWeek } = getKSTComponents(start);
  const base = `${year}년 ${month}월 ${day}일 (${WEEKDAYS[dayOfWeek]}) ${toKSTTimeInput(start)}`;
  return event.ends_at ? `${base}~${toKSTTimeInput(new Date(event.ends_at))}` : base;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const data = await fetchCalendar(id);
  if (!data) return buildShareNotFoundMetadata("group");

  return buildShareMetadata({
    kind: "group",
    id,
    path: `/share/groups/${id}`,
    ogTitle: `${data.group.name} 일정`,
    ogDescription: data.group.description || "함께 읽고 기록을 나누는 독서모임의 일정입니다.",
    ogType: "website",
  });
}

export default async function SharedGroupCalendarPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const data = await fetchCalendar(id);
  if (!data) notFound();

  const { upcoming, past } = data;

  return (
    <main className="mx-auto max-w-2xl px-4 py-10 space-y-8">
      <ReferralTracker />

      <header className="space-y-2">
        <p className="flex items-center gap-1.5 text-sm font-medium text-primary">
          <Users className="h-4 w-4" />
          독서모임
        </p>
        <h1 className="text-2xl font-bold tracking-tight">{data.group.name}</h1>
        {data.group.description && (
          <p className="text-sm text-muted-foreground">{data.group.description}</p>
        )}
      </header>

      <section className="space-y-3">
        <h2 className="text-base font-semibold">다가오는 일정</h2>
        {upcoming.length > 0 ? (
          <ul className="divide-y rounded-lg border">
            {upcoming.map((event) => (
              <li key={event.id} className="flex items-start gap-3 p-4">
                <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="font-medium">{event.title}</p>
                  <p className="text-sm text-muted-foreground">{formatEventTime(event)}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">예정된 일정이 없습니다.</p>
        )}
      </section>

      {past.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">지난 일정</h2>
          <ul className="divide-y rounded-lg border">
            {past.map((event) => (
              <li key={event.id} className="flex items-start gap-3 p-4 text-muted-foreground">
                <CalendarDays className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <p className="font-medium">{event.title}</p>
                  <p className="text-sm">{formatEventTime(event)}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="space-y-3 border-t pt-6 text-center">
        <p className="text-sm text-muted-foreground">
          장소와 참여 방법은 모임 멤버에게만 보입니다.
        </p>
        <Button asChild>
          <Link href={`/groups/${id}`}>모임 보러 가기</Link>
        </Button>
      </footer>
    </main>
  );
}
