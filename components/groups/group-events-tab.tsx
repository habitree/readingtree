"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  MapPin,
  Pencil,
  PenLine,
  Plus,
  Trash2,
  Video,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { getAppUrl } from "@/lib/utils/url";
import { getKSTComponents, getKSTYearMonth, toKSTDateKey } from "@/lib/utils/timezone";
import {
  buildGoogleCalendarUrl,
  buildMonthGrid,
  groupEventsByDateKey,
  toKSTTimeInput,
  type GroupEvent,
} from "@/lib/utils/group-event";
import {
  createGroupEvent,
  updateGroupEvent,
  deleteGroupEvent,
  type GroupEventInput,
} from "@/app/actions/groups";
import { GroupShareMenu } from "./group-share-menu";
import { RecordPhotoStrip } from "@/components/records/record-photo-strip";
import { GROUP_IMAGE_MAX, type GroupPost } from "@/lib/utils/group-post";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const PAST_EVENTS_LIMIT = 10;

/** "1월 15일 (금) 19:30" 또는 끝 시각이 있으면 "… 19:30~21:00" (KST) */
export function formatEventTime(event: Pick<GroupEvent, "starts_at" | "ends_at">): string {
  const start = new Date(event.starts_at);
  const { month, day, dayOfWeek } = getKSTComponents(start);
  const base = `${month}월 ${day}일 (${WEEKDAYS[dayOfWeek]}) ${toKSTTimeInput(start)}`;
  return event.ends_at ? `${base}~${toKSTTimeInput(new Date(event.ends_at))}` : base;
}

const EMPTY_FORM: GroupEventInput = {
  title: "",
  date: "",
  startTime: "19:00",
  endTime: "",
  location: "",
  onlineUrl: "",
  description: "",
  imageUrls: [],
};

function eventToForm(event: GroupEvent): GroupEventInput {
  const start = new Date(event.starts_at);
  return {
    title: event.title,
    date: toKSTDateKey(start),
    startTime: toKSTTimeInput(start),
    endTime: event.ends_at ? toKSTTimeInput(new Date(event.ends_at)) : "",
    location: event.location ?? "",
    onlineUrl: event.online_url ?? "",
    description: event.description ?? "",
    imageUrls: event.image_urls,
  };
}

interface GroupEventsTabProps {
  groupId: string;
  groupName: string;
  events: GroupEvent[];
  isLoading: boolean;
  loadFailed: boolean;
  /** 리더·부리더 */
  canManage: boolean;
  currentUserId?: string;
  /** 공유 링크로 들어왔을 때 바로 열 일정 */
  initialEventId?: string;
  /** 다른 탭(사진첩)에서 열어 달라고 넘긴 일정 */
  openEventId: string | null;
  onOpenEventHandled: () => void;
  /** 일정에 연결된 후기를 보여 주기 위한 게시글 목록 */
  posts: GroupPost[];
  onWriteReview: (eventId: string) => void;
  onOpenPost: (postId: string) => void;
  onChanged: () => Promise<void> | void;
}

/**
 * 모임 일정 탭 — 월간 달력, 다가오는·지난 일정, 일정 상세(공유·캘린더 추가), 등록·수정·삭제
 */
export function GroupEventsTab({
  groupId,
  groupName,
  events,
  isLoading,
  loadFailed,
  canManage,
  currentUserId,
  initialEventId,
  openEventId,
  onOpenEventHandled,
  posts,
  onWriteReview,
  onOpenPost,
  onChanged,
}: GroupEventsTabProps) {
  const { t } = useTranslation();
  const [viewMonth, setViewMonth] = useState(getKSTYearMonth);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [detailEventId, setDetailEventId] = useState<string | null>(initialEventId ?? null);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [form, setForm] = useState<GroupEventInput>(EMPTY_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GroupEvent | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const todayKey = toKSTDateKey(new Date());
  const eventsByDate = useMemo(() => groupEventsByDateKey(events), [events]);
  const grid = useMemo(
    () => buildMonthGrid(viewMonth.year, viewMonth.month),
    [viewMonth.year, viewMonth.month],
  );

  const { upcoming, past } = useMemo(() => {
    const now = Date.now();
    const upcomingEvents = events.filter((e) => new Date(e.starts_at).getTime() >= now);
    const pastEvents = events
      .filter((e) => new Date(e.starts_at).getTime() < now)
      .reverse()
      .slice(0, PAST_EVENTS_LIMIT);
    return { upcoming: upcomingEvents, past: pastEvents };
  }, [events]);

  const detailEvent = events.find((e) => e.id === detailEventId) ?? null;
  const detailReviews = detailEvent ? posts.filter((post) => post.event_id === detailEvent.id) : [];

  // 사진첩에서 넘어온 일정 열기
  useEffect(() => {
    if (!openEventId) return;
    setDetailEventId(openEventId);
    onOpenEventHandled();
  }, [openEventId, onOpenEventHandled]);

  // 공유 링크로 들어온 일정이 있으면 그 달을 보여 준다
  useEffect(() => {
    if (!initialEventId) return;
    const target = events.find((e) => e.id === initialEventId);
    if (!target) return;
    const { year, month } = getKSTComponents(new Date(target.starts_at));
    setViewMonth({ year, month });
    setSelectedDateKey(toKSTDateKey(new Date(target.starts_at)));
  }, [initialEventId, events]);

  const moveMonth = (delta: number) => {
    setViewMonth(({ year, month }) => {
      const next = new Date(Date.UTC(year, month - 1 + delta, 1));
      return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 };
    });
  };

  const openCreate = () => {
    setEditingEventId(null);
    setForm({ ...EMPTY_FORM, date: selectedDateKey ?? todayKey });
    setIsFormOpen(true);
  };

  const openEdit = (event: GroupEvent) => {
    setDetailEventId(null);
    setEditingEventId(event.id);
    setForm(eventToForm(event));
    setIsFormOpen(true);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      if (editingEventId) {
        await updateGroupEvent(editingEventId, form);
      } else {
        await createGroupEvent(groupId, form);
      }
      toast.success(t("groups.eventSaved"));
      setIsFormOpen(false);
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("groups.saveFailed"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await deleteGroupEvent(deleteTarget.id);
      toast.success(t("groups.eventDeleted"));
      setDeleteTarget(null);
      setDetailEventId(null);
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("groups.deleteFailed"));
    } finally {
      setIsDeleting(false);
    }
  };

  const renderEventRow = (event: GroupEvent) => (
    <button
      key={event.id}
      type="button"
      onClick={() => setDetailEventId(event.id)}
      className="w-full text-left flex items-start gap-3 py-2 px-2 -mx-2 rounded-lg hover:bg-muted/50 transition-colors"
    >
      <CalendarDays className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium truncate">{event.title}</p>
        <p className="text-xs text-muted-foreground" suppressHydrationWarning>
          {formatEventTime(event)}
          {event.location ? ` · ${event.location}` : event.online_url ? ` · ${t("groups.eventOnline")}` : ""}
        </p>
      </div>
    </button>
  );

  const selectedEvents = selectedDateKey ? eventsByDate[selectedDateKey] ?? [] : [];
  const eventUrl = (event: GroupEvent) => `${getAppUrl()}/groups/${groupId}?event=${event.id}`;

  return (
    <>
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => moveMonth(-1)} aria-label={t("groups.eventPrevMonth")}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <CardTitle className="text-base tabular-nums">
                {viewMonth.year}년 {viewMonth.month}월
              </CardTitle>
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => moveMonth(1)} aria-label={t("groups.eventNextMonth")}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
            {canManage && (
              <Button size="sm" onClick={openCreate}>
                <Plus className="mr-1 h-4 w-4" />
                {t("groups.eventAdd")}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-7 text-center text-xs text-muted-foreground mb-1">
            {WEEKDAYS.map((day) => (
              <div key={day} className="py-1">{day}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {grid.map((dateKey, index) => {
              if (!dateKey) return <div key={`blank-${index}`} />;
              const count = eventsByDate[dateKey]?.length ?? 0;
              const isSelected = dateKey === selectedDateKey;
              return (
                <button
                  key={dateKey}
                  type="button"
                  onClick={() => setSelectedDateKey(isSelected ? null : dateKey)}
                  className={cn(
                    "relative aspect-square rounded-md text-sm flex flex-col items-center justify-center transition-colors hover:bg-muted",
                    dateKey === todayKey && "font-bold text-primary",
                    isSelected && "bg-primary text-primary-foreground hover:bg-primary",
                  )}
                  aria-label={`${dateKey}${count > 0 ? ` (${count})` : ""}`}
                >
                  <span suppressHydrationWarning>{Number(dateKey.slice(8))}</span>
                  {count > 0 && (
                    <span
                      className={cn(
                        "absolute bottom-1 h-1.5 w-1.5 rounded-full",
                        isSelected ? "bg-primary-foreground" : "bg-primary",
                      )}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {selectedDateKey && (
            <div className="mt-4 border-t pt-3">
              {selectedEvents.length > 0 ? (
                selectedEvents.map(renderEventRow)
              ) : (
                <p className="text-sm text-muted-foreground py-2">{t("groups.eventNoneOnDate")}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{t("groups.eventUpcoming")}</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-6">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : loadFailed ? (
            <p className="text-sm text-muted-foreground py-2">{t("groups.eventLoadFailed")}</p>
          ) : upcoming.length > 0 ? (
            upcoming.map(renderEventRow)
          ) : (
            <p className="text-sm text-muted-foreground py-2">
              {canManage ? t("groups.eventEmptyManage") : t("groups.eventEmpty")}
            </p>
          )}
        </CardContent>
      </Card>

      {past.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t("groups.eventPast")}</CardTitle>
          </CardHeader>
          <CardContent>{past.map(renderEventRow)}</CardContent>
        </Card>
      )}

      {/* 일정 상세 */}
      <Dialog open={!!detailEvent} onOpenChange={(open) => !open && setDetailEventId(null)}>
        {detailEvent && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{detailEvent.title}</DialogTitle>
              <DialogDescription suppressHydrationWarning>
                {formatEventTime(detailEvent)}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              {detailEvent.location && (
                <div className="flex items-start gap-2">
                  <MapPin className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
                  <span>{detailEvent.location}</span>
                </div>
              )}
              {detailEvent.online_url && (
                <div className="flex items-start gap-2">
                  <Video className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
                  <a
                    href={detailEvent.online_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline underline-offset-2 break-all"
                  >
                    {detailEvent.online_url}
                  </a>
                </div>
              )}
              {detailEvent.description && (
                <p className="whitespace-pre-wrap text-muted-foreground">{detailEvent.description}</p>
              )}
              {detailEvent.image_urls.map((url, index) => (
                <a key={`${url}-${index}`} href={url} target="_blank" rel="noopener noreferrer" className="block">
                  {/* 원본 비율을 알 수 없어 next/image 대신 img 를 쓴다 */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" className="w-full rounded-md" loading="lazy" />
                </a>
              ))}
              <div className="space-y-2 border-t pt-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">
                    {t("groups.eventReviews")} {detailReviews.length}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => onWriteReview(detailEvent.id)}>
                    <PenLine className="mr-1 h-4 w-4" />
                    {t("groups.eventWriteReview")}
                  </Button>
                </div>
                {detailReviews.map((post) => (
                  <button
                    key={post.id}
                    type="button"
                    onClick={() => onOpenPost(post.id)}
                    className="block w-full truncate rounded-md border px-3 py-2 text-left hover:bg-muted/50"
                  >
                    {post.title}
                    <span className="ml-2 text-xs text-muted-foreground">
                      {post.author?.name || t("groups.unknownUser")}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <DialogFooter className="flex-row flex-wrap gap-2 sm:justify-between">
              <div className="flex gap-2">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm">
                      <CalendarPlus className="mr-2 h-4 w-4" />
                      {t("groups.eventAddToCalendar")}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem asChild>
                      <a
                        href={buildGoogleCalendarUrl(detailEvent, {
                          groupName,
                          eventUrl: eventUrl(detailEvent),
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="mr-2 h-4 w-4" />
                        {t("groups.eventGoogleCalendar")}
                      </a>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <a href={`/api/groups/events/${detailEvent.id}/ics`}>
                        <CalendarDays className="mr-2 h-4 w-4" />
                        {t("groups.eventIcsFile")}
                      </a>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <GroupShareMenu
                  showLabel
                  referrerUserId={currentUserId}
                  context={{
                    kind: "group_event",
                    id: detailEvent.id,
                    title: `[${groupName}] ${detailEvent.title}`,
                    description: formatEventTime(detailEvent),
                    path: `/groups/${groupId}?event=${detailEvent.id}`,
                    ogImageUrl: `${getAppUrl()}/share/groups/${groupId}/opengraph-image`,
                    ctaLabel: t("groups.eventShareCta"),
                  }}
                />
              </div>
              {canManage && (
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => openEdit(detailEvent)}>
                    <Pencil className="mr-1 h-4 w-4" />
                    {t("common.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setDeleteTarget(detailEvent)}
                  >
                    <Trash2 className="mr-1 h-4 w-4" />
                    {t("common.delete")}
                  </Button>
                </div>
              )}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {/* 일정 등록·수정 */}
      <Dialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingEventId ? t("groups.eventEditTitle") : t("groups.eventAdd")}
            </DialogTitle>
            <DialogDescription>{t("groups.eventFormDesc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="event-title">{t("groups.eventTitleLabel")}</Label>
              <Input
                id="event-title"
                value={form.title}
                maxLength={200}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder={t("groups.eventTitlePlaceholder")}
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="event-date">{t("groups.eventDateLabel")}</Label>
                <Input
                  id="event-date"
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="event-start">{t("groups.eventStartLabel")}</Label>
                <Input
                  id="event-start"
                  type="time"
                  value={form.startTime}
                  onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="event-end">{t("groups.eventEndLabel")}</Label>
                <Input
                  id="event-end"
                  type="time"
                  value={form.endTime}
                  onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="event-location">{t("groups.eventLocationLabel")}</Label>
              <Input
                id="event-location"
                value={form.location}
                maxLength={500}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                placeholder={t("groups.eventLocationPlaceholder")}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="event-online">{t("groups.eventOnlineLabel")}</Label>
              <Input
                id="event-online"
                type="url"
                value={form.onlineUrl}
                maxLength={500}
                onChange={(e) => setForm({ ...form, onlineUrl: e.target.value })}
                placeholder="https://..."
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="event-description">{t("groups.eventDescriptionLabel")}</Label>
              <Textarea
                id="event-description"
                rows={3}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>{t("groups.photosLabel")}</Label>
              <RecordPhotoStrip
                urls={form.imageUrls ?? []}
                onChange={(urls) => setForm({ ...form, imageUrls: urls })}
                max={GROUP_IMAGE_MAX}
                disabled={isSaving}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsFormOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={handleSave} disabled={isSaving || !form.title.trim() || !form.date}>
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 삭제 확인 */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("groups.eventDeleteConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("groups.eventDeleteConfirmDesc").replace("{title}", deleteTarget?.title ?? "")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={isDeleting}>
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
