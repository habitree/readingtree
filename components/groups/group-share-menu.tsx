"use client";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Share2, Link2, MessageCircle, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/lib/i18n";
import { getAppUrl } from "@/lib/utils/url";
import { isMobile } from "@/lib/utils/device";
import {
  buildShareUrl,
  copyShareLink,
  shareViaKakao,
  shareViaNative,
  isKakaoShareAvailable,
  isNativeShareAvailable,
  type ShareContext,
} from "@/lib/share/share-channels";

interface GroupShareMenuProps {
  context: ShareContext;
  referrerUserId?: string;
  /** 버튼에 글자를 함께 보일지 (기본: 아이콘만) */
  showLabel?: boolean;
}

/**
 * 모임·모임 일정 공유 메뉴 (카카오톡 / 링크 복사 / 기기 공유).
 * 기기 공유는 모바일에서만 보인다 — Windows의 navigator.share는 실패하는 경우가 있다.
 */
export function GroupShareMenu({ context, referrerUserId, showLabel }: GroupShareMenuProps) {
  const { t } = useTranslation();
  const baseUrl = getAppUrl();

  const handleCopy = async () => {
    const ok = await copyShareLink(buildShareUrl(baseUrl, context, referrerUserId));
    if (ok) toast.success(t("groups.shareLinkCopied"));
    else toast.error(t("groups.shareFailed"));
  };

  const handleKakao = async () => {
    const ok = await shareViaKakao({ baseUrl, context, referrerUserId });
    if (!ok) toast.error(t("groups.shareFailed"));
  };

  const handleNative = async () => {
    await shareViaNative({ baseUrl, context, referrerUserId });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {showLabel ? (
          <Button variant="outline" size="sm">
            <Share2 className="mr-2 h-4 w-4" />
            {t("groups.share")}
          </Button>
        ) : (
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t("groups.share")}>
            <Share2 className="h-4 w-4" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {isKakaoShareAvailable() && (
          <DropdownMenuItem onClick={handleKakao}>
            <MessageCircle className="mr-2 h-4 w-4" />
            {t("groups.shareKakao")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={handleCopy}>
          <Link2 className="mr-2 h-4 w-4" />
          {t("groups.shareCopyLink")}
        </DropdownMenuItem>
        {isNativeShareAvailable() && isMobile() && (
          <DropdownMenuItem onClick={handleNative}>
            <Smartphone className="mr-2 h-4 w-4" />
            {t("groups.shareNative")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
