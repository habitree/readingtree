"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { useTranslation } from "@/lib/i18n";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Share2, Check, Image as ImageIcon, Download, Link as LinkIcon, Trees } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { getImageUrl } from "@/lib/utils/image";
import { getAppUrl } from "@/lib/utils/url";
import { isClipboardSupported, isMobile, isIOS, downloadImage } from "@/lib/utils/device";
import { copyImageToClipboard, isMobileClipboardSupported } from "@/lib/utils/clipboard";
import { ShareNoteCard, type RelatedBookInfo } from "./share-note-card";
import type { NoteWithBook } from "@/types/note";
import { getUserById } from "@/app/actions/profile";
import { addStampToBlob } from "@/lib/utils/stamp";
import { getUserBooks } from "@/app/actions/books";
import { loadKakaoSdk, isKakaoShareAvailable } from "@/lib/kakao/sdk";
import { parseNoteContentFields } from "@/lib/utils/note";
import { useAuth } from "@/contexts/auth-context";

/**
 * 캔버스 하단 여백을 트리밍하여 빈 화면을 제거하는 유틸 함수
 * 중앙 영역을 스캔하여 마지막 콘텐츠 행을 찾고, 적절한 패딩을 남긴 채 하단을 잘라냄
 */
function trimCanvasBottom(canvas: HTMLCanvasElement, paddingPx = 80): HTMLCanvasElement {
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const { width, height } = canvas;
  // 둥근 모서리 영역을 피해 중앙 60% 영역만 샘플링
  const sampleX = Math.floor(width * 0.2);
  const sampleW = Math.floor(width * 0.6);
  const imageData = ctx.getImageData(sampleX, 0, sampleW, height);
  const pixels = imageData.data;

  let lastContentRow = height - 1;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < sampleW; x++) {
      const idx = (y * sampleW + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const a = pixels[idx + 3];
      // 흰색/거의 흰색이 아닌 픽셀 발견
      if (a > 10 && (r < 248 || g < 248 || b < 248)) {
        lastContentRow = y;
        break;
      }
    }
    if (lastContentRow < height - 1) break;
  }

  const newHeight = Math.min(height, lastContentRow + paddingPx);

  // 트리밍할 양이 미미하면(5% 미만) 원본 반환
  if (newHeight > height * 0.95) return canvas;

  const trimmed = document.createElement("canvas");
  trimmed.width = width;
  trimmed.height = newHeight;
  const tCtx = trimmed.getContext("2d");
  if (!tCtx) return canvas;

  tCtx.drawImage(canvas, 0, 0, width, newHeight, 0, 0, width, newHeight);
  return trimmed;
}

interface SimpleShareDialogProps {
  note: NoteWithBook;
  /** 공개 공유 페이지 경로. 기본값은 노트 공유 페이지 */
  sharePath?: string;
  /** 전달하면 트리거 버튼 없이 열린 상태로 렌더하고, 닫힐 때 호출한다 */
  onClose?: () => void;
}

/**
 * 사용자 요청 기반 3버튼 공유 다이얼로그
 * 1. 링크 공유: 해당 기록 페이지 링크 복사
 * 2. 카드 복사: 고도화된 카드 디자인 자체를 이미지로 복사
 * 3. 이미지 복사: 업로드된 원본 이미지(필사/사진)만 복사 (이미지 있을 경우에만)
 */
export function SimpleShareDialog({ note, sharePath = `/share/notes/${note.id}`, onClose }: SimpleShareDialogProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(!!onClose);
  const [linkCopied, setLinkCopied] = useState(false);
  const [cardCopied, setCardCopied] = useState(false);
  const [photoCopied, setPhotoCopied] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [kakaoShared, setKakaoShared] = useState(false);
  const [user, setUser] = useState<{ id: string; name: string; avatar_url: string | null } | null>(null);
  const [relatedBooks, setRelatedBooks] = useState<RelatedBookInfo[]>([]);
  const [includeBranding, setIncludeBranding] = useState(true);
  const { user: currentUser, profile } = useAuth();
  const cardRef = useRef<HTMLDivElement>(null);
  const captureRef = useRef<HTMLDivElement>(null); // 캡처 전용 Hidden 요소 Ref
  const isCapturingRef = useRef(false); // race condition 방지용
  const isMountedRef = useRef(true); // unmount 후 setState 방지용

  // 사용자 정보 + 연결된 책 정보 가져오기
  useEffect(() => {
    isMountedRef.current = true;

    if (open && note.user_id) {
      // 현재 로그인 사용자와 기록 작성자가 같으면 profile 즉시 사용 (비동기 지연 방지)
      if (currentUser?.id === note.user_id && profile) {
        setUser({ id: profile.id, name: profile.name, avatar_url: profile.avatar_url });
      } else {
        getUserById(note.user_id).then((userData) => {
          if (userData && isMountedRef.current) {
            setUser(userData);
          }
        });
      }
    }

    // 연결된 책 정보 로드
    if (open && note.related_user_book_ids && note.related_user_book_ids.length > 0) {
      getUserBooks().then((allBooks) => {
        if (!isMountedRef.current) return;
        const ids = note.related_user_book_ids!;
        const matched = (allBooks || [])
          .filter((ub: any) => ids.includes(ub.id))
          .map((ub: any) => ({
            id: ub.id,
            title: ub.books?.title || t("share.unknownBook"),
            author: ub.books?.author || null,
            coverImageUrl: ub.books?.cover_image_url || null,
          }));
        setRelatedBooks(matched);
      }).catch(() => {
        // 연결된 책 로드 실패 시 무시
      });
    } else if (open) {
      setRelatedBooks([]);
    }

    return () => {
      isMountedRef.current = false;
    };
  }, [open, note.user_id, note.related_user_book_ids, currentUser?.id, profile]);

  // 이미지가 있는지 확인 (필사/사진 타입)
  const hasImage =
    (note.type === "transcription" || note.type === "photo") &&
    !!note.image_url;

  // 공유 링크 생성 (ref 파라미터 포함) — 항상 정식 도메인 사용
  const getShareUrl = () => {
    const baseUrl = getAppUrl();
    if (note.is_public) {
      const url = `${baseUrl}${sharePath}`;
      return currentUser ? `${url}?ref=${currentUser.id}` : url;
    }
    return null;
  };

  const shareUrl = getShareUrl();

  // 1. 링크 공유 (링크 복사)
  const handleCopyLink = async () => {
    if (!shareUrl) {
      toast.error(t("share.privateNoteWarning"));
      return;
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      setLinkCopied(true);
      toast.success(t("share.linkCopied2"));

      setTimeout(() => {
        setLinkCopied(false);
      }, 2000);
    } catch (error) {
      console.error("Failed to copy link:", error);
      toast.error(t("share.linkShare") + " " + t("common.retry"));
    }
  };

  // 2. 카드 복사 (디자인 캡처) - 완전 재구현
  const handleCopyCardImage = async (e?: React.MouseEvent) => {
    // 중복 클릭 방지 (ref 기반으로 race condition 제거)
    if (isCapturingRef.current) {
      return;
    }
    isCapturingRef.current = true;

    // PC 버전 레이아웃 (captureRef) 사용
    const targetElement = captureRef.current;

    if (!targetElement) {
      toast.error(t("share.cardCopy") + " " + t("common.retry"));
      return;
    }

    try {
      // 캡처 모드 활성화
      setIsCapturing(true);
      toast.info(t("common.loading"));

      // Step 0: 폰트 로딩 대기 (텍스트 레이아웃 안정화)
      await document.fonts.ready;

      // Step 1: 모든 이미지가 로드될 때까지 대기
      const images = Array.from(targetElement.querySelectorAll("img")) as HTMLImageElement[];

      // 이미지 로드 확인 (타임아웃 5초) + img.decode() 추가로 디코딩 완료 보장
      await Promise.all(
        images.map((img, index) => {
          return new Promise<void>(async (resolve) => {
            // 이미 로드된 이미지 - decode()로 디코딩 완료 보장
            if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
              try {
                await img.decode();
              } catch (e) {
                console.warn(`[Card copy] Image ${index + 1}/${images.length} decode failed:`, e);
              }
              resolve();
              return;
            }

            const timeout = setTimeout(() => {
              console.warn(`[Card copy] Image ${index + 1}/${images.length} timeout:`, img.src);
              resolve();
            }, 5000);

            img.onload = async () => {
              clearTimeout(timeout);
              // 디코딩 완료 보장
              try {
                await img.decode();
              } catch (e) {
                console.warn(`[Card copy] Image ${index + 1}/${images.length} decode failed:`, e);
              }
              resolve();
            };

            img.onerror = (e) => {
              console.error(`[Card copy] Image ${index + 1}/${images.length} load failed:`, img.src, e);
              clearTimeout(timeout);
              resolve();
            };
          });
        })
      );

      // Step 2: 렌더링 안정화 대기 (모바일은 추가 대기 시간 필요)
      const isMobileDevice = isMobile();
      const stabilizationTime = isMobileDevice ? 1500 : 1000;
      await new Promise((resolve) => setTimeout(resolve, stabilizationTime));

      // 모바일: 추가 RAF 사이클 대기 (렌더링 완료 보장)
      if (isMobileDevice) {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }

      // Step 3: html2canvas로 캡처
      // [v4.1 업데이트] PC와 모바일 동일한 스케일 적용 - 2048px 출력으로 통일
      // 이로써 모바일에서도 PC와 동일한 품질/비율의 이미지 생성
      const CARD_WIDTH = 960;
      const TARGET_WIDTH = 2048; // PC/모바일 동일하게 2048px 출력
      const calculatedScale = TARGET_WIDTH / CARD_WIDTH; // 2.133 고정

      const html2canvasModule = await import("html2canvas");
      const html2canvas = html2canvasModule.default as any;

      // 모바일에서 메모리 이슈 방지를 위한 렌더링 최적화
      const canvas = await html2canvas(targetElement, {
        scale: calculatedScale,
        useCORS: true,
        allowTaint: false,
        backgroundColor: "#ffffff",
        logging: !isMobileDevice, // 모바일에서는 로깅 비활성화 (성능)
        imageTimeout: isMobileDevice ? 20000 : 15000, // 모바일은 타임아웃 여유 있게
        windowWidth: CARD_WIDTH, // 실제 카드 너비와 일치
        windowHeight: targetElement.scrollHeight, // 실제 높이 반영
        scrollX: 0,
        scrollY: 0,
        x: 0,
        y: 0,
        width: CARD_WIDTH,
        height: targetElement.scrollHeight,
        foreignObjectRendering: false, // 호환성 위해 false 유지
        removeContainer: true, // 메모리 정리
        onclone: (clonedDoc: Document, clonedElement: HTMLElement) => {
          // 클론된 요소에 명시적 스타일 적용 (모바일 렌더링 일관성 보장)
          clonedElement.style.width = `${CARD_WIDTH}px`;
          clonedElement.style.transform = 'none';
          clonedElement.style.position = 'relative';
          clonedElement.style.left = '0';
          clonedElement.style.top = '0';

          // 모든 이미지에 crossOrigin 속성 확인
          const images = clonedElement.querySelectorAll('img');
          images.forEach((img) => {
            if (!img.crossOrigin) {
              img.crossOrigin = 'anonymous';
            }
          });

        }
      });

      // Step 4: 캔버스 하단 여백 트리밍 (빈 화면 제거)
      const trimmedCanvas = trimCanvasBottom(canvas);

      // Step 5: Canvas를 Blob으로 변환 (품질 최적화)

      // PNG는 무손실이므로 quality 파라미터 불필요, 더 안정적인 변환
      const blob = await new Promise<Blob>((resolve, reject) => {
        try {
          trimmedCanvas.toBlob(
            (blob: Blob | null) => {
              if (blob && blob.size > 0) {
                resolve(blob);
              } else {
                console.error("[Card copy] Blob conversion failed - empty Blob");
                reject(new Error("Image conversion failed: empty image"));
              }
            },
            "image/png"
          );
        } catch (blobError) {
          console.error("[Card copy] Blob conversion exception:", blobError);
          reject(blobError);
        }
      });

      // Step 6: 클립보드에 복사 (모바일 호환성 개선)
      // copyImageToClipboard 유틸리티 사용 (모바일 호환성 처리 포함)
      const clipboardSuccess = await copyImageToClipboard(blob, {
        onSuccess: () => {
          setCardCopied(true);
          toast.success(t("share.cardCopied"));
          setTimeout(() => {
            setCardCopied(false);
          }, 2000);
        },
        onError: (error) => {
        }
      });

      // 클립보드 복사 실패 시 다운로드로 fallback
      if (!clipboardSuccess) {
        const filename = `readtree-card-${note.id}-${Date.now()}.png`;
        downloadImage(blob, filename);
        setCardCopied(true);
        const isMobileDevice = isMobile();
        toast.success(t("share.cardCopied"));
        setTimeout(() => {
          setCardCopied(false);
        }, 2000);
      }
    } catch (error) {
      console.error("Card copy error:", error);
      toast.error(t("share.cardCopy") + " " + t("common.retry"));
    } finally {
      isCapturingRef.current = false;
      setIsCapturing(false);
    }
  };

  // 3. 이미지 복사 (원본 이미지)
  const handleCopyPhotoOnly = async () => {
    if (!note.image_url) {
      toast.error(t("share.imageLoadError"));
      return;
    }

    try {
      const imageUrl = getImageUrl(note.image_url);

      // 이미지를 이미지 객체로 로드
      const img = new (window as any).Image();
      img.crossOrigin = "anonymous";

      const loadImage = new Promise((resolve, reject) => {
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Failed to load image"));
        img.src = imageUrl;
      });

      await toast.promise(loadImage, {
        loading: t("common.loading"),
        success: t("share.originalCopy"),
        error: t("share.imageLoadError"),
      });

      const loadedImg = await loadImage as HTMLImageElement;

      // Canvas를 사용하여 PNG로 변환 (클립보드 호환성)
      const canvas = document.createElement("canvas");
      canvas.width = loadedImg.width;
      canvas.height = loadedImg.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Cannot create canvas context");

      ctx.drawImage(loadedImg, 0, 0);

      canvas.toBlob(async (blob: Blob | null) => {
        if (!blob) {
          toast.error(t("share.imageLoadError"));
          return;
        }

        // 스템프 적용
        let finalBlob = blob;
        try {
          finalBlob = await addStampToBlob(blob, new Date(note.created_at), includeBranding ? { brandingUrl: "read.habitree.io" } : undefined);
        } catch (stampError) {
          console.error("Stamp application failed, using original image:", stampError);
          // 스탬프 적용 실패 시 원본 사용
        }

        // 모바일에서 클립보드 복사 시도
        const clipboardSuccess = await copyImageToClipboard(finalBlob, {
          onSuccess: () => {
            setPhotoCopied(true);
            toast.success(t("share.originalCopied"));
            setTimeout(() => {
              setPhotoCopied(false);
            }, 2000);
          },
          onError: (error) => {
          }
        });

        // 클립보드 복사 실패 시 다운로드로 fallback
        if (!clipboardSuccess) {
          try {
            const filename = `readtree-image-${note.id}-${Date.now()}.png`;
            downloadImage(finalBlob, filename);
            setPhotoCopied(true);
            const isMobileDevice = isMobile();
            toast.success(t("share.originalCopied"));

            setTimeout(() => {
              setPhotoCopied(false);
            }, 2000);
          } catch (downloadError) {
            console.error("Download also failed:", downloadError);
            toast.error(t("share.originalCopy") + " " + t("common.retry"));
          }
        }
      }, "image/png");
    } catch (error) {
      console.error("Image processing failed:", error);
      toast.error(t("share.imageLoadError"));
    }
  };

  // 카카오 공유 가능 여부
  const showKakao = isKakaoShareAvailable();

  // 4. 카카오톡 공유
  const handleKakaoShare = useCallback(async () => {
    if (!note.is_public) {
      toast.error(t("share.privateNoteWarning"));
      return;
    }

    try {
      const kakao = await loadKakaoSdk();
      if (!kakao) {
        toast.error(t("share.kakaoShare") + " " + t("common.retry"));
        return;
      }

      const baseUrl = getAppUrl();
      const shareUrlBase = `${baseUrl}${sharePath}`;
      const shareUrl = currentUser ? `${shareUrlBase}?ref=${currentUser.id}` : shareUrlBase;

      // description 결정: 필사 OCR > 인용구 > 메모 > 기본 문구
      let description = t("share.defaultDescription");
      if (note.transcription?.extracted_text) {
        description = note.transcription.extracted_text;
      } else if (note.content) {
        const { quote, memo } = parseNoteContentFields(note.content);
        if (quote) {
          description = quote;
        } else if (memo) {
          description = memo;
        }
      }
      // 100자 제한
      if (description.length > 100) {
        description = description.slice(0, 97) + "...";
      }

      // OG 이미지 URL 사용 (동적 생성 이미지)
      const ogImageUrl = `${baseUrl}${sharePath}/opengraph-image`;
      const bookTitle = note.book?.title || t("share.readingNote");

      kakao.Share.sendDefault({
        objectType: "feed",
        content: {
          title: t("share.readingNoteTitle", { title: bookTitle }),
          description,
          imageUrl: ogImageUrl,
          imageWidth: 1200,
          imageHeight: 630,
          link: {
            mobileWebUrl: shareUrl,
            webUrl: shareUrl,
          },
        },
        buttons: [
          {
            title: t("share.viewNote"),
            link: {
              mobileWebUrl: shareUrl,
              webUrl: shareUrl,
            },
          },
        ],
      });

      setKakaoShared(true);
      toast.success(t("share.shareDone"));
      setTimeout(() => setKakaoShared(false), 2000);
    } catch (error) {
      console.error("Kakao share failed:", error);
      toast.error(t("share.kakaoShare") + " " + t("common.retry"));
    }
  }, [note, sharePath, currentUser, t]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onClose?.();
      }}
    >
      {!onClose && (
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2">
          <Share2 className="h-4 w-4" />
          {t("share.share")}
        </Button>
      </DialogTrigger>
      )}
      <DialogContent className="max-w-5xl max-h-[98vh] overflow-y-auto p-0 border-none bg-transparent shadow-none">
        <div className="bg-white dark:bg-slate-950 rounded-t-[2.5rem] sm:rounded-[2.5rem] overflow-hidden flex flex-col h-full shadow-2xl border border-slate-200 dark:border-slate-800">
          <DialogHeader className="p-6 sm:p-8 pb-4">
            <DialogTitle className="text-xl sm:text-2xl font-black italic tracking-tighter text-forest-600">Share Your Insight</DialogTitle>
            <DialogDescription className="text-sm font-bold text-slate-400">
              {t("share.shareInsightDesc")}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto p-4 sm:p-8 pt-2">
            {/* 공유 버튼 그리드 */}
            <div className={cn(
              "grid gap-3 mb-6",
              showKakao ? "grid-cols-2 md:grid-cols-4" : "grid-cols-1 md:grid-cols-3"
            )}>
              {/* 1. 링크 공유 */}
              <Button
                onClick={handleCopyLink}
                variant={linkCopied ? "success" : "outline"}
                size="sm"
                className="h-11 rounded-xl gap-2 font-semibold transition-all duration-300"
                disabled={!note.is_public}
              >
                {linkCopied ? (
                  <>
                    <Check className="h-4 w-4" />
                    {t("share.linkCopied2")}
                  </>
                ) : (
                  <>
                    <LinkIcon className="h-4 w-4" />
                    {t("share.linkShare")}
                  </>
                )}
              </Button>

              {/* 2. 카카오톡 공유 */}
              {showKakao && (
                <Button
                  onClick={handleKakaoShare}
                  variant={kakaoShared ? "success" : "kakao"}
                  size="sm"
                  className="h-11 rounded-xl gap-2 font-semibold transition-all duration-300"
                  disabled={!note.is_public}
                >
                  {kakaoShared ? (
                    <>
                      <Check className="h-4 w-4" />
                      {t("share.shareDone")}
                    </>
                  ) : (
                    <>
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 18 18"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                      >
                        <path
                          d="M9 0C4.03 0 0 3.27 0 7.3c0 2.55 1.7 4.8 4.25 6.05L3.5 17.5l4.5-2.45c.5.05 1 .1 1.5.1 4.97 0 9-3.27 9-7.3S13.97 0 9 0z"
                          fill="#3C1E1E"
                        />
                      </svg>
                      {t("share.kakaoShare")}
                    </>
                  )}
                </Button>
              )}

              {/* 3. 카드 복사 */}
              <Button
                onClick={handleCopyCardImage}
                variant={cardCopied ? "success" : "outline"}
                size="sm"
                className="h-11 rounded-xl gap-2 font-semibold transition-all duration-300"
              >
                {cardCopied ? (
                  <>
                    <Check className="h-4 w-4" />
                    {t("share.cardCopied")}
                  </>
                ) : (
                  <>
                    <ImageIcon className="h-4 w-4" />
                    {t("share.cardCopy")}
                  </>
                )}
              </Button>

              {/* 4. 이미지 복사 (필사/사진 이미지가 있는 경우에만) */}
              {hasImage && (
                <Button
                  onClick={handleCopyPhotoOnly}
                  variant={photoCopied ? "success" : "outline"}
                  size="sm"
                  className="h-11 rounded-xl gap-2 font-semibold transition-all duration-300"
                >
                  {photoCopied ? (
                    <>
                      <Check className="h-4 w-4" />
                      {t("share.originalCopied")}
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" />
                      {t("share.imageCopy")}
                    </>
                  )}
                </Button>
              )}
            </div>

            {/* 브랜딩 포함 토글 */}
            <div className="flex items-center justify-end gap-2 mb-3">
              <Label htmlFor="branding-toggle" className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5 cursor-pointer">
                <Trees className="w-3.5 h-3.5 text-forest-500" />
                {t("share.includeBranding")}
              </Label>
              <Switch
                id="branding-toggle"
                checked={includeBranding}
                onCheckedChange={setIncludeBranding}
                className="scale-90"
              />
            </div>

            <div className="mb-6 group bg-slate-50 dark:bg-slate-900/50 p-4 sm:p-6 rounded-[2rem] border border-slate-100 dark:border-slate-800">
              {/* 프리뷰 카드 - 모바일 반응형 (캡처 이미지만 가로 고정) */}
              <div ref={cardRef} className="rounded-3xl overflow-hidden shadow-2xl ring-1 ring-slate-200 dark:ring-slate-800 bg-white">
                <ShareNoteCard note={note} hideActions={false} showTimestamp={false} user={user} relatedBooks={relatedBooks} includeBranding={includeBranding} rawTranscriptionText={note.transcription?.raw_extracted_text} />
              </div>
            </div>

            {/* [v4.1] 캡처용 Hidden Card - PC/모바일 동일 렌더링 보장 */}
            {/* 명시적 인라인 스타일로 모바일에서도 PC와 동일한 레이아웃 강제 */}
            <div
              style={{
                position: "fixed",
                left: "-9999px", // 화면 밖 배치 (200vw보다 안정적)
                top: "0",
                pointerEvents: "none",
                zIndex: -50,
              }}
              aria-hidden="true"
            >
              <div
                ref={captureRef}
                style={{
                  width: "960px",
                  minWidth: "960px",
                  maxWidth: "960px",
                  backgroundColor: "#ffffff",
                  borderRadius: "24px",
                  overflow: "hidden",
                  boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
                  transform: "translateZ(0)", // GPU 가속 강제
                  WebkitFontSmoothing: "antialiased",
                  MozOsxFontSmoothing: "grayscale",
                }}
              >
                {/* fixedHorizontal=true로 가로 강제, hideActions=true로 버튼 숨김 */}
                <ShareNoteCard note={note} hideActions={true} showTimestamp={false} user={user} fixedHorizontal={true} relatedBooks={relatedBooks} includeBranding={includeBranding} rawTranscriptionText={note.transcription?.raw_extracted_text} />
              </div>
            </div>

            {/* 비공개 상태 안내 */}
            {!note.is_public && (
              <div className="mb-8 p-5 bg-amber-50 dark:bg-amber-950/30 border border-amber-100 dark:border-amber-900 rounded-3xl">
                <p className="text-sm leading-relaxed text-amber-800 dark:text-amber-200 font-medium flex gap-3">
                  <span className="shrink-0 text-xl">⚠️</span>
                  {t("share.privateNoteWarning")}
                </p>
              </div>
            )}
          </div>

          <div className="p-6 bg-slate-50 dark:bg-slate-900/50 border-t border-slate-100 dark:border-slate-800 text-center space-y-1.5">
            <p className="text-xs text-slate-400 dark:text-slate-500">
              {t("share.referralHint")}
            </p>
            <p className="text-[11px] font-black text-slate-300 uppercase tracking-[0.3em]">
              ReadTree System v4.0
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
