"use client";

import { useMemo } from "react";
import Image from "next/image";
import { Card, CardContent } from "@/components/ui/card";
import { CalendarDays, PenLine } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { buildGroupAlbum, type GroupPost } from "@/lib/utils/group-post";
import type { GroupEvent } from "@/lib/utils/group-event";

interface GroupAlbumTabProps {
  posts: GroupPost[];
  events: GroupEvent[];
  onOpenPost: (postId: string) => void;
  onOpenEvent: (eventId: string) => void;
}

/**
 * 모임 사진첩 탭 — 게시글과 일정에 올라온 사진을 최신순으로 모아 본다.
 * 사진을 누르면 원본 글이나 일정으로 간다.
 */
export function GroupAlbumTab({ posts, events, onOpenPost, onOpenEvent }: GroupAlbumTabProps) {
  const { t } = useTranslation();
  const items = useMemo(() => buildGroupAlbum(posts, events), [posts, events]);

  if (items.length === 0) {
    return (
      <Card className="border-dashed">
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          {t("groups.albumEmpty")}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-1.5">
      {items.map((item, index) => (
        <button
          key={`${item.source}-${item.sourceId}-${index}`}
          type="button"
          onClick={() =>
            item.source === "post" ? onOpenPost(item.sourceId) : onOpenEvent(item.sourceId)
          }
          className="group relative aspect-square overflow-hidden rounded-md bg-muted"
          aria-label={item.title}
        >
          <Image
            src={item.url}
            alt={item.title}
            fill
            sizes="(max-width: 640px) 33vw, (max-width: 1024px) 25vw, 20vw"
            className="object-cover transition-transform group-hover:scale-105"
          />
          <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-black/55 px-1.5 py-1 text-[10px] text-white">
            {item.source === "post" ? (
              <PenLine className="h-3 w-3 shrink-0" />
            ) : (
              <CalendarDays className="h-3 w-3 shrink-0" />
            )}
            <span className="truncate">{item.title}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
