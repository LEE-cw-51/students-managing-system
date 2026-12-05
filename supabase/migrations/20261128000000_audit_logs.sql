-- Audit log (docs: 계획 "4. 감사 로그"). Who did what to which record, never the record itself:
-- `target` holds an id such as STU_000001, never a name or counseling text, and the check
-- constraints below refuse anything that is not shaped like an id or an action name.
--
-- No foreign keys on purpose: audit rows must outlive the workspace (워크스페이스 삭제) and the user they
-- name. Only ids and a keyed IP hash remain, which is what the audit requirement needs.
-- Append-only for the app role (select + insert); retention/purge is an operator job (postgres/service_role).
-- Safe to run more than once.

create table if not exists lms.audit_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  actor_id uuid,
  action text not null,
  target text not null default '',
  at timestamptz not null default now(),
  ip_hash text not null default '',
  constraint audit_logs_action_shape check (action ~ '^[a-z_]+(\.[a-z_]+)*$' and length(action) <= 64),
  constraint audit_logs_target_shape check (target ~ '^[A-Za-z0-9_.:-]{0,64}$'),
  constraint audit_logs_ip_hash_shape check (ip_hash ~ '^[0-9a-f]{0,64}$')
);

create index if not exists audit_logs_workspace_at_idx on lms.audit_logs (workspace_id, at desc);
create index if not exists audit_logs_actor_at_idx on lms.audit_logs (actor_id, at desc);

alter table lms.audit_logs enable row level security;

revoke all on lms.audit_logs from anon, authenticated, public;
revoke all on lms.audit_logs from lms_app;
grant select, insert on lms.audit_logs to lms_app;
grant select, insert, update, delete on lms.audit_logs to postgres, service_role;

drop policy if exists lms_app_select on lms.audit_logs;
create policy lms_app_select on lms.audit_logs for select to lms_app using (true);
drop policy if exists lms_app_insert on lms.audit_logs;
create policy lms_app_insert on lms.audit_logs for insert to lms_app with check (true);
