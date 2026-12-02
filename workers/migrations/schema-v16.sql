-- v16 (2026-12-02) — 관리자 TOTP(선택 등록). 운영 적용은 문장 하나씩 --command 로 (DEPLOY.md 함정).
ALTER TABLE users ADD COLUMN totp_secret TEXT;
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;
CREATE TABLE IF NOT EXISTS totp_pending (
  token TEXT PRIMARY KEY,          -- SHA-256 다이제스트(세션과 같은 방식)
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL      -- Date.now() ms, 5분
);
