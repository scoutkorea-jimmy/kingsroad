-- v17 (2026-12-02 리뷰 반영) — TOTP 2단계 시도 횟수. 운영: ALTER 한 문장을 --command 로.
ALTER TABLE totp_pending ADD COLUMN fails INTEGER NOT NULL DEFAULT 0;
