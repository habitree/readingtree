-- ============================================
-- Migration: 모임 일정(group_events) 테이블 + 공개 캘린더 스위치
-- Date: 2027-01-01
-- Description:
--   1. group_events 테이블 생성 (모임 일정)
--   2. groups.calendar_public 컬럼 추가 (공개 캘린더 스위치, 기본 꺼짐)
--   3. group_events RLS 정책 4종
--
-- 영향받는 테이블:
--   - group_events (신규)
--   - groups (컬럼 추가)
--
-- 조회 정책에 "공개 모임" 조건을 넣지 않는다. 일정에는 장소와 온라인 링크가
-- 들어 있어 승인된 멤버와 리더만 읽는다. 공개 캘린더 페이지는 서버가
-- calendar_public = TRUE 인 모임의 제목·날짜만 골라 내준다.
--
-- 되돌리기:
--   DROP TABLE IF EXISTS group_events;
--   ALTER TABLE groups DROP COLUMN IF EXISTS calendar_public;
-- ============================================

-- ============================================
-- 1. group_events 테이블 생성
-- ============================================
CREATE TABLE IF NOT EXISTS group_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    starts_at TIMESTAMP WITH TIME ZONE NOT NULL,
    ends_at TIMESTAMP WITH TIME ZONE,
    location VARCHAR(500),
    online_url VARCHAR(500),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT group_events_ends_after_starts
        CHECK (ends_at IS NULL OR ends_at >= starts_at)
);

CREATE INDEX IF NOT EXISTS idx_group_events_group_starts
    ON group_events(group_id, starts_at);

-- ============================================
-- 2. groups.calendar_public
-- ============================================
ALTER TABLE groups
    ADD COLUMN IF NOT EXISTS calendar_public BOOLEAN NOT NULL DEFAULT FALSE;

-- ============================================
-- 3. group_events RLS
-- ============================================
ALTER TABLE group_events ENABLE ROW LEVEL SECURITY;

-- SELECT: 리더, 승인된 멤버
DROP POLICY IF EXISTS "Members can view group events" ON group_events;
CREATE POLICY "Members can view group events"
    ON group_events FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM groups
            WHERE id = group_events.group_id
            AND leader_id = auth.uid()
        )
        OR
        EXISTS (
            SELECT 1 FROM group_members
            WHERE group_id = group_events.group_id
            AND user_id = auth.uid()
            AND status = 'approved'
        )
    );

-- INSERT: 리더, 부리더. 작성자는 본인이어야 한다
DROP POLICY IF EXISTS "Leaders and moderators can add group events" ON group_events;
CREATE POLICY "Leaders and moderators can add group events"
    ON group_events FOR INSERT
    WITH CHECK (
        created_by = auth.uid()
        AND (
            EXISTS (
                SELECT 1 FROM groups
                WHERE id = group_events.group_id
                AND leader_id = auth.uid()
            )
            OR
            EXISTS (
                SELECT 1 FROM group_members
                WHERE group_id = group_events.group_id
                AND user_id = auth.uid()
                AND status = 'approved'
                AND role = 'moderator'
            )
        )
    );

-- UPDATE: 리더, 부리더
DROP POLICY IF EXISTS "Leaders and moderators can update group events" ON group_events;
CREATE POLICY "Leaders and moderators can update group events"
    ON group_events FOR UPDATE
    USING (
        EXISTS (
            SELECT 1 FROM groups
            WHERE id = group_events.group_id
            AND leader_id = auth.uid()
        )
        OR
        EXISTS (
            SELECT 1 FROM group_members
            WHERE group_id = group_events.group_id
            AND user_id = auth.uid()
            AND status = 'approved'
            AND role = 'moderator'
        )
    );

-- DELETE: 리더, 부리더
DROP POLICY IF EXISTS "Leaders and moderators can delete group events" ON group_events;
CREATE POLICY "Leaders and moderators can delete group events"
    ON group_events FOR DELETE
    USING (
        EXISTS (
            SELECT 1 FROM groups
            WHERE id = group_events.group_id
            AND leader_id = auth.uid()
        )
        OR
        EXISTS (
            SELECT 1 FROM group_members
            WHERE group_id = group_events.group_id
            AND user_id = auth.uid()
            AND status = 'approved'
            AND role = 'moderator'
        )
    );
