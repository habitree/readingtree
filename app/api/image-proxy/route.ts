import { NextRequest, NextResponse } from "next/server";

const ALLOWED_DOMAINS = [
  "bookthumb-phinf.pstatic.net",
  "shopping-phinf.pstatic.net",
  "image.aladin.co.kr",
  "kakaocdn.net",
  "lh3.googleusercontent.com",
  "books.google.com",
  "covers.openlibrary.org",
  "cover.nl.go.kr",
  "phinf.pstatic.net",
  "contents.kyobobook.co.kr",
];

// Open Library 표지는 archive.org 로 리다이렉트된다
const ALLOWED_REDIRECT_DOMAINS = [...ALLOWED_DOMAINS, "archive.org"];

// SVG 는 스크립트를 담을 수 있어 제외
const ALLOWED_CONTENT_TYPE = /^image\/(jpe?g|png|webp|gif|avif)\b/i;

function isDomainAllowed(url: string, domains = ALLOWED_DOMAINS): boolean {
  try {
    const { hostname, protocol } = new URL(url);
    if (protocol !== "https:") return false;
    // 다른 Supabase 프로젝트의 파일은 받지 않는다 (운영 도메인으로 임의 콘텐츠가 노출되는 것 방지)
    if (hostname.endsWith(".supabase.co")) {
      return hostname === new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname;
    }
    return domains.some(
      (d) => hostname === d || hostname.endsWith(`.${d}`)
    );
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  const url = request.nextUrl.searchParams.get("url");

  if (!url) {
    return new NextResponse("Missing url parameter", { status: 400 });
  }

  if (!isDomainAllowed(url)) {
    return new NextResponse("Domain not allowed", { status: 403 });
  }

  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "ReadingTree/1.0" },
      signal: AbortSignal.timeout(10_000),
    });

    // 허용 도메인이 다른 곳으로 리다이렉트한 경우 차단
    if (!isDomainAllowed(response.url, ALLOWED_REDIRECT_DOMAINS)) {
      return new NextResponse("Domain not allowed", { status: 403 });
    }

    if (!response.ok) {
      return new NextResponse("Failed to fetch image", {
        status: response.status,
      });
    }

    const contentType =
      response.headers.get("content-type") || "image/jpeg";
    if (!ALLOWED_CONTENT_TYPE.test(contentType)) {
      return new NextResponse("Unsupported content type", { status: 415 });
    }
    const buffer = await response.arrayBuffer();

    return new NextResponse(buffer, {
      headers: {
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=2678400, immutable",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch {
    return new NextResponse("Image proxy error", { status: 502 });
  }
}
