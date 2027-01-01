import { ImageResponse } from "next/og";
import { isValidUUID } from "@/lib/utils/validation";
import { OG_SIZE, OG_TEXT_LIMITS, FONT_FAMILY } from "@/lib/og/constants";
import {
  loadKoreanFont,
  loadBrandIcon,
  loadBrandIconFromUrl,
  truncateText,
  buildFontOptions,
  createOgAdminSupabaseClient,
} from "@/lib/og/utils";
import {
  OgBrandMark,
  OgFallbackContent,
  OgAccentBar,
  OgAuroraBackground,
  OgGrainTexture,
  OgLeafDecoration,
} from "@/lib/og/components";
import { getOgConfig } from "@/lib/og/settings";

export const alt = "ReadTree 독서모임";
export const size = OG_SIZE;
export const contentType = "image/png";
export const runtime = "nodejs";
export const revalidate = 3600;

/** OG 카드 렌더용 뷰모델 — 비공개 모임과 없는 모임은 null(→ 폴백 렌더) */
interface GroupCardVM {
  name: string;
  description: string;
  memberCount: number;
}

async function buildCardVM(paramsPromise: Promise<{ id: string }>): Promise<GroupCardVM | null> {
  try {
    const { id } = await paramsPromise;
    if (!id || !isValidUUID(id)) return null;

    const supabase = createOgAdminSupabaseClient();
    const { data: group, error } = await supabase
      .from("groups")
      .select("name, description, join_type")
      .eq("id", id)
      .maybeSingle();

    if (error || !group || group.join_type === "private") return null;

    const { count } = await supabase
      .from("group_members")
      .select("id", { count: "exact", head: true })
      .eq("group_id", id)
      .eq("status", "approved");

    return {
      name: truncateText(group.name, OG_TEXT_LIMITS.bookTitle),
      description: truncateText(
        group.description || "함께 읽고 기록을 나누는 독서모임",
        OG_TEXT_LIMITS.metaDescription,
      ),
      memberCount: count ?? 0,
    };
  } catch (e) {
    console.error("[OG Image · Group] Unexpected error:", e);
    return null;
  }
}

export default async function OgImage({ params }: { params: Promise<{ id: string }> }) {
  const [fontData, config] = await Promise.all([
    loadKoreanFont(
      new URL("../../../../public/fonts/NotoSansKR-SemiBold.otf", import.meta.url),
    ),
    getOgConfig(),
  ]);
  const fontOptions = buildFontOptions(fontData);
  const { brand, colors } = config;

  const brandIconSrc = config.brandIconUrl
    ? await loadBrandIconFromUrl(config.brandIconUrl)
    : await loadBrandIcon(new URL("../../../icon.png", import.meta.url));

  // 데이터 조회(가변)는 try/catch 안, JSX 구성은 밖 — error-boundary 규칙 준수
  const vm = await buildCardVM(params);

  if (!vm) {
    return new ImageResponse(
      (
        <OgFallbackContent
          message="함께 읽고 기록을 나누는 독서모임"
          iconSrc={brandIconSrc}
          brand={brand}
          colors={colors}
        />
      ),
      { ...size, ...fontOptions },
    );
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          fontFamily: FONT_FAMILY,
          backgroundColor: colors.background,
        }}
      >
        <OgAccentBar colors={colors} />
        <OgAuroraBackground colors={colors} variant="home" />
        <OgGrainTexture />
        <OgLeafDecoration
          color={colors.forestLight}
          position="bottom-right"
          opacity={0.07}
          leafSize="md"
        />

        <div
          style={{
            display: "flex",
            flex: 1,
            flexDirection: "column",
            justifyContent: "center",
            padding: "60px 90px",
            gap: 24,
          }}
        >
          <div
            style={{
              display: "flex",
              fontSize: 22,
              fontWeight: 700,
              color: "#059669",
              fontFamily: FONT_FAMILY,
              letterSpacing: "0.12em",
            }}
          >
            독서모임
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 72,
              fontWeight: 800,
              color: "#0f172a",
              lineHeight: 1.15,
              fontFamily: FONT_FAMILY,
            }}
          >
            {vm.name}
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 28,
              fontWeight: 600,
              color: "#475569",
              lineHeight: 1.4,
              fontFamily: FONT_FAMILY,
            }}
          >
            {vm.description}
          </div>
          <div style={{ display: "flex" }}>
            <div
              style={{
                display: "flex",
                padding: "8px 18px",
                borderRadius: 999,
                backgroundColor: "rgba(16,185,129,0.10)",
                color: "#047857",
                fontSize: 22,
                fontWeight: 700,
                fontFamily: FONT_FAMILY,
              }}
            >
              멤버 {vm.memberCount}명
            </div>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 90px 32px",
          }}
        >
          <OgBrandMark iconSrc={brandIconSrc} size="md" brand={brand} colors={colors} />
          <span
            style={{
              fontSize: 16,
              color: colors.textMuted,
              fontWeight: 500,
              fontFamily: FONT_FAMILY,
              letterSpacing: "0.08em",
            }}
          >
            {brand.domain}
          </span>
        </div>
      </div>
    ),
    { ...size, ...fontOptions },
  );
}
