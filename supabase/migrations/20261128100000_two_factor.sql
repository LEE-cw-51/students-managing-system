-- 2단계 인증(TOTP) columns on lms.users (lib/accounts.js, "2단계 인증" section).
-- totp_secret / totp_pending: the base32 secret sealed with AES-256-GCM under a key derived from
-- AUTH_SECRET (lib/signing.js seal), never the plain secret. Changing AUTH_SECRET makes them unreadable:
-- users then sign in with a recovery code, or an admin turns their 2FA off.
-- totp_last_step: last accepted 30-second step, so each code works once.
-- totp_recovery: space-separated SHA-256 hashes of the unused recovery codes.
-- Apply in the SQL Editor (README "계정 마이그레이션 적용 순서") before setting REQUIRE_ADMIN_2FA.
-- Safe to run more than once; code from before this file ignores the new columns.

alter table lms.users add column if not exists totp_secret text;
alter table lms.users add column if not exists totp_pending text;
alter table lms.users add column if not exists totp_enabled_at timestamptz;
alter table lms.users add column if not exists totp_last_step bigint not null default -1;
alter table lms.users add column if not exists totp_recovery text not null default '';
