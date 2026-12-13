-- 사용자별로 세션을 지우려면 user_id가 필요합니다.
-- 세션은 버려도 되는 데이터라서 기존 행은 지우고 NOT NULL로 추가합니다(사용자는 다시 로그인).
DELETE FROM sessions;

ALTER TABLE sessions
  ADD COLUMN user_id INT NOT NULL AFTER id,
  ADD INDEX idx_sessions_user_id (user_id);
