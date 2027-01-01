"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CalendarDays,
  Heart,
  Loader2,
  MessageCircle,
  Pencil,
  PenLine,
  Pin,
  PinOff,
  Send,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatSmartDate } from "@/lib/utils/date";
import {
  GROUP_IMAGE_MAX,
  type GroupPost,
  type GroupPostCategory,
  type GroupPostComment,
} from "@/lib/utils/group-post";
import type { GroupEvent } from "@/lib/utils/group-event";
import {
  createGroupPost,
  updateGroupPost,
  deleteGroupPost,
  setGroupPostPinned,
  toggleGroupPostLike,
  getGroupPostComments,
  addGroupPostComment,
  deleteGroupPostComment,
  type GroupPostInput,
} from "@/app/actions/groups";
import { RecordPhotoStrip } from "@/components/records/record-photo-strip";

/** 대시보드의 다른 탭(일정·사진첩)이 게시판에 넘기는 요청 */
export type GroupBoardRequest =
  | { type: "open"; postId: string }
  | { type: "write"; eventId: string };

type CategoryFilter = "all" | GroupPostCategory;

const CATEGORY_LABEL_KEY = {
  free: "groups.postCategoryFree",
  review: "groups.postCategoryReview",
  notice: "groups.postCategoryNotice",
} as const satisfies Record<GroupPostCategory, string>;

const EMPTY_FORM: GroupPostInput = {
  category: "free",
  title: "",
  content: "",
  imageUrls: [],
  isPinned: false,
  eventId: null,
};

interface GroupBoardTabProps {
  groupId: string;
  posts: GroupPost[];
  events: GroupEvent[];
  isLoading: boolean;
  loadFailed: boolean;
  /** 리더·부리더 */
  canManage: boolean;
  currentUserId?: string;
  request: GroupBoardRequest | null;
  onRequestHandled: () => void;
  onChanged: () => Promise<void> | void;
}

/**
 * 모임 게시판 탭 — 분류별 목록, 글쓰기(사진 첨부), 상세(좋아요·댓글), 고정·수정·삭제
 */
export function GroupBoardTab({
  groupId,
  posts,
  events,
  isLoading,
  loadFailed,
  canManage,
  currentUserId,
  request,
  onRequestHandled,
  onChanged,
}: GroupBoardTabProps) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<CategoryFilter>("all");
  const [detailPostId, setDetailPostId] = useState<string | null>(null);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [form, setForm] = useState<GroupPostInput>(EMPTY_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GroupPost | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [comments, setComments] = useState<GroupPostComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [isCommenting, setIsCommenting] = useState(false);
  const [isLiking, setIsLiking] = useState(false);

  const filteredPosts = useMemo(
    () => (filter === "all" ? posts : posts.filter((post) => post.category === filter)),
    [posts, filter],
  );
  const detailPost = posts.find((post) => post.id === detailPostId) ?? null;
  const eventTitleById = useMemo(
    () => new Map(events.map((event) => [event.id, event.title])),
    [events],
  );

  // 다른 탭에서 넘어온 요청 처리 (글 열기 / 일정 후기 쓰기)
  useEffect(() => {
    if (!request) return;
    if (request.type === "open") {
      setDetailPostId(request.postId);
    } else {
      setEditingPostId(null);
      setForm({ ...EMPTY_FORM, category: "review", eventId: request.eventId });
      setIsFormOpen(true);
    }
    onRequestHandled();
  }, [request, onRequestHandled]);

  // 상세를 열면 댓글을 불러온다
  useEffect(() => {
    if (!detailPostId) return;
    let cancelled = false;
    setComments([]);
    setCommentText("");
    setCommentsLoading(true);
    getGroupPostComments(detailPostId)
      .then((data) => {
        if (!cancelled) setComments(data);
      })
      .catch(() => {
        if (!cancelled) toast.error(t("groups.postCommentsLoadFailed"));
      })
      .finally(() => {
        if (!cancelled) setCommentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [detailPostId, t]);

  const openCreate = () => {
    setEditingPostId(null);
    setForm({ ...EMPTY_FORM, category: filter === "all" || (filter === "notice" && !canManage) ? "free" : filter });
    setIsFormOpen(true);
  };

  const openEdit = (post: GroupPost) => {
    setDetailPostId(null);
    setEditingPostId(post.id);
    setForm({
      category: post.category,
      title: post.title,
      content: post.content,
      imageUrls: post.image_urls,
      // 고정은 리더·부리더만 다룬다. 일반 멤버가 고친 글은 고정이 풀린다
      isPinned: canManage ? post.is_pinned : false,
      eventId: post.event_id,
    });
    setIsFormOpen(true);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      if (editingPostId) {
        await updateGroupPost(editingPostId, form);
      } else {
        await createGroupPost(groupId, form);
      }
      toast.success(t("groups.postSaved"));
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
      await deleteGroupPost(deleteTarget.id);
      toast.success(t("groups.postDeleted"));
      setDeleteTarget(null);
      setDetailPostId(null);
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("groups.deleteFailed"));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleTogglePin = async (post: GroupPost) => {
    try {
      await setGroupPostPinned(post.id, !post.is_pinned);
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("groups.saveFailed"));
    }
  };

  const handleToggleLike = async (post: GroupPost) => {
    setIsLiking(true);
    try {
      await toggleGroupPostLike(post.id);
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("groups.saveFailed"));
    } finally {
      setIsLiking(false);
    }
  };

  const reloadComments = async (postId: string) => {
    setComments(await getGroupPostComments(postId));
    await onChanged();
  };

  const handleAddComment = async () => {
    if (!detailPost || !commentText.trim()) return;
    setIsCommenting(true);
    try {
      await addGroupPostComment(detailPost.id, commentText);
      setCommentText("");
      await reloadComments(detailPost.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("groups.saveFailed"));
    } finally {
      setIsCommenting(false);
    }
  };

  const handleDeleteComment = async (comment: GroupPostComment) => {
    try {
      await deleteGroupPostComment(comment.id);
      await reloadComments(comment.post_id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("groups.deleteFailed"));
    }
  };

  const renderCategoryBadge = (post: GroupPost) => (
    <Badge variant={post.category === "notice" ? "default" : "secondary"} className="shrink-0 text-xs">
      {t(CATEGORY_LABEL_KEY[post.category])}
    </Badge>
  );

  const filters: CategoryFilter[] = ["all", "notice", "free", "review"];

  return (
    <>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-1 flex-wrap">
          {filters.map((value) => (
            <Button
              key={value}
              variant={filter === value ? "default" : "outline"}
              size="sm"
              className="h-8"
              onClick={() => setFilter(value)}
            >
              {value === "all" ? t("groups.filterAll") : t(CATEGORY_LABEL_KEY[value])}
            </Button>
          ))}
        </div>
        <Button size="sm" onClick={openCreate}>
          <PenLine className="mr-1 h-4 w-4" />
          {t("groups.postWrite")}
        </Button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : loadFailed ? (
        <p className="text-sm text-muted-foreground py-6 text-center">{t("groups.postLoadFailed")}</p>
      ) : filteredPosts.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {t("groups.postEmpty")}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredPosts.map((post) => (
            <Card
              key={post.id}
              className={cn("cursor-pointer hover:shadow-md transition-shadow", post.is_pinned && "border-primary/40")}
              onClick={() => setDetailPostId(post.id)}
            >
              <CardContent className="p-4 space-y-2">
                <div className="flex items-center gap-2">
                  {post.is_pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-primary" />}
                  {renderCategoryBadge(post)}
                  <h3 className="font-semibold text-sm truncate">{post.title}</h3>
                </div>
                <p className="text-sm text-muted-foreground line-clamp-2 whitespace-pre-wrap">{post.content}</p>
                {post.image_urls.length > 0 && (
                  <div className="flex gap-2 overflow-hidden">
                    {post.image_urls.slice(0, 4).map((url, index) => (
                      <div key={`${url}-${index}`} className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md bg-muted">
                        <Image src={url} alt="" fill sizes="64px" className="object-cover" />
                      </div>
                    ))}
                    {post.image_urls.length > 4 && (
                      <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md bg-muted text-xs text-muted-foreground">
                        +{post.image_urls.length - 4}
                      </div>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="truncate">{post.author?.name || t("groups.unknownUser")}</span>
                  <span suppressHydrationWarning>{formatSmartDate(post.created_at)}</span>
                  <span className="ml-auto flex items-center gap-1">
                    <Heart className={cn("h-3.5 w-3.5", post.liked_by_me && "fill-current text-rose-500")} />
                    {post.like_count}
                  </span>
                  <span className="flex items-center gap-1">
                    <MessageCircle className="h-3.5 w-3.5" />
                    {post.comment_count}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* 글 상세 */}
      <Dialog open={!!detailPost} onOpenChange={(open) => !open && setDetailPostId(null)}>
        {detailPost && (
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <div className="flex items-center gap-2">
                {detailPost.is_pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-primary" />}
                {renderCategoryBadge(detailPost)}
              </div>
              <DialogTitle className="text-left">{detailPost.title}</DialogTitle>
              <DialogDescription className="flex items-center gap-2 text-left" suppressHydrationWarning>
                <Avatar className="h-5 w-5">
                  <AvatarImage src={detailPost.author?.avatar_url || undefined} />
                  <AvatarFallback className="text-[10px]">{detailPost.author?.name?.[0] || "?"}</AvatarFallback>
                </Avatar>
                {detailPost.author?.name || t("groups.unknownUser")} · {formatSmartDate(detailPost.created_at)}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              {detailPost.event_id && eventTitleById.has(detailPost.event_id) && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CalendarDays className="h-3.5 w-3.5" />
                  {t("groups.postLinkedEvent").replace("{title}", eventTitleById.get(detailPost.event_id) ?? "")}
                </p>
              )}
              <p className="text-sm whitespace-pre-wrap break-words">{detailPost.content}</p>
              {detailPost.image_urls.map((url, index) => (
                <a key={`${url}-${index}`} href={url} target="_blank" rel="noopener noreferrer" className="block">
                  {/* 원본 비율을 알 수 없어 next/image 대신 img 를 쓴다 */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" className="w-full rounded-md" loading="lazy" />
                </a>
              ))}

              <div className="flex items-center gap-2 flex-wrap border-t pt-3">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isLiking}
                  onClick={() => handleToggleLike(detailPost)}
                >
                  <Heart className={cn("mr-1 h-4 w-4", detailPost.liked_by_me && "fill-current text-rose-500")} />
                  {detailPost.like_count}
                </Button>
                <div className="ml-auto flex gap-1">
                  {canManage && (
                    <Button variant="ghost" size="sm" onClick={() => handleTogglePin(detailPost)}>
                      {detailPost.is_pinned ? (
                        <><PinOff className="mr-1 h-4 w-4" />{t("groups.postUnpin")}</>
                      ) : (
                        <><Pin className="mr-1 h-4 w-4" />{t("groups.postPin")}</>
                      )}
                    </Button>
                  )}
                  {detailPost.author_id === currentUserId && (
                    <Button variant="ghost" size="sm" onClick={() => openEdit(detailPost)}>
                      <Pencil className="mr-1 h-4 w-4" />
                      {t("common.edit")}
                    </Button>
                  )}
                  {(detailPost.author_id === currentUserId || canManage) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeleteTarget(detailPost)}
                    >
                      <Trash2 className="mr-1 h-4 w-4" />
                      {t("common.delete")}
                    </Button>
                  )}
                </div>
              </div>

              {/* 댓글 */}
              <div className="space-y-3 border-t pt-3">
                <p className="text-sm font-medium">
                  {t("groups.postComments")} {comments.length}
                </p>
                {commentsLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                ) : (
                  comments.map((comment) => (
                    <div key={comment.id} className="flex items-start gap-2">
                      <Avatar className="h-6 w-6 shrink-0">
                        <AvatarImage src={comment.author?.avatar_url || undefined} />
                        <AvatarFallback className="text-[10px]">{comment.author?.name?.[0] || "?"}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                          {comment.author?.name || t("groups.unknownUser")} · {formatSmartDate(comment.created_at)}
                        </p>
                        <p className="text-sm whitespace-pre-wrap break-words">{comment.content}</p>
                      </div>
                      {(comment.user_id === currentUserId || canManage) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 shrink-0 text-muted-foreground"
                          aria-label={t("common.delete")}
                          onClick={() => handleDeleteComment(comment)}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  ))
                )}
                <div className="flex gap-2">
                  <Input
                    value={commentText}
                    maxLength={1000}
                    onChange={(e) => setCommentText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) handleAddComment();
                    }}
                    placeholder={t("groups.postCommentPlaceholder")}
                  />
                  <Button
                    size="icon"
                    className="shrink-0"
                    disabled={isCommenting || !commentText.trim()}
                    aria-label={t("groups.postCommentSubmit")}
                    onClick={handleAddComment}
                  >
                    {isCommenting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>

      {/* 글쓰기·수정 */}
      <Dialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingPostId ? t("groups.postEditTitle") : t("groups.postWrite")}</DialogTitle>
            <DialogDescription>
              {form.eventId && eventTitleById.has(form.eventId)
                ? t("groups.postLinkedEvent").replace("{title}", eventTitleById.get(form.eventId) ?? "")
                : t("groups.postFormDesc")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>{t("groups.postCategoryLabel")}</Label>
              <Select
                value={form.category}
                onValueChange={(value) => setForm({ ...form, category: value as GroupPostCategory })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="free">{t("groups.postCategoryFree")}</SelectItem>
                  <SelectItem value="review">{t("groups.postCategoryReview")}</SelectItem>
                  {canManage && <SelectItem value="notice">{t("groups.postCategoryNotice")}</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="post-title">{t("groups.postTitleLabel")}</Label>
              <Input
                id="post-title"
                value={form.title}
                maxLength={200}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="post-content">{t("groups.postContentLabel")}</Label>
              <Textarea
                id="post-content"
                rows={6}
                value={form.content}
                maxLength={5000}
                onChange={(e) => setForm({ ...form, content: e.target.value })}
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
            {canManage && (
              <div className="flex items-center gap-3">
                <Switch
                  id="post-pinned"
                  checked={!!form.isPinned}
                  onCheckedChange={(checked) => setForm({ ...form, isPinned: checked })}
                />
                <Label htmlFor="post-pinned">{t("groups.postPinLabel")}</Label>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsFormOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={handleSave} disabled={isSaving || !form.title.trim() || !form.content.trim()}>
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
            <AlertDialogTitle>{t("groups.postDeleteConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("groups.postDeleteConfirmDesc")}</AlertDialogDescription>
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
