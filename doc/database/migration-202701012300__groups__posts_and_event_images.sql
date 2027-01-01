-- ============================================
-- Migration: 모임 게시판(group_posts·댓글·좋아요) + 일정 사진
-- Date: 2027-01-01
-- Description:
--   1. group_posts 테이블 생성 (모임 게시글: 자유글 / 모임 후기 / 공지)
--   2. group_post_comments 테이블 생성
--   3. group_post_likes 테이블 생성
--   4. group_events.image_urls 컬럼 추가
--   5. 세 테이블의 RLS 정책 4종씩
--
-- 선행: migration-202701012200__groups__events_and_calendar_public.sql
--       (group_posts.event_id 가 group_events 를 참조한다)
--
-- 영향받는 테이블:
--   - group_posts, group_post_comments, group_post_likes (신규)
--   - group_events (컬럼 추가)
--
-- 조회는 승인된 멤버와 리더만 한다(공개 모임이라도 비멤버에게 열지 않는다).
-- 공지 분류와 상단 고정은 리더·부리더만 쓸 수 있다.
--
-- 되돌리기:
--   DROP TABLE IF EXISTS group_post_likes;
--   DROP TABLE IF EXISTS group_post_comments;
--   DROP TABLE IF EXISTS group_posts;
--   DROP FUNCTION IF EXISTS is_group_member(UUID);
--   DROP FUNCTION IF EXISTS is_group_manager(UUID);
--   ALTER TABLE group_events DROP COLUMN IF EXISTS image_urls;
-- ============================================

-- ============================================
-- 0. 권한 판정 함수
--    정책마다 같은 EXISTS 를 반복하지 않도록 둔다. SECURITY INVOKER(기본)라
--    호출자의 권한으로 groups·group_members 를 읽는다.
-- ============================================
CREATE OR REPLACE FUNCTION is_group_member(target_group_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM groups
        WHERE id = target_group_id
        AND leader_id = auth.uid()
    )
    OR EXISTS (
        SELECT 1 FROM group_members
        WHERE group_id = target_group_id
        AND user_id = auth.uid()
        AND status = 'approved'
    );
$$;

CREATE OR REPLACE FUNCTION is_group_manager(target_group_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM groups
        WHERE id = target_group_id
        AND leader_id = auth.uid()
    )
    OR EXISTS (
        SELECT 1 FROM group_members
        WHERE group_id = target_group_id
        AND user_id = auth.uid()
        AND status = 'approved'
        AND role = 'moderator'
    );
$$;

REVOKE ALL ON FUNCTION is_group_member(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION is_group_manager(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_group_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION is_group_manager(UUID) TO authenticated;

-- ============================================
-- 1. group_posts
-- ============================================
CREATE TABLE IF NOT EXISTS group_posts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category VARCHAR(20) NOT NULL DEFAULT 'free',
    title VARCHAR(200) NOT NULL,
    content TEXT NOT NULL,
    image_urls TEXT[] NOT NULL DEFAULT '{}',
    is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    event_id UUID REFERENCES group_events(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT group_posts_category_check
        CHECK (category IN ('free', 'review', 'notice')),
    CONSTRAINT group_posts_image_count_check
        CHECK (cardinality(image_urls) <= 5)
);

CREATE INDEX IF NOT EXISTS idx_group_posts_group_created
    ON group_posts(group_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_group_posts_event
    ON group_posts(event_id) WHERE event_id IS NOT NULL;

ALTER TABLE group_posts ENABLE ROW LEVEL SECURITY;

-- SELECT: 리더, 승인된 멤버
DROP POLICY IF EXISTS "Members can view group posts" ON group_posts;
CREATE POLICY "Members can view group posts"
    ON group_posts FOR SELECT
    USING (is_group_member(group_id));

-- INSERT: 리더, 승인된 멤버. 공지 분류와 고정은 리더·부리더만
DROP POLICY IF EXISTS "Members can add group posts" ON group_posts;
CREATE POLICY "Members can add group posts"
    ON group_posts FOR INSERT
    WITH CHECK (
        author_id = auth.uid()
        AND is_group_member(group_id)
        AND (
            (category <> 'notice' AND is_pinned = FALSE)
            OR is_group_manager(group_id)
        )
    );

-- UPDATE: 작성자(멤버인 동안), 리더·부리더(고정용). 공지 분류와 고정은 리더·부리더만
DROP POLICY IF EXISTS "Authors and managers can update group posts" ON group_posts;
CREATE POLICY "Authors and managers can update group posts"
    ON group_posts FOR UPDATE
    USING (
        (author_id = auth.uid() AND is_group_member(group_id))
        OR is_group_manager(group_id)
    )
    WITH CHECK (
        (category <> 'notice' AND is_pinned = FALSE)
        OR is_group_manager(group_id)
    );

-- DELETE: 작성자, 리더·부리더
DROP POLICY IF EXISTS "Authors and managers can delete group posts" ON group_posts;
CREATE POLICY "Authors and managers can delete group posts"
    ON group_posts FOR DELETE
    USING (
        author_id = auth.uid()
        OR is_group_manager(group_id)
    );

-- ============================================
-- 2. group_post_comments
-- ============================================
CREATE TABLE IF NOT EXISTS group_post_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id UUID NOT NULL REFERENCES group_posts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT group_post_comments_content_length
        CHECK (char_length(content) BETWEEN 1 AND 1000)
);

CREATE INDEX IF NOT EXISTS idx_group_post_comments_post_created
    ON group_post_comments(post_id, created_at);

ALTER TABLE group_post_comments ENABLE ROW LEVEL SECURITY;

-- SELECT: 글이 속한 모임의 리더, 승인된 멤버
DROP POLICY IF EXISTS "Members can view group post comments" ON group_post_comments;
CREATE POLICY "Members can view group post comments"
    ON group_post_comments FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM group_posts
            WHERE group_posts.id = group_post_comments.post_id
            AND is_group_member(group_posts.group_id)
        )
    );

-- INSERT: 본인 이름으로, 글이 속한 모임의 멤버만
DROP POLICY IF EXISTS "Members can add group post comments" ON group_post_comments;
CREATE POLICY "Members can add group post comments"
    ON group_post_comments FOR INSERT
    WITH CHECK (
        user_id = auth.uid()
        AND EXISTS (
            SELECT 1 FROM group_posts
            WHERE group_posts.id = group_post_comments.post_id
            AND is_group_member(group_posts.group_id)
        )
    );

-- UPDATE: 본인 댓글
DROP POLICY IF EXISTS "Users can update own group post comments" ON group_post_comments;
CREATE POLICY "Users can update own group post comments"
    ON group_post_comments FOR UPDATE
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- DELETE: 본인 댓글, 리더·부리더
DROP POLICY IF EXISTS "Users and managers can delete group post comments" ON group_post_comments;
CREATE POLICY "Users and managers can delete group post comments"
    ON group_post_comments FOR DELETE
    USING (
        user_id = auth.uid()
        OR EXISTS (
            SELECT 1 FROM group_posts
            WHERE group_posts.id = group_post_comments.post_id
            AND is_group_manager(group_posts.group_id)
        )
    );

-- ============================================
-- 3. group_post_likes
-- ============================================
CREATE TABLE IF NOT EXISTS group_post_likes (
    post_id UUID NOT NULL REFERENCES group_posts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (post_id, user_id)
);

ALTER TABLE group_post_likes ENABLE ROW LEVEL SECURITY;

-- SELECT: 글이 속한 모임의 리더, 승인된 멤버
DROP POLICY IF EXISTS "Members can view group post likes" ON group_post_likes;
CREATE POLICY "Members can view group post likes"
    ON group_post_likes FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM group_posts
            WHERE group_posts.id = group_post_likes.post_id
            AND is_group_member(group_posts.group_id)
        )
    );

-- INSERT: 본인 이름으로, 글이 속한 모임의 멤버만
DROP POLICY IF EXISTS "Members can add group post likes" ON group_post_likes;
CREATE POLICY "Members can add group post likes"
    ON group_post_likes FOR INSERT
    WITH CHECK (
        user_id = auth.uid()
        AND EXISTS (
            SELECT 1 FROM group_posts
            WHERE group_posts.id = group_post_likes.post_id
            AND is_group_member(group_posts.group_id)
        )
    );

-- UPDATE: 바꿀 값이 없다. 본인 행만 허용해 둔다
DROP POLICY IF EXISTS "Users can update own group post likes" ON group_post_likes;
CREATE POLICY "Users can update own group post likes"
    ON group_post_likes FOR UPDATE
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- DELETE: 본인 좋아요
DROP POLICY IF EXISTS "Users can delete own group post likes" ON group_post_likes;
CREATE POLICY "Users can delete own group post likes"
    ON group_post_likes FOR DELETE
    USING (user_id = auth.uid());

-- ============================================
-- 4. group_events.image_urls
-- ============================================
ALTER TABLE group_events
    ADD COLUMN IF NOT EXISTS image_urls TEXT[] NOT NULL DEFAULT '{}';
