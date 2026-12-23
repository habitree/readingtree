"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { User } from "@supabase/supabase-js";
import type {
  PointActionType,
  UserPoints,
  PointTransaction,
  PointsDashboardData,
  MissionWithDetails,
  DailyMissionType,
  PointSpendType,
  CheckPointBalanceResult,
} from "@/types/points";
import { POINT_SPEND_COSTS } from "@/types/points";
import { earnPoints, getKSTToday, getUserPointsRecord } from "@/lib/points/server";
import { getKSTComponents, toKSTMidnight, getKSTYearMonth, kstMonthStart } from "@/lib/utils/timezone";

/**
 * 사용자 포인트 정보 조회
 * 포인트 쓰기 함수는 lib/points/server.ts 에 있다 (서버 액션으로 노출하지 않음).
 */
export async function getUserPoints(user?: User | null): Promise<UserPoints | null> {
  return getUserPointsRecord(user);
}

/**
 * 포인트 대시보드 데이터 조회
 */
export async function getPointsDashboardData(user?: User | null): Promise<PointsDashboardData> {
  const supabase = await createServerSupabaseClient();

  let currentUser = user;
  if (!currentUser) {
    const { data: { user: fetchedUser } } = await supabase.auth.getUser();
    currentUser = fetchedUser;
  }

  if (!currentUser) {
    return {
      userPoints: null,
      currentLevel: null,
      nextLevel: null,
      progressToNextLevel: 0,
      recentTransactions: [],
      todayEarned: 0,
      weeklyEarned: 0,
      monthlyEarned: 0,
    };
  }

  // 병렬로 데이터 조회
  const [userPoints, levels, recentTransactions, todayStats, weeklyStats, monthlyStats] = await Promise.all([
    getUserPoints(currentUser),

    supabase
      .from("point_levels")
      .select("*")
      .order("required_points", { ascending: true }),

    supabase
      .from("point_transactions")
      .select("*")
      .eq("user_id", currentUser.id)
      .order("created_at", { ascending: false })
      .limit(10),

    // 오늘 획득 포인트
    supabase
      .from("point_transactions")
      .select("final_points")
      .eq("user_id", currentUser.id)
      .gte("created_at", `${getKSTToday()}T00:00:00+09:00`)
      .gt("final_points", 0),

    // 이번 주 획득 포인트
    (() => {
      const { year, month, day, dayOfWeek } = getKSTComponents(new Date());
      const weekStart = toKSTMidnight(year, month, day - dayOfWeek);
      return supabase
        .from("point_transactions")
        .select("final_points")
        .eq("user_id", currentUser.id)
        .gte("created_at", weekStart.toISOString())
        .gt("final_points", 0);
    })(),

    // 이번 달 획득 포인트
    (() => {
      const { year, month } = getKSTYearMonth();
      const monthStart = kstMonthStart(year, month);
      return supabase
        .from("point_transactions")
        .select("final_points")
        .eq("user_id", currentUser.id)
        .gte("created_at", monthStart.toISOString())
        .gt("final_points", 0);
    })(),
  ]);

  // 레벨 계산
  const sortedLevels = levels.data?.sort((a, b) => a.required_points - b.required_points) || [];
  const currentLevel = sortedLevels.find((l) => l.level === (userPoints?.current_level || 1)) || null;
  const nextLevel = sortedLevels.find((l) => l.level === (userPoints?.current_level || 1) + 1) || null;

  // 다음 레벨까지 진행률 계산
  let progressToNextLevel = 0;
  if (currentLevel && nextLevel && userPoints) {
    const currentRequired = currentLevel.required_points;
    const nextRequired = nextLevel.required_points;
    const pointsInLevel = userPoints.lifetime_points - currentRequired;
    const pointsNeeded = nextRequired - currentRequired;
    progressToNextLevel = Math.min(Math.round((pointsInLevel / pointsNeeded) * 100), 100);
  } else if (!nextLevel) {
    progressToNextLevel = 100; // 최고 레벨
  }

  // 포인트 합계 계산
  const todayEarned = todayStats.data?.reduce((sum, t) => sum + t.final_points, 0) || 0;
  const weeklyEarned = weeklyStats.data?.reduce((sum, t) => sum + t.final_points, 0) || 0;
  const monthlyEarned = monthlyStats.data?.reduce((sum, t) => sum + t.final_points, 0) || 0;

  return {
    userPoints,
    currentLevel,
    nextLevel,
    progressToNextLevel,
    recentTransactions: recentTransactions.data || [],
    todayEarned,
    weeklyEarned,
    monthlyEarned,
  };
}

/**
 * 오늘의 미션 조회
 */
export async function getDailyMissions(user?: User | null): Promise<MissionWithDetails[]> {
  const supabase = await createServerSupabaseClient();

  let currentUser = user;
  if (!currentUser) {
    const { data: { user: fetchedUser } } = await supabase.auth.getUser();
    if (!fetchedUser) return [];
    currentUser = fetchedUser;
  }

  const today = getKSTToday();

  // 오늘의 미션 상태 조회
  const { data: existingMissions } = await supabase
    .from("daily_missions")
    .select("*")
    .eq("user_id", currentUser.id)
    .eq("date", today);

  // 오늘 활동 데이터 조회 (KST 기준)
  const [todayNotes, userPoints] = await Promise.all([
    supabase
      .from("notes")
      .select("id")
      .eq("user_id", currentUser.id)
      .gte("created_at", `${today}T00:00:00+09:00`)
      .lte("created_at", `${today}T23:59:59+09:00`),

    getUserPoints(currentUser),
  ]);

  const todayNotesCount = todayNotes.data?.length || 0;
  const currentStreak = userPoints?.current_streak || 0;

  // 미션 정의
  const missionDefinitions: {
    type: DailyMissionType;
    title: string;
    description: string;
    reward: number;
    icon: string;
    action_url: string;
    checkComplete: () => boolean;
    getProgress?: () => { current: number; target: number };
  }[] = [
    {
      type: "first_read",
      title: "mission.firstRead.title",
      description: "mission.firstRead.description",
      reward: 10,
      icon: "BookOpen",
      action_url: "/books",
      checkComplete: () => todayNotesCount > 0,
    },
    {
      type: "note",
      title: "mission.note.title",
      description: "mission.note.description",
      reward: 15,
      icon: "PenLine",
      action_url: "/notes/new",
      checkComplete: () => todayNotesCount >= 1,
      getProgress: () => ({ current: Math.min(todayNotesCount, 1), target: 1 }),
    },
  ];

  // 연속 기록 미션 (3일 이상일 때만 표시)
  if (currentStreak >= 3) {
    missionDefinitions.push({
      type: "streak",
      title: "mission.streak.title",
      description: "mission.streak.description",
      reward: 20,
      icon: "Flame",
      action_url: "/notes/new",
      checkComplete: () => todayNotesCount > 0,
    });
  }

  // 미션 상태 매핑
  const missions: MissionWithDetails[] = missionDefinitions.map((def) => {
    const existingMission = existingMissions?.find((m) => m.mission_type === def.type);
    const isComplete = existingMission?.status === "completed" || def.checkComplete();

    return {
      id: existingMission?.id || `${def.type}_${today}`,
      type: def.type,
      title: def.title,
      description: def.description,
      status: isComplete ? "completed" : "pending",
      reward: def.reward,
      icon: def.icon,
      progress: def.getProgress?.(),
      params: def.type === "streak" ? { count: currentStreak } : undefined,
      action_url: def.action_url,
      completed_at: existingMission?.completed_at,
    };
  });

  // 미션 상태 DB 동기화
  for (const mission of missions) {
    const existingMission = existingMissions?.find((m) => m.mission_type === mission.type);

    if (!existingMission) {
      // 미션 레코드 생성 (UPSERT로 Race Condition 방지)
      const { data: inserted, error: insertError } = await supabase
        .from("daily_missions")
        .upsert(
          {
            user_id: currentUser.id,
            date: today,
            mission_type: mission.type,
            status: mission.status,
            points_earned: mission.status === "completed" ? mission.reward : 0,
            completed_at: mission.status === "completed" ? new Date().toISOString() : null,
          },
          { onConflict: "user_id,date,mission_type", ignoreDuplicates: true }
        )
        .select("id")
        .maybeSingle();

      // 완료된 경우 포인트 적립 (insert 성공 시에만 — 중복 방지)
      if (!insertError && inserted && mission.status === "completed") {
        await earnPoints("mission_complete", {
          user: currentUser,
          description: `Daily mission complete: ${mission.title}`,
          referenceId: inserted.id,
          referenceType: "mission",
        });
      }
    } else if (existingMission.status === "pending" && mission.status === "completed") {
      // 미션 완료 처리 (상태 조건부 업데이트로 Race Condition 방지)
      const { data: updated, error: updateError } = await supabase
        .from("daily_missions")
        .update({
          status: "completed",
          points_earned: mission.reward,
          completed_at: new Date().toISOString(),
        })
        .eq("id", existingMission.id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();

      // 업데이트 성공 시에만 포인트 적립 (이미 completed면 updated는 null)
      if (!updateError && updated) {
        await earnPoints("mission_complete", {
          user: currentUser,
          description: `Daily mission complete: ${mission.title}`,
          referenceId: existingMission.id,
          referenceType: "mission",
        });
      }
    }
  }

  // 모든 미션 완료 보너스 확인
  const allComplete = missions.every((m) => m.status === "completed");
  if (allComplete && missions.length > 0) {
    const { data: allMissionBonus } = await supabase
      .from("point_transactions")
      .select("id")
      .eq("user_id", currentUser.id)
      .eq("action_type", "all_missions_complete")
      .gte("created_at", `${today}T00:00:00`)
      .maybeSingle();

    if (!allMissionBonus) {
      await earnPoints("all_missions_complete", {
        user: currentUser,
        description: "All daily missions complete bonus",
      });
    }
  }

  return missions;
}

/**
 * 레벨별 사용자 수 분포 조회
 */
export async function getLevelDistribution(): Promise<{
  level: number;
  count: number;
  title: string;
  badge_icon: string;
}[]> {
  const supabase = await createServerSupabaseClient();

  // 레벨 정보 조회
  const { data: levels } = await supabase
    .from("point_levels")
    .select("level, title, badge_icon")
    .order("level", { ascending: false });

  if (!levels) return [];

  // 각 레벨별 사용자 수 조회
  const distribution = await Promise.all(
    levels.map(async (level) => {
      const { count } = await supabase
        .from("user_points")
        .select("id", { count: "exact", head: true })
        .eq("current_level", level.level);

      return {
        level: level.level,
        count: count || 0,
        title: level.title,
        badge_icon: level.badge_icon || "Star",
      };
    })
  );

  return distribution;
}

/**
 * 사용자 순위 조회
 */
export async function getUserRank(user?: User | null): Promise<{
  rank: number;
  totalUsers: number;
  percentile: number;
} | null> {
  const supabase = await createServerSupabaseClient();

  let currentUser = user;
  if (!currentUser) {
    const { data: { user: fetchedUser } } = await supabase.auth.getUser();
    if (!fetchedUser) return null;
    currentUser = fetchedUser;
  }

  // 사용자 포인트 조회
  const userPoints = await getUserPoints(currentUser);
  if (!userPoints) return null;

  // 자신보다 높은 포인트를 가진 사용자 수
  const { count: higherCount } = await supabase
    .from("user_points")
    .select("id", { count: "exact", head: true })
    .gt("lifetime_points", userPoints.lifetime_points);

  // 전체 사용자 수
  const { count: totalCount } = await supabase
    .from("user_points")
    .select("id", { count: "exact", head: true });

  const rank = (higherCount || 0) + 1;
  const totalUsers = totalCount || 1;
  const percentile = Math.round((1 - (rank - 1) / totalUsers) * 100);

  return {
    rank,
    totalUsers,
    percentile,
  };
}

/**
 * 포인트 거래 내역 조회
 */
export async function getPointTransactions(
  options?: {
    limit?: number;
    offset?: number;
    actionType?: PointActionType;
  },
  user?: User | null
): Promise<PointTransaction[]> {
  const supabase = await createServerSupabaseClient();

  let currentUser = user;
  if (!currentUser) {
    const { data: { user: fetchedUser } } = await supabase.auth.getUser();
    if (!fetchedUser) return [];
    currentUser = fetchedUser;
  }

  let query = supabase
    .from("point_transactions")
    .select("*")
    .eq("user_id", currentUser.id)
    .order("created_at", { ascending: false });

  if (options?.actionType) {
    query = query.eq("action_type", options.actionType);
  }

  if (options?.limit) {
    query = query.limit(options.limit);
  }

  if (options?.offset) {
    query = query.range(options.offset, options.offset + (options.limit || 10) - 1);
  }

  const { data, error } = await query;

  if (error) {
    console.error("Failed to fetch transactions:", error);
    return [];
  }

  return data || [];
}

/**
 * 포인트 잔액 확인
 */
export async function checkPointBalance(
  spendType: PointSpendType,
  user?: User | null
): Promise<CheckPointBalanceResult> {
  const cost = POINT_SPEND_COSTS[spendType];
  const userPoints = await getUserPoints(user);
  const balance = userPoints?.total_points ?? 0;

  return {
    canAfford: balance >= cost,
    balance,
    cost,
  };
}
