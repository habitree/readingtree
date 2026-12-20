-- 보안 2차: 포인트·결제 주문·도서 쓰기를 서버(service_role) 전용으로
-- REQ-0016 · 2026-12-19 작성
--
-- 전제: 웹이 아래 쓰기를 모두 관리자 클라이언트로 하도록 바뀐 버전이 **먼저 배포**돼 있어야 한다.
--   - 포인트: lib/points/server.ts (earn/spend RPC, user_points insert/update, 환불 fallback)
--   - 결제 주문: app/api/checkout/polar, app/api/payment/confirm, app/actions/payment.ts
--   - 도서 UPDATE: app/actions/books/{progress,reading}.ts, app/actions/ai/summarization.ts
-- 반대 순서로 적용하면 그 사이 웹의 적립·차감·충전·표지 보정이 실패한다.
--
-- 1차(security_hardening_phase1, 2026-12-19 적용)에서 이어진다.

BEGIN;
SET LOCAL lock_timeout = '3s';

-- B1. 포인트 원장: 사용자 직접 쓰기 차단 (읽기 정책은 유지)
DROP POLICY IF EXISTS user_points_insert_own ON public.user_points;
DROP POLICY IF EXISTS user_points_update_own ON public.user_points;
DROP POLICY IF EXISTS point_transactions_insert_own ON public.point_transactions;

-- B2. 포인트 RPC: 로그인 사용자 실행 권한 회수 (1차에서 anon은 이미 회수)
--     spend 에 음수 비용을 넣으면 적립이 되므로 사용자에게 열어 두면 안 된다.
REVOKE EXECUTE ON FUNCTION public.earn_points_atomic(uuid, public.point_action_type, text, uuid, text, jsonb) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.spend_points_atomic(uuid, public.point_action_type, integer, text, jsonb) FROM authenticated;

-- B3. 결제 주문: 사용자 직접 생성·수정 차단 (본인 조회·관리자 조회는 유지)
DROP POLICY IF EXISTS payment_orders_insert_own ON public.payment_orders;
DROP POLICY IF EXISTS payment_orders_update_own ON public.payment_orders;

-- B4. 도서 카탈로그: 로그인 사용자 전체 수정 차단 (조회·등록은 유지)
DROP POLICY IF EXISTS books_update_authenticated ON public.books;

-- B5. 함수 search_path 고정 (보안 점검 function_search_path_mutable 32건)
--     본문이 확장 함수·다른 스키마의 비한정 이름을 쓰지 않음을 2026-12-19 확인했다.
ALTER FUNCTION public.add_report_reaction(p_report_id uuid, p_reaction_type report_reaction_type, p_user_id uuid, p_anonymous_id uuid) SET search_path = public;
ALTER FUNCTION public.charge_payment_points(p_order_id text, p_user_id uuid, p_total_points integer, p_description text, p_metadata jsonb) SET search_path = public;
ALTER FUNCTION public.cleanup_expired_popular_books() SET search_path = public;
ALTER FUNCTION public.cleanup_old_logs() SET search_path = public;
ALTER FUNCTION public.get_bookshelves_with_stats(p_user_id uuid) SET search_path = public;
ALTER FUNCTION public.get_daily_point_count(p_user_id uuid, p_action_type point_action_type, p_date date) SET search_path = public;
ALTER FUNCTION public.get_feature_request_comment_count(p_feature_request_id uuid) SET search_path = public;
ALTER FUNCTION public.get_report_reaction_counts(p_report_id uuid) SET search_path = public;
ALTER FUNCTION public.get_user_completed_books_count(p_user_id uuid, p_year integer) SET search_path = public;
ALTER FUNCTION public.get_user_notes_count_this_week(p_user_id uuid) SET search_path = public;
ALTER FUNCTION public.get_user_report_reactions(p_report_id uuid, p_user_id uuid, p_anonymous_id uuid) SET search_path = public;
ALTER FUNCTION public.handle_new_user() SET search_path = public;
ALTER FUNCTION public.increment_report_view_count(p_share_id uuid) SET search_path = public;
ALTER FUNCTION public.is_admin_user() SET search_path = public;
ALTER FUNCTION public.normalize_tags() SET search_path = public;
ALTER FUNCTION public.reading_logs_sync_image_url() SET search_path = public;
ALTER FUNCTION public.refund_payment_points(p_order_id text, p_user_id uuid, p_total_points integer) SET search_path = public;
ALTER FUNCTION public.remove_report_reaction(p_report_id uuid, p_reaction_type report_reaction_type, p_user_id uuid, p_anonymous_id uuid) SET search_path = public;
ALTER FUNCTION public.set_updated_at() SET search_path = public;
ALTER FUNCTION public.sync_is_public_from_join_type() SET search_path = public;
ALTER FUNCTION public.update_ai_generated_reports_updated_at() SET search_path = public;
ALTER FUNCTION public.update_chat_sessions_updated_at() SET search_path = public;
ALTER FUNCTION public.update_feature_request_updated_at() SET search_path = public;
ALTER FUNCTION public.update_feature_request_vote_count() SET search_path = public;
ALTER FUNCTION public.update_monthly_recaps_updated_at() SET search_path = public;
ALTER FUNCTION public.update_ocr_correction_settings_updated_at() SET search_path = public;
ALTER FUNCTION public.update_og_settings_updated_at() SET search_path = public;
ALTER FUNCTION public.update_reading_logs_updated_at() SET search_path = public;
ALTER FUNCTION public.update_report_templates_updated_at() SET search_path = public;
ALTER FUNCTION public.update_transcriptions_updated_at() SET search_path = public;
ALTER FUNCTION public.update_updated_at_column() SET search_path = public;
ALTER FUNCTION public.update_user_level() SET search_path = public;

COMMIT;

-- ─────────────────────────────────────────────────────────────
-- 적용 후 확인 (모두 기대값이어야 한다)
-- ─────────────────────────────────────────────────────────────
-- select tablename, policyname, cmd from pg_policies
--  where schemaname='public' and tablename in ('user_points','point_transactions','payment_orders','books')
--  order by 1,3;
--   → user_points: SELECT 1개 / point_transactions: SELECT 1개 / payment_orders: SELECT 2개
--     books: SELECT, INSERT 각 1개
-- select has_function_privilege('authenticated','public.earn_points_atomic(uuid, public.point_action_type, text, uuid, text, jsonb)','EXECUTE'),
--        has_function_privilege('authenticated','public.spend_points_atomic(uuid, public.point_action_type, integer, text, jsonb)','EXECUTE');
--   → false, false
-- 보안 점검(get_advisors security): function_search_path_mutable 0건

-- ─────────────────────────────────────────────────────────────
-- 되돌리기 (웹은 이미 관리자 키를 쓰므로 DB만 되돌려도 웹은 동작한다)
-- ─────────────────────────────────────────────────────────────
-- BEGIN;
-- CREATE POLICY user_points_insert_own ON public.user_points FOR INSERT WITH CHECK (auth.uid() = user_id);
-- CREATE POLICY user_points_update_own ON public.user_points FOR UPDATE USING (auth.uid() = user_id);
-- CREATE POLICY point_transactions_insert_own ON public.point_transactions FOR INSERT WITH CHECK (auth.uid() = user_id);
-- GRANT EXECUTE ON FUNCTION public.earn_points_atomic(uuid, public.point_action_type, text, uuid, text, jsonb) TO authenticated;
-- GRANT EXECUTE ON FUNCTION public.spend_points_atomic(uuid, public.point_action_type, integer, text, jsonb) TO authenticated;
-- CREATE POLICY payment_orders_insert_own ON public.payment_orders FOR INSERT WITH CHECK (auth.uid() = user_id);
-- CREATE POLICY payment_orders_update_own ON public.payment_orders FOR UPDATE USING (auth.uid() = user_id);
-- CREATE POLICY books_update_authenticated ON public.books FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
-- -- search_path 는 되돌릴 필요가 없다 (동작 동일). 필요하면 ALTER FUNCTION ... RESET search_path;
-- COMMIT;
