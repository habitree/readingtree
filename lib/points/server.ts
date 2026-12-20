/**
 * 포인트 쓰기(적립·차감·환불·연속 기록·기본 행 생성).
 *
 * "use server" 파일이 아니다: 클라이언트가 부를 수 있는 서버 액션 엔드포인트가 되지 않도록
 * 서버 코드(서버 액션·라우트 핸들러)에서만 import 한다.
 * 사용자 확인과 읽기는 세션 클라이언트(RLS), DB 쓰기는 관리자 클라이언트로 한다.
 * 로그인 사용자 권한으로는 user_points·point_transactions 쓰기와 earn/spend RPC 실행이 막혀 있다.
 */
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import type { User } from "@supabase/supabase-js";
import type {
  PointActionType,
  UserPoints,
  EarnPointsResult,
  Achievement,
  PointSpendType,
  SpendPointsResult,
} from "@/types/points";
import { POINT_SPEND_COSTS } from "@/types/points";

/**
 * KST 기준 오늘 날짜 반환 (YYYY-MM-DD)
 */
export function getKSTToday(): string {
  const now = new Date();
  const kstOffset = 9 * 60 * 60 * 1000;
  const kstDate = new Date(now.getTime() + kstOffset);
  return kstDate.toISOString().split("T")[0];
}

/**
 * KST 기준 어제 날짜 반환 (YYYY-MM-DD)
 */
function getKSTYesterday(): string {
  const now = new Date();
  const kstOffset = 9 * 60 * 60 * 1000;
  const kstDate = new Date(now.getTime() + kstOffset);
  kstDate.setDate(kstDate.getDate() - 1);
  return kstDate.toISOString().split("T")[0];
}

/**
 * 사용자 포인트 정보 조회
 */
export async function getUserPointsRecord(user?: User | null): Promise<UserPoints | null> {
  const supabase = await createServerSupabaseClient();

  let currentUser = user;
  if (!currentUser) {
    const { data: { user: fetchedUser } } = await supabase.auth.getUser();
    if (!fetchedUser) return null;
    currentUser = fetchedUser;
  }

  const { data, error } = await supabase
    .from("user_points")
    .select("*")
    .eq("user_id", currentUser.id)
    .maybeSingle();

  if (error) {
    console.error("Failed to fetch points:", error);
    return null;
  }

  // 포인트 정보가 없으면 기본값 생성
  if (!data) {
    const { data: newPoints, error: createError } = await createAdminSupabaseClient()
      .from("user_points")
      .insert({
        user_id: currentUser.id,
        total_points: 0,
        lifetime_points: 0,
        current_level: 1,
        current_streak: 0,
        longest_streak: 0,
      })
      .select()
      .single();

    if (createError) {
      console.error("Failed to create points:", createError);
      return null;
    }

    return newPoints;
  }

  return data;
}

/**
 * 포인트 적립 (배율 없이 순수 포인트)
 */
export async function earnPoints(
  actionType: PointActionType,
  options?: {
    referenceId?: string;
    referenceType?: string;
    description?: string;
    metadata?: Record<string, unknown>;
    user?: User | null;
  }
): Promise<EarnPointsResult> {
  const supabase = await createServerSupabaseClient();

  let currentUser = options?.user;
  if (!currentUser) {
    const { data: { user: fetchedUser } } = await supabase.auth.getUser();
    if (!fetchedUser) {
      return { success: false, points_earned: 0, new_total: 0, error: "Login required." };
    }
    currentUser = fetchedUser;
  }

  try {
    // 원자적 RPC로 포인트 적립 (일일 한도, 중복 방지, 잔액 업데이트를 단일 트랜잭션에서 처리)
    const { data: rpcResult, error: rpcError } = await createAdminSupabaseClient().rpc(
      "earn_points_atomic",
      {
        p_user_id: currentUser.id,
        p_action_type: actionType,
        p_description: options?.description || null,
        p_reference_id: options?.referenceId || null,
        p_reference_type: options?.referenceType || null,
        p_metadata: options?.metadata || null,
      }
    );

    if (rpcError) {
      console.error("Failed to earn points (RPC):", rpcError);
      return { success: false, points_earned: 0, new_total: 0, error: "Failed to earn points." };
    }

    if (!rpcResult?.success) {
      return {
        success: false,
        points_earned: 0,
        new_total: rpcResult?.new_total ?? 0,
        error: rpcResult?.error || "Failed to earn points.",
      };
    }

    const finalPoints = rpcResult.points_earned as number;
    const newTotal = rpcResult.new_total as number;
    const oldLevel = rpcResult.old_level as number;

    // 레벨업 확인 (RPC 실행 후 트리거가 레벨을 업데이트했을 수 있음)
    const { data: updatedUserPoints } = await supabase
      .from("user_points")
      .select("current_level")
      .eq("user_id", currentUser.id)
      .single();

    const newLevel = updatedUserPoints?.current_level ?? oldLevel;
    const levelUp = newLevel > oldLevel;

    // 업적 확인 (후처리)
    const achievements: Achievement[] = [];

    if (actionType === "note_create") {
      const { count: noteCount } = await supabase
        .from("point_transactions")
        .select("id", { count: "exact", head: true })
        .eq("user_id", currentUser.id)
        .eq("action_type", "note_create");

      if (noteCount === 1) {
        await earnPoints("first_note", { user: currentUser, description: "First note bonus" });
        achievements.push({
          type: "first_time",
          title: "First Note!",
          description: "You wrote your first note",
          points_bonus: 50,
          icon: "Pencil",
        });

        // 레퍼럴 보상 트리거 (첫 노트 작성 시 추천인에게 포인트 지급)
        try {
          const { grantReferralRewardOnFirstNote } = await import("@/app/actions/referral");
          await grantReferralRewardOnFirstNote(currentUser.id);
        } catch {
          // 레퍼럴 보상 실패해도 노트 작성에는 영향 없음
        }
      }
    }

    if (actionType === "book_add") {
      const { count: bookCount } = await supabase
        .from("point_transactions")
        .select("id", { count: "exact", head: true })
        .eq("user_id", currentUser.id)
        .eq("action_type", "book_add");

      if (bookCount === 1) {
        await earnPoints("first_book", { user: currentUser, description: "First book bonus" });
        achievements.push({
          type: "first_time",
          title: "Reading Begins!",
          description: "You registered your first book",
          points_bonus: 35,
          icon: "BookOpen",
        });

        // 레퍼럴 2단계 보상 트리거 (첫 책 등록 시 양쪽 100P)
        try {
          const { grantReferralRewardOnFirstBook } = await import("@/app/actions/referral");
          await grantReferralRewardOnFirstBook(currentUser.id);
        } catch {
          // 레퍼럴 보상 실패해도 책 등록에는 영향 없음
        }
      }
    }

    if (levelUp) {
      const { data: levels } = await supabase
        .from("point_levels")
        .select("level, title, badge_icon")
        .eq("level", newLevel)
        .single();

      achievements.push({
        type: "level_up",
        title: `Level ${newLevel} reached!`,
        description: levels?.title || "You reached a new level",
        points_bonus: 0,
        icon: levels?.badge_icon || "Star",
      });
    }

    revalidatePath("/");
    revalidatePath("/profile");

    return {
      success: true,
      points_earned: finalPoints,
      new_total: newTotal,
      new_level: levelUp ? newLevel : undefined,
      level_up: levelUp,
      achievements: achievements.length > 0 ? achievements : undefined,
    };
  } catch (error) {
    console.error("Failed to earn points:", error);
    return { success: false, points_earned: 0, new_total: 0, error: "An unknown error occurred." };
  }
}

/**
 * 스트릭 업데이트 및 보너스 적립 (3개 마일스톤만 유지)
 */
export async function updateStreak(user?: User | null): Promise<{
  streak: number;
  isNewDay: boolean;
  streakBonus?: EarnPointsResult;
}> {
  const supabase = await createServerSupabaseClient();

  let currentUser = user;
  if (!currentUser) {
    const { data: { user: fetchedUser } } = await supabase.auth.getUser();
    if (!fetchedUser) {
      return { streak: 0, isNewDay: false };
    }
    currentUser = fetchedUser;
  }

  const userPoints = await getUserPointsRecord(currentUser);
  if (!userPoints) {
    return { streak: 0, isNewDay: false };
  }

  const today = getKSTToday();
  const lastActivity = userPoints.last_activity_date;

  // 이미 오늘 활동한 경우
  if (lastActivity === today) {
    return { streak: userPoints.current_streak, isNewDay: false };
  }

  // 어제 활동했는지 확인 (KST 기준)
  const yesterdayStr = getKSTYesterday();

  let newStreak: number;
  let streakBonus: EarnPointsResult | undefined;

  if (lastActivity === yesterdayStr) {
    // 연속 기록 유지
    newStreak = userPoints.current_streak + 1;
  } else if (!lastActivity) {
    // 첫 활동
    newStreak = 1;
  } else {
    // 연속 기록 끊김
    newStreak = 1;
  }

  // 스트릭 업데이트
  const longestStreak = Math.max(userPoints.longest_streak, newStreak);

  await createAdminSupabaseClient()
    .from("user_points")
    .update({
      last_activity_date: today,
      current_streak: newStreak,
      longest_streak: longestStreak,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", currentUser.id);

  // 스트릭 마일스톤 보너스 확인 (3개만 유지: 7일, 30일, 100일)
  const STREAK_MILESTONES: { days: number; action: PointActionType }[] = [
    { days: 7, action: "streak_7_days" },
    { days: 30, action: "streak_30_days" },
    { days: 100, action: "streak_100_days" },
  ];

  for (const milestone of STREAK_MILESTONES) {
    if (newStreak === milestone.days) {
      streakBonus = await earnPoints(milestone.action, {
        user: currentUser,
        description: `${milestone.days}-day streak bonus`,
      });
      break;
    }
  }

  // 오늘 첫 활동 보너스
  const dailyBonus = await earnPoints("daily_first_activity", {
    user: currentUser,
    description: "First activity of the day bonus",
  });

  return {
    streak: newStreak,
    isNewDay: true,
    streakBonus: streakBonus || dailyBonus,
  };
}

/**
 * 포인트 차감 (AI 채팅, OCR 등 유료 기능 사용 시)
 * 원자적 RPC를 사용하여 Race Condition 방지
 */
export async function spendPoints(
  spendType: PointSpendType,
  options?: {
    user?: User | null;
    description?: string;
    metadata?: Record<string, unknown>;
  }
): Promise<SpendPointsResult> {
  const supabase = await createServerSupabaseClient();
  const cost = POINT_SPEND_COSTS[spendType];

  let currentUser = options?.user;
  if (!currentUser) {
    const { data: { user: fetchedUser } } = await supabase.auth.getUser();
    if (!fetchedUser) {
      return { success: false, points_spent: 0, new_total: 0, error: "로그인이 필요합니다." };
    }
    currentUser = fetchedUser;
  }

  const actionTypeMap: Record<PointSpendType, PointActionType> = {
    ai_chat: "ai_chat_spend",
    ocr_process: "ocr_spend",
    ai_report: "ai_report_spend",
    group_create: "group_create_spend",
    group_join: "group_join_spend",
    bookshelf_create: "bookshelf_create_spend",
    note_create: "note_create_spend",
  };
  const actionType = actionTypeMap[spendType];

  // 원자적 RPC로 잔액 확인 + 차감 + 트랜잭션 기록을 단일 트랜잭션에서 처리
  const { data: rpcResult, error: rpcError } = await createAdminSupabaseClient().rpc(
    "spend_points_atomic",
    {
      p_user_id: currentUser.id,
      p_action_type: actionType,
      p_cost: cost,
      p_description: options?.description || `${spendType} 포인트 차감`,
      p_metadata: options?.metadata || null,
    }
  );

  if (rpcError) {
    console.error("포인트 차감 실패 (RPC):", rpcError);
    return { success: false, points_spent: 0, new_total: 0, error: "포인트 차감에 실패했습니다." };
  }

  if (!rpcResult?.success) {
    return {
      success: false,
      points_spent: 0,
      new_total: rpcResult?.new_total ?? 0,
      error: rpcResult?.error || "포인트 차감에 실패했습니다.",
    };
  }

  revalidatePath("/");

  return {
    success: true,
    points_spent: cost,
    new_total: rpcResult.new_total,
  };
}

/**
 * 포인트 환불 (AI 호출 실패 등 오류 시)
 */
export async function refundPoints(
  transactionId: string,
  reason: string,
  user?: User | null
): Promise<SpendPointsResult> {
  const supabase = await createServerSupabaseClient();

  let currentUser = user;
  if (!currentUser) {
    const { data: { user: fetchedUser } } = await supabase.auth.getUser();
    if (!fetchedUser) {
      return { success: false, points_spent: 0, new_total: 0, error: "로그인이 필요합니다." };
    }
    currentUser = fetchedUser;
  }

  // 원본 트랜잭션 조회
  const { data: originalTx, error: txError } = await supabase
    .from("point_transactions")
    .select("*")
    .eq("id", transactionId)
    .eq("user_id", currentUser.id)
    .single();

  if (txError || !originalTx) {
    return { success: false, points_spent: 0, new_total: 0, error: "원본 트랜잭션을 찾을 수 없습니다." };
  }

  const refundAmount = Math.abs(originalTx.final_points);

  // spend_points_atomic RPC를 음수 비용으로 호출하여 원자적 환불 처리
  // (환불은 드문 관리자 작업이므로 RPC 재사용)
  const admin = createAdminSupabaseClient();
  const { data: rpcResult, error: rpcError } = await admin.rpc(
    "spend_points_atomic",
    {
      p_user_id: currentUser.id,
      p_action_type: "point_refund",
      p_cost: -refundAmount, // 음수 = 포인트 추가
      p_description: `환불: ${reason}`,
      p_metadata: { original_transaction_id: transactionId },
    }
  );

  if (rpcError || !rpcResult?.success) {
    // Fallback: RPC 실패 시 기존 방식으로 처리
    const userPoints = await getUserPointsRecord(currentUser);
    if (!userPoints) {
      return { success: false, points_spent: 0, new_total: 0, error: "포인트 정보를 찾을 수 없습니다." };
    }

    const newTotal = userPoints.total_points + refundAmount;

    await admin.from("point_transactions").insert({
      user_id: currentUser.id,
      action_type: "point_refund" as PointActionType,
      points: refundAmount,
      final_points: refundAmount,
      description: `환불: ${reason}`,
      reference_id: transactionId,
      reference_type: "refund",
      balance_after: newTotal,
    });

    await admin
      .from("user_points")
      .update({ total_points: newTotal, updated_at: new Date().toISOString() })
      .eq("user_id", currentUser.id);

    revalidatePath("/");
    return { success: true, points_spent: -refundAmount, new_total: newTotal };
  }

  revalidatePath("/");

  return {
    success: true,
    points_spent: -refundAmount,
    new_total: rpcResult.new_total,
  };
}

/**
 * 웰컴 보너스 지급 (신규 가입 시 200P)
 *
 * 가입 직후 1회만 지급. 이미 지급된 경우 무시.
 * 나머지 100P는 온보딩 미션(프로필 완성 50P + 첫 노트 50P)으로 분할 지급.
 */
export async function grantWelcomeBonus(
  user?: User | null
): Promise<EarnPointsResult> {
  const supabase = await createServerSupabaseClient();

  let currentUser = user;
  if (!currentUser) {
    const { data: { user: fetchedUser } } = await supabase.auth.getUser();
    if (!fetchedUser) {
      return { success: false, points_earned: 0, new_total: 0, error: "로그인이 필요합니다." };
    }
    currentUser = fetchedUser;
  }

  // 이미 웰컴 보너스를 받았는지 확인
  const { data: existing } = await supabase
    .from("point_transactions")
    .select("id")
    .eq("user_id", currentUser.id)
    .eq("action_type", "welcome_bonus")
    .maybeSingle();

  if (existing) {
    return { success: false, points_earned: 0, new_total: 0, error: "이미 웰컴 보너스를 받았습니다." };
  }

  return earnPoints("welcome_bonus", {
    user: currentUser,
    description: "가입 축하 보너스 200P",
  });
}
