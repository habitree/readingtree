import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GroupDashboard } from "@/components/groups/group-dashboard";
import { Skeleton } from "@/components/ui/skeleton";
import { getGroupDetail, getGroupShareMeta } from "@/app/actions/groups";
import { buildShareMetadata } from "@/lib/og/meta";
import { getAppUrl } from "@/lib/utils/url";
import { getCachedCurrentUser } from "@/lib/cached";
import { isValidUUID } from "@/lib/utils/validation";
import { sanitizeErrorForLogging } from "@/lib/utils/validation";

interface GroupDetailPageProps {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<{
    event?: string;
  }>;
}

const GROUP_FALLBACK_METADATA: Metadata = {
  title: "독서 모임",
  description: "함께 읽고 기록을 나누는 독서 모임",
};

/**
 * 모임 링크 미리보기. 비공개 모임과 없는 모임은 모임 이름을 내지 않는다.
 */
export async function generateMetadata({ params }: GroupDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  if (!id || !isValidUUID(id)) return GROUP_FALLBACK_METADATA;

  const meta = await getGroupShareMeta(id);
  if (!meta) return GROUP_FALLBACK_METADATA;

  return buildShareMetadata({
    kind: "group",
    id,
    path: `/groups/${id}`,
    ogTitle: meta.name,
    ogDescription: meta.description || GROUP_FALLBACK_METADATA.description || "",
    ogType: "website",
    ogImageUrl: `${getAppUrl()}/share/groups/${id}/opengraph-image`,
  });
}

/**
 * 모임 대시보드 페이지
 * US-036: 모임 대시보드
 */
export default async function GroupDetailPage({ params, searchParams }: GroupDetailPageProps) {
  // Next.js 15+ 에서 params는 Promise일 수 있음
  const resolvedParams = await params;
  
  // params.id 검증
  if (!resolvedParams?.id || typeof resolvedParams.id !== 'string') {
    notFound();
  }

  // UUID 검증
  if (!isValidUUID(resolvedParams.id)) {
    notFound();
  }

  const { event: eventParam } = await searchParams;
  const initialEventId = eventParam && isValidUUID(eventParam) ? eventParam : undefined;

  let groupData;
  let currentUser;
  try {
    [groupData, currentUser] = await Promise.all([
      getGroupDetail(resolvedParams.id),
      getCachedCurrentUser(),
    ]);
  } catch (error) {
    const safeError = sanitizeErrorForLogging(error);
    console.error("모임 상세 조회 오류:", safeError);
    notFound();
  }

  return (
    <Suspense
      fallback={
        <div className="space-y-6">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      }
    >
      <GroupDashboard
        groupData={groupData}
        currentUserId={currentUser?.id}
        initialEventId={initialEventId}
      />
    </Suspense>
  );
}

