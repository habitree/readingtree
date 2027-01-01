import { NextResponse } from "next/server";
import { getGroupEventIcs } from "@/app/actions/groups/events";
import { isValidUUID } from "@/lib/utils/validation";

/**
 * 모임 일정 1건을 ICS 파일로 내려준다 (승인된 멤버·리더만).
 * 권한 검사는 getGroupEventIcs 안에서 한다.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  if (!isValidUUID(eventId)) {
    return NextResponse.json({ error: "일정을 찾을 수 없습니다." }, { status: 404 });
  }

  let ics: string;
  try {
    ics = await getGroupEventIcs(eventId);
  } catch {
    return NextResponse.json({ error: "일정을 찾을 수 없습니다." }, { status: 404 });
  }

  return new NextResponse(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="readtree-event-${eventId.slice(0, 8)}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
