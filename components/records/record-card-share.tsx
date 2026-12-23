"use client";

/**
 * 기록을 "리딩 카드"로 공유하는 버튼 — 보기 시트(RecordViewSheet)용.
 *
 * 필사·사진·구절·메모 노트와 사진이 있는 독서 기록이 모두 노트 상세와 같은
 * SimpleShareDialog(링크·카카오·카드 복사·원본 이미지 복사)를 쓴다.
 */

import { useState } from "react";
import { Image as ImageIcon, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SimpleShareDialog } from "@/components/share/simple-share-dialog";
import { getNoteDetail } from "@/app/actions/notes";
import { getStampForShare, type StampShareData } from "@/app/actions/stamps/share";
import type { NoteWithBook } from "@/types/note";
import type { UnifiedRecord } from "@/types/unified-record";

export function canShareAsCard(record: UnifiedRecord): boolean {
  return record.source === "note" || record.imageUrls.length > 0;
}

/** 사진 독서 기록(reading_logs)을 카드가 받는 노트 형태로 변환 */
function stampToCardNote(stamp: StampShareData): NoteWithBook {
  return {
    id: stamp.id,
    user_id: stamp.userId,
    book_id: stamp.book?.id ?? null,
    title: null,
    type: "photo",
    content: stamp.memo ? JSON.stringify({ memo: stamp.memo }) : null,
    image_url: stamp.imageUrls[0] ?? null,
    page_number: stamp.endPage != null ? String(stamp.endPage) : null,
    is_public: stamp.isPublic,
    tags: null,
    related_user_book_ids: null,
    source_type: null,
    source_label: null,
    status: "published",
    reading_duration_seconds: stamp.durationSeconds,
    created_at: stamp.createdAt,
    updated_at: stamp.createdAt,
    reading_log_id: null,
    detail_kind: null,
    book: stamp.book
      ? {
          id: stamp.book.id,
          title: stamp.book.title,
          author: stamp.book.author,
          cover_image_url: stamp.book.coverImageUrl,
        }
      : undefined,
  };
}

export function RecordCardShare({ record }: { record: UnifiedRecord }) {
  const [cardNote, setCardNote] = useState<NoteWithBook | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleOpen = async () => {
    setIsLoading(true);
    try {
      if (record.source === "note") {
        setCardNote(await getNoteDetail(record.sourceId));
      } else {
        const stamp = await getStampForShare(record.sourceId);
        if (!stamp) throw new Error("기록을 불러올 수 없어요.");
        setCardNote(stampToCardNote(stamp));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "기록을 불러올 수 없어요.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <Button size="sm" onClick={handleOpen} disabled={isLoading} className="mt-2 h-10 w-full">
        {isLoading ? (
          <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
        ) : (
          <ImageIcon className="mr-1.5 h-4 w-4" />
        )}
        카드로 공유
      </Button>
      {cardNote && (
        <SimpleShareDialog
          note={cardNote}
          sharePath={
            record.source === "note" ? undefined : `/share/stamps/${record.sourceId}`
          }
          onClose={() => setCardNote(null)}
        />
      )}
    </>
  );
}
