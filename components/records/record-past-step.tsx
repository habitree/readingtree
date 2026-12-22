"use client";

/**
 * RecordSheet - Past Step (REQ-0024)
 * 지난 날짜 기록: 날짜·책·시작/끝 페이지·읽은 시간·메모 → savePastReadingSession.
 * 타이머 없이 완료 상태로 바로 저장. 포인트·스트릭은 오늘 기록에만 적립된다.
 */

import Image from "next/image";
import { useEffect, useState, useTransition } from "react";
import { BookOpen, CalendarDays, ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { toKSTDateKey } from "@/lib/utils/timezone";
import { savePastReadingSession } from "@/app/actions/sessions";
import { getLastEndPage } from "@/app/actions/progress";
import { QuickBookSelector } from "@/components/books/quick-book-selector";
import { useRecordSheetStore, type RecordSheetBook } from "@/hooks/use-record-sheet";
import { RecordPageInput } from "./record-page-input";

const MEMO_MAX = 200;
const MAX_MINUTES = 24 * 60;

/** KST 기준 어제 "YYYY-MM-DD" */
function kstYesterdayKey(): string {
  return toKSTDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
}

interface Props {
  selectedBook: RecordSheetBook | null;
  prefillDate: string | null;
}

export function RecordPastStep({ selectedBook, prefillDate }: Props) {
  const todayKey = toKSTDateKey(new Date());
  const [recordDate, setRecordDate] = useState<string>(prefillDate ?? kstYesterdayKey());
  const [startPage, setStartPage] = useState<number>(0);
  const [endPage, setEndPage] = useState<number>(0);
  const [minutes, setMinutes] = useState<string>("");
  const [memo, setMemo] = useState("");
  const [isPending, startTransition] = useTransition();
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const { close, selectBook, openStart } = useRecordSheetStore();

  // 시작 페이지 자동 prefill (책 변경 시) — 직전 끝 페이지
  useEffect(() => {
    if (!selectedBook) return; // 책 없음 전환 시 초기화는 선택 핸들러에서
    let cancelled = false;
    getLastEndPage(selectedBook.id)
      .then((page) => {
        if (cancelled) return;
        setStartPage(page);
        setEndPage(page);
      })
      .catch(() => {
        if (!cancelled) setStartPage(0);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedBook]);

  const handleTotalPagesChange = (next: number | null) => {
    if (!selectedBook) return;
    selectBook({ ...selectedBook, totalPages: next });
  };

  const isToday = recordDate === todayKey;
  const durationMinutes = minutes.trim() === "" ? 0 : Number(minutes);
  const minutesInvalid =
    !Number.isFinite(durationMinutes) || durationMinutes < 0 || durationMinutes > MAX_MINUTES;
  const pagesInvalid = endPage < startPage;
  const nothingToSave = durationMinutes === 0 && endPage === startPage && memo.trim() === "";
  const canSave = !!recordDate && !isToday && !minutesInvalid && !pagesInvalid && !nothingToSave;

  const handleSave = () => {
    startTransition(async () => {
      try {
        await savePastReadingSession({
          record_date: recordDate,
          user_book_id: selectedBook?.id,
          start_page: startPage,
          end_page: endPage,
          duration_minutes: Math.floor(durationMinutes),
          memo: memo.trim() || undefined,
        });
        toast.success(`${recordDate.slice(5).replace("-", "/")} 기록을 저장했어요`, {
          description: "지난 날짜 기록은 포인트·연속 기록에 반영되지 않아요.",
        });
        close();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "지난 기록 저장에 실패했어요.";
        toast.error(msg);
      }
    });
  };

  return (
    <div className="space-y-5">
      {/* 날짜 */}
      <div className="space-y-2">
        <Label htmlFor="record-past-date" className="flex items-center gap-1.5 text-sm font-medium">
          <CalendarDays className="h-4 w-4 text-emerald-600" />
          기록 날짜
        </Label>
        <Input
          id="record-past-date"
          type="date"
          value={recordDate}
          max={todayKey}
          onChange={(e) => setRecordDate(e.target.value)}
          disabled={isPending}
          className="h-10 w-full sm:w-48"
        />
        {isToday ? (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            오늘 기록은 타이머로 남겨주세요.{" "}
            <button
              type="button"
              className="font-medium underline"
              onClick={() => openStart({ book: selectedBook })}
            >
              기록 시작으로 이동
            </button>
          </p>
        ) : (
          <p className="text-xs text-slate-400">
            달력·통계에 이 날짜로 표시돼요. 포인트·연속 기록은 오늘 기록에만 적립돼요.
          </p>
        )}
      </div>

      {/* 책 정보 + 변경 */}
      <button
        type="button"
        onClick={() => setIsPickerOpen(true)}
        disabled={isPending}
        className={cn(
          "group flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors",
          selectedBook
            ? "border-emerald-100 bg-emerald-50/50 hover:bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50"
            : "border-dashed border-slate-200 bg-slate-50 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:bg-slate-900",
        )}
        aria-label="책 변경"
      >
        {selectedBook?.coverImageUrl ? (
          <div className="relative h-12 w-9 flex-shrink-0 overflow-hidden rounded-md bg-slate-200 shadow-sm dark:bg-slate-700">
            <Image src={selectedBook.coverImageUrl} alt="" fill sizes="36px" className="object-cover" />
          </div>
        ) : (
          <div className="flex h-12 w-9 flex-shrink-0 items-center justify-center rounded-md bg-slate-200 dark:bg-slate-700">
            <BookOpen className="h-4 w-4 text-slate-400" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          {selectedBook ? (
            <>
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                {selectedBook.title}
              </p>
              <p className="mt-0.5 text-[10px] text-emerald-600 group-hover:underline dark:text-emerald-400">
                탭해서 다른 책으로 변경
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">책을 선택하세요</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                선택하지 않으면 자유 기록으로 저장됩니다
              </p>
            </>
          )}
        </div>
        <ChevronRight className="h-4 w-4 flex-shrink-0 text-slate-400" />
      </button>

      <Dialog open={isPickerOpen} onOpenChange={setIsPickerOpen}>
        <DialogContent className="max-w-xl max-h-[80dvh] overflow-hidden p-0 flex flex-col">
          <DialogHeader className="px-5 pt-5 pb-2">
            <DialogTitle>책 선택</DialogTitle>
            <DialogDescription>내 서재에서 책을 선택하거나, 책 없이 기록할 수 있어요.</DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-hidden px-5 pb-3">
            <QuickBookSelector
              onSelect={(book) => {
                selectBook({
                  id: book.id,
                  bookId: book.books.id,
                  title: book.books.title,
                  author: book.books.author,
                  coverImageUrl: book.books.cover_image_url,
                  totalPages: book.books.total_pages ?? null,
                });
                setIsPickerOpen(false);
              }}
            />
          </div>
          <div className="border-t px-5 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => {
                selectBook(null);
                setStartPage(0);
                setEndPage(0);
                setIsPickerOpen(false);
              }}
            >
              책 없이 자유 기록으로
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 페이지 */}
      <RecordPageInput
        id="record-past-start-page"
        label="시작 페이지"
        value={startPage}
        onChange={setStartPage}
        totalPages={selectedBook?.totalPages ?? null}
        bookId={selectedBook?.bookId ?? null}
        onTotalPagesChange={handleTotalPagesChange}
        disabled={isPending}
      />
      <RecordPageInput
        id="record-past-end-page"
        label="끝 페이지"
        value={endPage}
        onChange={setEndPage}
        totalPages={selectedBook?.totalPages ?? null}
        bookId={selectedBook?.bookId ?? null}
        onTotalPagesChange={handleTotalPagesChange}
        min={startPage}
        disabled={isPending}
        hint={
          pagesInvalid ? (
            <p className="text-xs text-red-500">끝 페이지는 시작 페이지보다 작을 수 없어요.</p>
          ) : (
            <p className="text-xs text-slate-400">읽은 페이지: {Math.max(0, endPage - startPage)}p</p>
          )
        }
      />

      {/* 읽은 시간 */}
      <div className="space-y-2">
        <Label htmlFor="record-past-minutes" className="text-sm font-medium">
          읽은 시간 <span className="text-xs text-slate-400">(분, 선택)</span>
        </Label>
        <div className="flex items-center gap-1">
          <Input
            id="record-past-minutes"
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_MINUTES}
            placeholder="예: 30"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            disabled={isPending}
            className="h-9 w-24 text-center"
          />
          <span className="text-xs text-slate-500">분</span>
        </div>
        {minutesInvalid && (
          <p className="text-xs text-red-500">0~{MAX_MINUTES}분 사이로 입력해주세요.</p>
        )}
      </div>

      {/* 메모 */}
      <div className="space-y-2">
        <Label htmlFor="record-past-memo" className="text-sm">
          간단 메모 <span className="text-xs text-slate-400">(선택)</span>
        </Label>
        <Textarea
          id="record-past-memo"
          placeholder="그날 읽은 부분의 짧은 인상"
          value={memo}
          onChange={(e) => setMemo(e.target.value.slice(0, MEMO_MAX))}
          maxLength={MEMO_MAX}
          className="h-20 resize-none"
          disabled={isPending}
        />
        <p className="text-right text-xs text-slate-400">
          {memo.length}/{MEMO_MAX}
        </p>
      </div>

      {/* 액션 */}
      <div className="flex gap-2 pt-2">
        <Button type="button" variant="outline" onClick={close} disabled={isPending} className="flex-1">
          취소
        </Button>
        <Button
          type="button"
          onClick={handleSave}
          disabled={isPending || !canSave}
          className="flex-1 bg-emerald-600 text-white hover:bg-emerald-700"
        >
          {isPending ? (
            <>
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              저장 중…
            </>
          ) : (
            "지난 기록 저장"
          )}
        </Button>
      </div>
    </div>
  );
}
