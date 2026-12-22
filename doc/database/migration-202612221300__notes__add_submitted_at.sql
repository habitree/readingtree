-- notes.submitted_at: 실제 작성(제출) 시각
-- REQ-0024 · 2026-12-22 작성
--
-- 과거 일자 기록 기능으로 notes.created_at 은 "기록한 날(사용자가 고른 날짜)"이 된다.
-- 무료 플랜 월 노트 한도는 "이번 달에 실제로 작성한 수"여야 하므로,
-- 작성 시각을 별도 컬럼으로 두고 한도 집계(app/actions/subscription.ts)를 이 값으로 바꾼다.
--
-- 순서: 이 마이그레이션을 **먼저** 적용한 뒤 웹을 배포한다.
--   (반대면 한도 집계 쿼리가 실패해 그 사이 한도가 적용되지 않는다)
-- 추가 전용·idempotent. RLS 변경 없음(기존 notes 정책이 행 단위로 그대로 적용).

BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.notes
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz;

-- 기존 행: 작성 시각 = created_at (지금까지는 둘이 같았다)
UPDATE public.notes
   SET submitted_at = created_at
 WHERE submitted_at IS NULL;

ALTER TABLE public.notes
  ALTER COLUMN submitted_at SET DEFAULT now(),
  ALTER COLUMN submitted_at SET NOT NULL;

-- 월 한도 집계용 (user_id + 기간)
CREATE INDEX IF NOT EXISTS idx_notes_user_submitted_at
  ON public.notes (user_id, submitted_at);

COMMENT ON COLUMN public.notes.submitted_at IS
  '실제 작성 시각. created_at 은 기록 날짜(과거 일자 지정 가능). 월 작성 한도는 이 값으로 집계';

COMMIT;
