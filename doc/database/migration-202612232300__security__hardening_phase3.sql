-- 보안 3차: 모임 가입 승인 우회, AI 설정 무단 변경, 리포트 반응 명의 도용, 로그 위조 차단
-- 선행 조건: joinByToken/getGroupByInviteToken 이 admin 클라이언트를 쓰는 코드가 먼저 배포되어 있어야 한다.
--           (먼저 실행하면 초대 링크 가입이 실패한다)
-- 되풀이 실행 가능

BEGIN;

-- 1. group_members: 본인이 status/role 을 임의로 넣어 승인제·비공개 모임에 들어가는 것 차단
DROP POLICY IF EXISTS "Users can request to join" ON public.group_members;
CREATE POLICY "Users can request to join" ON public.group_members
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = group_members.group_id
        AND (
          (g.leader_id = auth.uid() AND group_members.role = 'leader' AND group_members.status = 'approved')
          OR (g.join_type = 'open' AND group_members.role = 'member' AND group_members.status = 'approved')
          OR (g.join_type = 'approval' AND group_members.role = 'member' AND group_members.status = 'pending')
        )
    )
  );

-- 2. group_invite_tokens: 유효한 초대 토큰을 누구나 목록으로 읽을 수 있던 조건 제거
DROP POLICY IF EXISTS group_invite_tokens_select ON public.group_invite_tokens;
CREATE POLICY group_invite_tokens_select ON public.group_invite_tokens
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = group_invite_tokens.group_id
      AND gm.user_id = auth.uid()
      AND gm.role IN ('leader', 'moderator')
      AND gm.status = 'approved'
  ));

-- 3. ai_settings: 쓰기는 관리자만
DROP POLICY IF EXISTS ai_settings_insert_authenticated ON public.ai_settings;
DROP POLICY IF EXISTS ai_settings_update_authenticated ON public.ai_settings;
DROP POLICY IF EXISTS ai_settings_delete_authenticated ON public.ai_settings;
DROP POLICY IF EXISTS ai_settings_admin_write ON public.ai_settings;
CREATE POLICY ai_settings_admin_write ON public.ai_settings
  FOR ALL TO authenticated
  USING (public.is_admin_user()) WITH CHECK (public.is_admin_user());

-- 4. 로그: 서버(service_role)만 기록
DROP POLICY IF EXISTS service_insert_access_logs ON public.access_logs;
DROP POLICY IF EXISTS service_insert_login_logs ON public.login_logs;

-- 5. 리포트 반응: 다른 사용자의 id 로 추가·삭제·조회 차단
CREATE OR REPLACE FUNCTION public.add_report_reaction(
  p_report_id uuid, p_reaction_type report_reaction_type,
  p_user_id uuid DEFAULT NULL, p_anonymous_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF p_user_id IS NULL AND p_anonymous_id IS NULL THEN RETURN FALSE; END IF;
  IF p_user_id IS NOT NULL AND NOT public.caller_may_act_as(p_user_id) THEN RETURN FALSE; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM ai_generated_reports WHERE id = p_report_id AND is_public = true
  ) THEN RETURN FALSE; END IF;
  INSERT INTO report_reactions (report_id, reaction_type, user_id, anonymous_id)
  VALUES (p_report_id, p_reaction_type, p_user_id, p_anonymous_id)
  ON CONFLICT (report_id, reaction_type, user_id, anonymous_id) DO NOTHING;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_report_reaction(
  p_report_id uuid, p_reaction_type report_reaction_type,
  p_user_id uuid DEFAULT NULL, p_anonymous_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF p_user_id IS NULL AND p_anonymous_id IS NULL THEN RETURN FALSE; END IF;
  IF p_user_id IS NOT NULL AND NOT public.caller_may_act_as(p_user_id) THEN RETURN FALSE; END IF;
  DELETE FROM report_reactions
  WHERE report_id = p_report_id
    AND reaction_type = p_reaction_type
    AND ((p_user_id IS NOT NULL AND user_id = p_user_id)
      OR (p_anonymous_id IS NOT NULL AND anonymous_id = p_anonymous_id AND user_id IS NULL));
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_report_reactions(
  p_report_id uuid, p_user_id uuid DEFAULT NULL, p_anonymous_id uuid DEFAULT NULL)
RETURNS TABLE(reaction_type report_reaction_type)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF p_user_id IS NULL AND p_anonymous_id IS NULL THEN RETURN; END IF;
  IF p_user_id IS NOT NULL AND NOT public.caller_may_act_as(p_user_id) THEN RETURN; END IF;
  RETURN QUERY
  SELECT rr.reaction_type FROM report_reactions rr
  WHERE rr.report_id = p_report_id
    AND ((p_user_id IS NOT NULL AND rr.user_id = p_user_id)
      OR (p_anonymous_id IS NOT NULL AND rr.anonymous_id = p_anonymous_id AND rr.user_id IS NULL));
END;
$$;

COMMIT;
