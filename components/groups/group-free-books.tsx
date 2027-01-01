"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
import { BookOpen, Loader2, PenLine, X } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/lib/i18n";
import { typography, spacing, grids } from "@/lib/design-tokens";
import { getImageUrl, isValidImageUrl } from "@/lib/utils/image";
import { formatAuthor } from "@/lib/utils/book";
import {
  getGroupFreeBooks,
  shareUserBookToGroup,
  unshareUserBookFromGroup,
  type GroupFreeBook,
} from "@/app/actions/groups";
import { getUserBooksWithNotes } from "@/app/actions/books";
import { UserBookSelectDialog } from "@/components/books/user-book-select-dialog";

type MyBooks = Awaited<ReturnType<typeof getUserBooksWithNotes>>["books"];

interface GroupFreeBooksProps {
  groupId: string;
}

/**
 * 모임 자유도서 — 멤버가 자기 서재에서 올린 책. 책을 누르면 책별 공유 기록 페이지로 간다.
 */
export function GroupFreeBooks({ groupId }: GroupFreeBooksProps) {
  const { t } = useTranslation();
  const [freeBooks, setFreeBooks] = useState<GroupFreeBook[]>([]);
  const [myBooks, setMyBooks] = useState<MyBooks>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<GroupFreeBook | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [free, my] = await Promise.all([getGroupFreeBooks(groupId), getUserBooksWithNotes()]);
      setFreeBooks(free);
      setMyBooks(my.books || []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("errors.loadError"));
    } finally {
      setIsLoading(false);
    }
  }, [groupId, t]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAdd = async (userBook: { id: string; books?: { title?: string } | null }) => {
    setIsAdding(true);
    try {
      await shareUserBookToGroup(groupId, userBook.id);
      toast.success(t("groups.freeBookAdded").replace("{title}", userBook.books?.title || ""));
      await loadData();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("errors.saveError"));
    } finally {
      setIsAdding(false);
    }
  };

  const handleRemove = async () => {
    if (!removeTarget) return;
    try {
      await unshareUserBookFromGroup(groupId, removeTarget.userBookId);
      toast.success(t("groups.freeBookRemoved"));
      setRemoveTarget(null);
      await loadData();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("errors.saveError"));
    }
  };

  const myUserBookIds = new Set(freeBooks.filter((fb) => fb.isMine).map((fb) => fb.userBookId));

  return (
    <div className={spacing.pageSection}>
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h3 className={typography.sectionTitle}>{t("groups.freeBooksTitle")}</h3>
          <p className="text-sm text-muted-foreground">{t("groups.freeBooksDesc")}</p>
        </div>
        <UserBookSelectDialog
          books={myBooks}
          isLoading={isLoading}
          excludeBookIds={myUserBookIds}
          onSelect={handleAdd}
          isSelecting={isAdding}
          title={t("groups.freeBookAddTitle")}
          description={t("groups.freeBookAddDesc")}
          selectButtonText={t("groups.freeBookAddButton")}
        />
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : freeBooks.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {t("groups.freeBooksEmpty")}
          </CardContent>
        </Card>
      ) : (
        <div className={grids.groupBookGrid}>
          {freeBooks.map((freeBook) => (
            <div key={freeBook.id} className="relative group">
              <Link href={`/groups/${groupId}/books/${freeBook.bookId}`}>
                <Card className="overflow-hidden h-full hover:shadow-md transition-shadow">
                  <div className="relative aspect-[3/4] w-full bg-muted">
                    {isValidImageUrl(freeBook.coverImageUrl) ? (
                      <Image
                        src={getImageUrl(freeBook.coverImageUrl)}
                        alt={freeBook.title}
                        fill
                        className="object-cover"
                        sizes="(max-width: 640px) 33vw, (max-width: 1024px) 25vw, 20vw"
                      />
                    ) : (
                      <div className="flex items-center justify-center h-full">
                        <BookOpen className="h-6 w-6 text-muted-foreground" />
                      </div>
                    )}
                    <div className="absolute bottom-1 left-1">
                      <Avatar className="h-5 w-5 ring-1 ring-background">
                        <AvatarImage src={freeBook.owner.avatarUrl || undefined} />
                        <AvatarFallback className="text-[8px]">
                          {freeBook.owner.name?.[0] || "?"}
                        </AvatarFallback>
                      </Avatar>
                    </div>
                  </div>
                  <div className="p-2 sm:p-3 space-y-1">
                    <h4 className="font-semibold text-xs sm:text-sm line-clamp-2 leading-tight">
                      {freeBook.title}
                    </h4>
                    {freeBook.author && (
                      <p className="text-[10px] sm:text-xs text-muted-foreground line-clamp-1">
                        {formatAuthor(freeBook.author)}
                      </p>
                    )}
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] sm:text-xs text-muted-foreground truncate">
                        {freeBook.owner.name || t("groups.unknownUser")}
                      </span>
                      <Badge variant="secondary" className="shrink-0 text-[10px]">
                        <PenLine className="mr-1 h-3 w-3" />
                        {freeBook.noteCount}
                      </Badge>
                    </div>
                  </div>
                </Card>
              </Link>
              {freeBook.isMine && (
                <button
                  type="button"
                  className="absolute top-1 right-1 z-10 p-1 rounded-full bg-black/60 text-white hover:bg-black/80"
                  onClick={() => setRemoveTarget(freeBook)}
                  aria-label={t("groups.freeBookRemove")}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <AlertDialog open={!!removeTarget} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("groups.freeBookRemove")}</AlertDialogTitle>
            <AlertDialogDescription>{t("groups.freeBookRemoveDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleRemove}>{t("groups.freeBookRemove")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
