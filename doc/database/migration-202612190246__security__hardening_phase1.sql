-- 보안 1차: 함수 실행 권한 회수, 남의 사용자 ID 호출 차단, 권한 컬럼·구독 쓰기 차단
-- 2026-12-19 운영 DB 적용 완료 (이력 이름: security_hardening_phase1)
--
-- 이 파일은 기록이다. 적용 당시 SQL이 저장소에 없어 뒤늦게 편입했다. 다시 실행하지 않는다.
-- (되풀이 실행해도 결과는 같다: CREATE OR REPLACE, DROP ... IF EXISTS, REVOKE, SET DEFAULT)
--
-- 범위: 웹 코드를 고치지 않고 적용할 수 있는 것만 담았다.
--   A1. 비로그인·로그인 사용자의 함수 실행 권한 회수
--   A2. 남의 사용자 ID로 호출하는 것을 함수 안에서 차단
--   A3. users.is_admin / ai_enabled 를 본인이 바꾸지 못하게 차단
--   A4. user_subscriptions 본인 쓰기 정책 제거
--   A5. reading_logs.is_public 기본값을 비공개로
--
-- 이 파일이 막지 못한 것은 2차에서 이어진다:
--   migration-202612191300__security__hardening_phase2.sql
--
-- 적용 전제: 웹 호출 경로 대조 결과(2026-12-19)
--   - earn/spend_points_atomic, delete_group_atomic, delete_tag_from_notes,
--     get_user_tags(_with_count): 로그인 사용자의 세션으로, 본인 ID로만 호출
--   - charge/refund_payment_points: 웹훅(관리자 키)에서 호출.
--     예외로 토스 confirm 라우트가 세션으로 charge 를 호출하나
--     IS_TOSS_ENABLED=false 라 503 을 반환한다. 토스를 다시 켜려면
--     그 라우트를 관리자 키로 바꿔야 한다.
--   - get_bookshelves_with_stats, increment_ocr_cache_hit: 관리자 키로만 호출
--   - cleanup_*, get_daily_point_count, is_first_purchase: 웹에서 호출 없음
--   - handle_new_user, update_feature_request_vote_count: 트리거 함수
--   - user_subscriptions 쓰기: Polar 웹훅(관리자 키)에서만
--   - users.is_admin / ai_enabled 를 수정하는 웹 코드 없음

BEGIN;

-- ---------------------------------------------------------------------
-- 공통: 호출자가 해당 사용자로 행동해도 되는지
--   - JWT 역할이 anon/authenticated 면 본인 ID일 때만 허용
--   - 그 외(service_role 키, DB 직접 접속)는 허용
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.caller_may_act_as(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(
    coalesce(auth.jwt() ->> 'role', '') NOT IN ('anon', 'authenticated')
    OR auth.uid() = p_user_id,
    false
  );
$$;

-- ---------------------------------------------------------------------
-- A1. 실행 권한 회수
-- ---------------------------------------------------------------------

-- (1) 로그인 사용자는 유지, 비로그인만 회수
REVOKE EXECUTE ON FUNCTION public.earn_points_atomic(uuid, public.point_action_type, text, uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.spend_points_atomic(uuid, public.point_action_type, integer, text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.delete_group_atomic(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.delete_tag_from_notes(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_user_tags(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_user_tags_with_count(uuid) FROM PUBLIC, anon;

-- (2) 서버(service_role)만 실행
REVOKE EXECUTE ON FUNCTION public.charge_payment_points(text, uuid, integer, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.refund_payment_points(text, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_bookshelves_with_stats(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_daily_point_count(uuid, public.point_action_type, date) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.is_first_purchase(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.increment_ocr_cache_hit(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.cleanup_expired_popular_books() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.cleanup_old_logs() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.cleanup_old_ocr_cache(integer) FROM PUBLIC, anon, authenticated;
-- 트리거 함수: 트리거 실행에는 EXECUTE 권한이 필요 없다
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.update_feature_request_vote_count() FROM PUBLIC, anon, authenticated;

-- 그대로 두는 함수 (비로그인 방문자가 공유 페이지에서 쓰거나 RLS 정책이 호출):
--   add_report_reaction, remove_report_reaction, get_report_reaction_counts,
--   get_user_report_reactions, increment_report_view_count, is_admin_user

-- ---------------------------------------------------------------------
-- A2. 남의 사용자 ID 차단
--   본문은 2026-12-19 운영 DB 정의를 그대로 옮기고 두 가지만 바꿨다.
--     - 맨 앞(SQL 함수는 WHERE 절)에 호출자 검사 추가
--     - earn/spend_points_atomic, delete_group_atomic 에 SET search_path = public 추가
--       (원래 미설정. 본문이 public 테이블만 쓰므로 동작은 같다)
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.earn_points_atomic(
  p_user_id uuid,
  p_action_type public.point_action_type,
  p_description text DEFAULT NULL::text,
  p_reference_id uuid DEFAULT NULL::uuid,
  p_reference_type text DEFAULT NULL::text,
  p_metadata jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_config RECORD;
  v_daily_count INT;
  v_existing_id UUID;
  v_user_points RECORD;
  v_base_points INT;
  v_new_total INT;
  v_new_lifetime INT;
  v_today_start TIMESTAMPTZ;
  v_today_end TIMESTAMPTZ;
BEGIN
  -- 0. 호출자 확인 (추가)
  IF NOT public.caller_may_act_as(p_user_id) THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;

  -- 1. Get action config
  SELECT * INTO v_config
  FROM point_action_configs
  WHERE action_type = p_action_type AND is_active = true;

  IF v_config IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid action', 'points_earned', 0, 'new_total', 0);
  END IF;

  v_base_points := v_config.base_points;

  -- 2. Lock user_points row (upsert to ensure it exists)
  INSERT INTO user_points (user_id, total_points, lifetime_points, current_level, current_streak, longest_streak)
  VALUES (p_user_id, 0, 0, 1, 0, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT * INTO v_user_points
  FROM user_points
  WHERE user_id = p_user_id
  FOR UPDATE;

  -- 3. Daily limit check (KST timezone)
  IF v_config.daily_limit IS NOT NULL THEN
    v_today_start := date_trunc('day', NOW() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul';
    v_today_end := v_today_start + INTERVAL '1 day' - INTERVAL '1 second';

    SELECT COUNT(*) INTO v_daily_count
    FROM point_transactions
    WHERE user_id = p_user_id
      AND action_type = p_action_type
      AND created_at >= v_today_start
      AND created_at <= v_today_end;

    IF v_daily_count >= v_config.daily_limit THEN
      RETURN jsonb_build_object('success', false, 'error', 'Daily limit reached.', 'points_earned', 0, 'new_total', v_user_points.total_points);
    END IF;
  END IF;

  -- 4. Non-repeatable check
  IF NOT v_config.is_repeatable THEN
    SELECT id INTO v_existing_id
    FROM point_transactions
    WHERE user_id = p_user_id AND action_type = p_action_type
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'Already claimed.', 'points_earned', 0, 'new_total', v_user_points.total_points);
    END IF;
  END IF;

  -- 5. Calculate new totals
  v_new_total := v_user_points.total_points + v_base_points;
  v_new_lifetime := v_user_points.lifetime_points + v_base_points;

  -- 6. Insert transaction
  INSERT INTO point_transactions (
    user_id, action_type, points, final_points,
    description, reference_id, reference_type,
    balance_after, metadata
  )
  VALUES (
    p_user_id, p_action_type, v_base_points, v_base_points,
    COALESCE(p_description, v_config.description),
    p_reference_id, p_reference_type,
    v_new_total, p_metadata
  );

  -- 7. Update user_points (trigger_update_user_level handles level automatically)
  UPDATE user_points
  SET total_points = v_new_total,
      lifetime_points = v_new_lifetime,
      updated_at = NOW()
  WHERE user_id = p_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'points_earned', v_base_points,
    'new_total', v_new_total,
    'new_lifetime', v_new_lifetime,
    'old_level', v_user_points.current_level
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.spend_points_atomic(
  p_user_id uuid,
  p_action_type public.point_action_type,
  p_cost integer,
  p_description text DEFAULT NULL::text,
  p_metadata jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_user_points RECORD;
  v_new_total INT;
BEGIN
  -- 0. 호출자 확인 (추가)
  IF NOT public.caller_may_act_as(p_user_id) THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;

  -- 1. Lock user_points row
  SELECT * INTO v_user_points
  FROM user_points
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_user_points IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', '포인트 정보를 찾을 수 없습니다.',
      'points_spent', 0,
      'new_total', 0
    );
  END IF;

  -- 2. 잔액 확인 (잠금 상태에서)
  IF v_user_points.total_points < p_cost THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', '포인트가 부족합니다.',
      'points_spent', 0,
      'new_total', v_user_points.total_points
    );
  END IF;

  -- 3. 새 잔액 계산
  v_new_total := v_user_points.total_points - p_cost;

  -- 4. 트랜잭션 기록 삽입
  INSERT INTO point_transactions (
    user_id, action_type, points, final_points,
    description, balance_after, metadata
  )
  VALUES (
    p_user_id, p_action_type, -p_cost, -p_cost,
    COALESCE(p_description, p_action_type::TEXT || ' 포인트 차감'),
    v_new_total, p_metadata
  );

  -- 5. 잔액 업데이트 (원자적)
  UPDATE user_points
  SET total_points = v_new_total,
      updated_at = NOW()
  WHERE user_id = p_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'points_spent', p_cost,
    'new_total', v_new_total
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_group_atomic(p_group_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_leader_id UUID;
BEGIN
  -- 0. 호출자 확인 (추가)
  IF NOT public.caller_may_act_as(p_user_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not authorized');
  END IF;

  -- Lock and verify
  SELECT leader_id INTO v_leader_id
  FROM groups
  WHERE id = p_group_id
  FOR UPDATE;

  IF v_leader_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Group not found');
  END IF;

  IF v_leader_id != p_user_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not authorized');
  END IF;

  -- Delete group (CASCADE handles child tables automatically)
  DELETE FROM groups WHERE id = p_group_id;

  RETURN jsonb_build_object('success', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_tag_from_notes(p_user_id uuid, p_tag text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_count INT;
BEGIN
  -- 0. 호출자 확인 (추가)
  IF NOT public.caller_may_act_as(p_user_id) THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;

  UPDATE notes
  SET tags = array_remove(tags, p_tag), updated_at = NOW()
  WHERE user_id = p_user_id AND tags @> ARRAY[p_tag]::text[];
  GET DIAGNOSTICS v_count = ROW_COUNT;

  -- 빈 배열은 NULL로 정리
  UPDATE notes
  SET tags = NULL
  WHERE user_id = p_user_id AND tags = '{}';

  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_tags(p_user_id uuid)
RETURNS TABLE(tag text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT DISTINCT unnest(tags) AS tag
  FROM notes
  WHERE user_id = p_user_id AND tags IS NOT NULL
    AND public.caller_may_act_as(p_user_id)  -- 추가
  ORDER BY tag;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_tags_with_count(p_user_id uuid)
RETURNS TABLE(tag text, cnt bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT unnest(tags) AS tag, COUNT(*) AS cnt
  FROM notes
  WHERE user_id = p_user_id AND tags IS NOT NULL
    AND public.caller_may_act_as(p_user_id)  -- 추가
  GROUP BY tag
  ORDER BY cnt DESC;
$function$;

-- ---------------------------------------------------------------------
-- A3. users: 본인이 is_admin / ai_enabled 를 바꾸지 못하게
--   API 사용자(anon/authenticated)만 막는다.
--   service_role 키와 대시보드(postgres)는 그대로 수정 가능.
--   INSERT 도 막는 이유: 본인 행 삭제 후 is_admin=true 로 다시 넣는 우회 차단.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_users_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.is_admin, false) OR coalesce(NEW.ai_enabled, false) THEN
      RAISE EXCEPTION 'is_admin/ai_enabled cannot be set by the user' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.is_admin IS DISTINCT FROM OLD.is_admin
     OR NEW.ai_enabled IS DISTINCT FROM OLD.ai_enabled THEN
    RAISE EXCEPTION 'is_admin/ai_enabled cannot be changed by the user' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS guard_users_privileged_columns ON public.users;
CREATE TRIGGER guard_users_privileged_columns
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_users_privileged_columns();

-- ---------------------------------------------------------------------
-- A4. user_subscriptions: 본인 쓰기 정책 제거 (조회 정책은 유지)
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS user_subscriptions_own_insert ON public.user_subscriptions;
DROP POLICY IF EXISTS user_subscriptions_own_update ON public.user_subscriptions;
DROP POLICY IF EXISTS user_subscriptions_own_delete ON public.user_subscriptions;

-- ---------------------------------------------------------------------
-- A5. reading_logs: 기본값을 비공개로
--   웹은 저장할 때 is_public 을 직접 넣으므로(기본 true) 웹 동작은 그대로다.
--   값을 넣지 않고 저장하는 클라이언트(앞으로의 앱)만 비공개가 된다.
-- ---------------------------------------------------------------------
ALTER TABLE public.reading_logs ALTER COLUMN is_public SET DEFAULT false;

COMMIT;

-- =====================================================================
-- 적용 후 확인 (읽기 전용)
-- =====================================================================
-- 1) 권한: 아래 결과에서 anon_exec 는 전부 false,
--    auth_exec 는 (1)의 6개만 true 여야 한다.
-- SELECT p.proname,
--        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
--        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
-- FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
-- WHERE n.nspname = 'public' AND p.proname IN (
--   'earn_points_atomic','spend_points_atomic','delete_group_atomic','delete_tag_from_notes',
--   'get_user_tags','get_user_tags_with_count','charge_payment_points','refund_payment_points',
--   'get_bookshelves_with_stats','get_daily_point_count','is_first_purchase','increment_ocr_cache_hit',
--   'cleanup_expired_popular_books','cleanup_old_logs','cleanup_old_ocr_cache',
--   'handle_new_user','update_feature_request_vote_count');
--
-- 2) 웹에서 직접 확인: 로그인 → 기록 작성(포인트 적립) → 태그 목록 → AI 기능(포인트 차감)
--    → 새 계정 가입(handle_new_user 트리거) → 공유 리포트 반응
--
-- 3) 막혔는지 확인 (일반 계정 토큰으로):
--    - rpc earn_points_atomic 에 남의 user_id → 42501
--    - users.update({ is_admin: true }) → 42501
--    - user_subscriptions.insert(...) → RLS 거부

-- =====================================================================
-- 되돌리기
-- =====================================================================
-- GRANT EXECUTE ON FUNCTION public.<함수>(<인자>) TO anon, authenticated;  -- A1 대상별로
-- DROP TRIGGER guard_users_privileged_columns ON public.users;
-- CREATE POLICY user_subscriptions_own_insert ON public.user_subscriptions FOR INSERT WITH CHECK (auth.uid() = user_id);
-- CREATE POLICY user_subscriptions_own_update ON public.user_subscriptions FOR UPDATE USING (auth.uid() = user_id);
-- CREATE POLICY user_subscriptions_own_delete ON public.user_subscriptions FOR DELETE USING (auth.uid() = user_id);
-- ALTER TABLE public.reading_logs ALTER COLUMN is_public SET DEFAULT true;
-- A2 의 함수는 "0. 호출자 확인" 블록만 지우면 원래 정의다.
