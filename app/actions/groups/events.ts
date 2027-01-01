"use server";

import { createServerSupabaseClient, createAdminSupabaseClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { checkGroupAccess } from "./_shared";
import { kstInputToDate, buildEventIcs, type GroupEvent } from "@/lib/utils/group-event";
import { getAppUrl } from "@/lib/utils/url";
import { isValidUUID } from "@/lib/utils/validation";
import { normalizeImageUrls } from "@/lib/utils/group-post";

const EVENT_COLUMNS =
  "id, group_id, created_by, title, description, starts_at, ends_at, location, online_url, image_urls";

export interface GroupEventInput {
  title: string;
  /** KST 날짜 "YYYY-MM-DD" */
  date: string;
  /** KST 시작 시각 "HH:mm" */
  startTime: string;
  /** KST 끝 시각 "HH:mm" (선택, 같은 날) */
  endTime?: string;
  location?: string;
  onlineUrl?: string;
  description?: string;
  imageUrls?: string[];
}

function toEventRow(input: GroupEventInput) {
  const title = input.title.trim();
  if (!title) throw new Error("일정 제목을 입력해주세요.");
  if (title.length > 200) throw new Error("일정 제목은 200자 이하여야 합니다.");

  const startsAt = kstInputToDate(input.date, input.startTime);
  if (!startsAt) throw new Error("일정 날짜와 시작 시각을 확인해주세요.");

  let endsAt: Date | null = null;
  if (input.endTime) {
    endsAt = kstInputToDate(input.date, input.endTime);
    if (!endsAt) throw new Error("끝 시각을 확인해주세요.");
    if (endsAt < startsAt) throw new Error("끝 시각은 시작 시각보다 늦어야 합니다.");
  }

  const location = input.location?.trim() || null;
  if (location && location.length > 500) throw new Error("장소는 500자 이하여야 합니다.");

  const onlineUrl = input.onlineUrl?.trim() || null;
  if (onlineUrl) {
    if (onlineUrl.length > 500) throw new Error("온라인 링크는 500자 이하여야 합니다.");
    if (!/^https?:\/\//i.test(onlineUrl)) {
      throw new Error("온라인 링크는 http:// 또는 https://로 시작해야 합니다.");
    }
  }

  return {
    title,
    description: input.description?.trim() || null,
    starts_at: startsAt.toISOString(),
    ends_at: endsAt ? endsAt.toISOString() : null,
    location,
    online_url: onlineUrl,
    image_urls: normalizeImageUrls(input.imageUrls, process.env.NEXT_PUBLIC_SUPABASE_URL),
  };
}

/**
 * 모임 일정 목록 (승인된 멤버·리더). 시작 시각 오름차순
 */
export async function getGroupEvents(groupId: string): Promise<GroupEvent[]> {
  const supabase = await createServerSupabaseClient();
  await checkGroupAccess(supabase, groupId, "member");

  const { data, error } = await supabase
    .from("group_events")
    .select(EVENT_COLUMNS)
    .eq("group_id", groupId)
    .order("starts_at", { ascending: true });

  if (error) {
    throw new Error(`일정 조회 실패: ${error.message}`);
  }

  return data ?? [];
}

/**
 * 모임 일정 등록 (리더·부리더)
 */
export async function createGroupEvent(
  groupId: string,
  input: GroupEventInput,
): Promise<GroupEvent> {
  const supabase = await createServerSupabaseClient();
  const { user } = await checkGroupAccess(supabase, groupId, "moderator");

  const { data, error } = await supabase
    .from("group_events")
    .insert({ ...toEventRow(input), group_id: groupId, created_by: user.id })
    .select(EVENT_COLUMNS)
    .single();

  if (error || !data) {
    throw new Error(`일정 등록 실패: ${error?.message ?? "알 수 없는 오류"}`);
  }

  revalidatePath(`/groups/${groupId}`);
  return data;
}

export interface PublicGroupCalendar {
  group: { id: string; name: string; description: string | null };
  events: { id: string; title: string; starts_at: string; ends_at: string | null }[];
}

/**
 * 공개 캘린더 (비로그인 포함 누구나). 리더가 일정 공개를 켠 모임만 내준다.
 * RLS를 우회하는 admin 클라이언트를 쓰므로 제목·날짜 컬럼만 고른다 —
 * 장소·온라인 링크·설명은 여기서 내보내지 않는다.
 */
export async function getPublicGroupCalendar(
  groupId: string,
): Promise<PublicGroupCalendar | null> {
  if (!isValidUUID(groupId)) return null;
  const supabase = createAdminSupabaseClient();

  const { data: group, error } = await supabase
    .from("groups")
    .select("id, name, description")
    .eq("id", groupId)
    .eq("calendar_public", true)
    .maybeSingle();

  if (error || !group) return null;

  const { data: events } = await supabase
    .from("group_events")
    .select("id, title, starts_at, ends_at")
    .eq("group_id", groupId)
    .order("starts_at", { ascending: true });

  return { group, events: events ?? [] };
}

/**
 * 일정 1건의 ICS 본문 (승인된 멤버·리더). 캘린더 앱으로 내보내기용
 */
export async function getGroupEventIcs(eventId: string): Promise<string> {
  const supabase = await createServerSupabaseClient();

  const { data: event, error } = await supabase
    .from("group_events")
    .select(`${EVENT_COLUMNS}, groups(name)`)
    .eq("id", eventId)
    .single();

  if (error || !event) {
    throw new Error("일정을 찾을 수 없습니다.");
  }
  await checkGroupAccess(supabase, event.group_id, "member");

  const { groups, ...eventRow } = event as GroupEvent & {
    groups: { name: string } | { name: string }[] | null;
  };
  const group = Array.isArray(groups) ? groups[0] ?? null : groups;

  return buildEventIcs(eventRow, {
    groupName: group?.name ?? "독서모임",
    eventUrl: `${getAppUrl()}/groups/${eventRow.group_id}?event=${eventRow.id}`,
  });
}

async function getEventGroupId(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  eventId: string,
): Promise<string> {
  const { data: event, error } = await supabase
    .from("group_events")
    .select("group_id")
    .eq("id", eventId)
    .single();

  if (error || !event) {
    throw new Error("일정을 찾을 수 없습니다.");
  }
  return event.group_id;
}

/**
 * 모임 일정 수정 (리더·부리더)
 */
export async function updateGroupEvent(
  eventId: string,
  input: GroupEventInput,
): Promise<GroupEvent> {
  const supabase = await createServerSupabaseClient();
  const groupId = await getEventGroupId(supabase, eventId);
  await checkGroupAccess(supabase, groupId, "moderator");

  const { data, error } = await supabase
    .from("group_events")
    .update({ ...toEventRow(input), updated_at: new Date().toISOString() })
    .eq("id", eventId)
    .select(EVENT_COLUMNS)
    .single();

  if (error || !data) {
    throw new Error(`일정 수정 실패: ${error?.message ?? "알 수 없는 오류"}`);
  }

  revalidatePath(`/groups/${groupId}`);
  return data;
}

/**
 * 모임 일정 삭제 (리더·부리더)
 */
export async function deleteGroupEvent(eventId: string): Promise<{ success: boolean }> {
  const supabase = await createServerSupabaseClient();
  const groupId = await getEventGroupId(supabase, eventId);
  await checkGroupAccess(supabase, groupId, "moderator");

  const { error } = await supabase.from("group_events").delete().eq("id", eventId);

  if (error) {
    throw new Error(`일정 삭제 실패: ${error.message}`);
  }

  revalidatePath(`/groups/${groupId}`);
  return { success: true };
}
