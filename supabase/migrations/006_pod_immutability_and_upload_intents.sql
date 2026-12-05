
begin;

-- =========================================================
-- 1. IMMUTABLE POD SNAPSHOT
-- =========================================================

create or replace function public.prevent_pod_snapshot_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Proof of Delivery records cannot be deleted'
      using errcode = '23514';
  end if;

  if row(
    old.reference,
    old.project_id,
    old.client_id,
    old.deployment_event_id,
    old.environment,
    old.repository,
    old.branch,
    old.commit_sha,
    old.summary,
    old.created_at
  ) is distinct from row(
    new.reference,
    new.project_id,
    new.client_id,
    new.deployment_event_id,
    new.environment,
    new.repository,
    new.branch,
    new.commit_sha,
    new.summary,
    new.created_at
  ) then
    raise exception 'Proof of Delivery snapshot fields are immutable'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists proof_of_delivery_snapshot_immutable
  on public.proof_of_deliveries;

create trigger proof_of_delivery_snapshot_immutable
before update or delete
on public.proof_of_deliveries
for each row
execute function public.prevent_pod_snapshot_mutation();


-- =========================================================
-- 2. SERVER-ISSUED EVIDENCE UPLOAD AUTHORIZATIONS
-- =========================================================

create table if not exists public.delivery_evidence_upload_intents (
  id uuid primary key default gen_random_uuid(),

  pod_id uuid not null
    references public.proof_of_deliveries(id)
    on delete restrict,

  storage_path text not null unique,

  expected_file_name text not null,

  expected_mime_type text not null
    check (
      expected_mime_type in (
        'application/pdf',
        'image/png',
        'image/jpeg',
        'text/plain',
        'application/zip'
      )
    ),

  expected_file_size_bytes bigint not null
    check (
      expected_file_size_bytes > 0
      and expected_file_size_bytes <= 15728640
    ),

  created_by uuid not null
    references public.profiles(id)
    on delete restrict,

  expires_at timestamptz not null,

  used_at timestamptz,

  created_at timestamptz not null default now(),

  constraint evidence_upload_intent_filename_nonempty
    check (length(trim(expected_file_name)) > 0),

  constraint evidence_upload_intent_path_nonempty
    check (length(trim(storage_path)) > 0)
);

create index if not exists delivery_evidence_upload_intents_pod_idx
  on public.delivery_evidence_upload_intents(
    pod_id,
    created_at desc
  );

create index if not exists delivery_evidence_upload_intents_expiry_idx
  on public.delivery_evidence_upload_intents(expires_at)
  where used_at is null;


-- =========================================================
-- 3. ACCESS CONTROL
-- =========================================================

alter table public.delivery_evidence_upload_intents
  enable row level security;

revoke all on public.delivery_evidence_upload_intents
  from anon, authenticated;

grant all on public.delivery_evidence_upload_intents
  to service_role;


-- =========================================================
-- 4. DOCUMENTATION
-- =========================================================

comment on function public.prevent_pod_snapshot_mutation() is
  'Prevents deletion or modification of immutable Proof of Delivery snapshot fields.';

comment on table public.delivery_evidence_upload_intents is
  'Short-lived backend-issued authorizations for POD evidence uploads.';

commit;
