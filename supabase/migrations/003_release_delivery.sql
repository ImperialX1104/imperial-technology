
-- Imperial Technology: verified deployments and Proof of Delivery.
-- Apply after 001_initial_schema.sql and 002_security_hardening.sql.
-- All writes are performed by the Express backend using service_role.
-- Client acceptance is separate from deployment verification.

begin;

-- =========================================================
-- 1. POD REFERENCE SEQUENCE
-- =========================================================

create sequence if not exists public.pod_reference_seq
  start with 1 increment by 1;

-- =========================================================
-- 2. VERIFIED DEPLOYMENT EVENTS
-- =========================================================

create table if not exists public.deployment_events (
  id uuid primary key default gen_random_uuid(),
  github_delivery_id text not null unique,
  repository text not null,
  branch text not null,
  commit_sha text not null,
  environment text not null default 'staging'
    check (environment in ('staging', 'production')),
  deployment_status text not null
    check (deployment_status in ('received', 'verified', 'failed', 'rejected')),
  provider text not null default 'github_actions',
  provider_deployment_id text,
  payload_digest text not null,
  event_created_at timestamptz,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint deployment_repository_nonempty
    check (length(trim(repository)) > 0),
  constraint deployment_branch_nonempty
    check (length(trim(branch)) > 0),
  constraint deployment_commit_sha_nonempty
    check (length(trim(commit_sha)) > 0),
  constraint deployment_delivery_id_nonempty
    check (length(trim(github_delivery_id)) > 0),
  constraint deployment_digest_nonempty
    check (length(trim(payload_digest)) > 0),
  constraint verified_deployment_has_timestamp
    check (deployment_status <> 'verified' or verified_at is not null)
);

create index if not exists deployment_events_environment_created_idx
  on public.deployment_events(environment, created_at desc);

create index if not exists deployment_events_commit_idx
  on public.deployment_events(commit_sha);

-- =========================================================
-- 3. PROOF OF DELIVERIES
-- =========================================================

create table if not exists public.proof_of_deliveries (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default (
    'IMP-POD-' || lpad(nextval('public.pod_reference_seq')::text, 6, '0')
  ),
  project_id uuid not null
    references public.projects(id) on delete restrict,
  client_id uuid not null
    references public.clients(id) on delete restrict,
  deployment_event_id uuid not null unique
    references public.deployment_events(id) on delete restrict,
  environment text not null
    check (environment in ('staging', 'production')),
  repository text not null,
  branch text not null,
  commit_sha text not null,
  delivery_status text not null default 'awaiting_client_acceptance'
    check (delivery_status in (
      'awaiting_client_acceptance',
      'accepted',
      'changes_requested'
    )),
  summary text not null default '',
  client_feedback text,
  accepted_by uuid references public.profiles(id) on delete set null,
  accepted_at timestamptz,
  changes_requested_by uuid references public.profiles(id) on delete set null,
  changes_requested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint pod_reference_nonempty
    check (length(trim(reference)) > 0),

  constraint pod_acceptance_consistency check (
    (
      delivery_status = 'accepted'
      and accepted_by is not null
      and accepted_at is not null
    )
    or
    (
      delivery_status <> 'accepted'
      and accepted_by is null
      and accepted_at is null
    )
  ),

  constraint pod_change_request_consistency check (
    (
      delivery_status = 'changes_requested'
      and changes_requested_by is not null
      and changes_requested_at is not null
      and client_feedback is not null
      and length(trim(client_feedback)) > 0
    )
    or
    (
      delivery_status <> 'changes_requested'
      and changes_requested_by is null
      and changes_requested_at is null
    )
  )
);

create index if not exists proof_of_deliveries_client_created_idx
  on public.proof_of_deliveries(client_id, created_at desc);

create index if not exists proof_of_deliveries_project_created_idx
  on public.proof_of_deliveries(project_id, created_at desc);

-- =========================================================
-- 4. DELIVERY EVIDENCE METADATA
-- Files remain in the existing private client-private bucket.
-- =========================================================

create table if not exists public.delivery_evidence (
  id uuid primary key default gen_random_uuid(),
  pod_id uuid not null
    references public.proof_of_deliveries(id) on delete cascade,
  bucket_id text not null default 'client-private'
    check (bucket_id = 'client-private'),
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  file_size_bytes bigint not null
    check (file_size_bytes > 0 and file_size_bytes <= 15728640),
  sha256 text,
  created_at timestamptz not null default now(),

  constraint evidence_path_nonempty
    check (length(trim(storage_path)) > 0),
  constraint evidence_filename_nonempty
    check (length(trim(file_name)) > 0),
  constraint evidence_mime_allowed check (
    mime_type in (
      'application/pdf',
      'image/png',
      'image/jpeg',
      'text/plain',
      'application/zip'
    )
  )
);

create index if not exists delivery_evidence_pod_created_idx
  on public.delivery_evidence(pod_id, created_at);

-- =========================================================
-- 5. PROJECT / CLIENT TENANT VALIDATION
-- =========================================================

create or replace function public.enforce_pod_project_tenant()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.projects p
    where p.id = new.project_id
      and p.client_id = new.client_id
  ) then
    raise exception 'POD project must belong to the specified client'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists proof_of_delivery_project_tenant
  on public.proof_of_deliveries;

create trigger proof_of_delivery_project_tenant
before insert or update of project_id, client_id
on public.proof_of_deliveries
for each row
execute function public.enforce_pod_project_tenant();

-- =========================================================
-- 6. VERIFIED DEPLOYMENT VALIDATION
-- A POD cannot be created from an unverified or mismatched event.
-- =========================================================

create or replace function public.enforce_verified_pod_deployment()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.deployment_events d
    where d.id = new.deployment_event_id
      and d.deployment_status = 'verified'
      and d.verified_at is not null
      and d.repository = new.repository
      and d.branch = new.branch
      and d.commit_sha = new.commit_sha
      and d.environment = new.environment
  ) then
    raise exception 'POD requires a matching verified deployment event'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists proof_of_delivery_verified_deployment
  on public.proof_of_deliveries;

create trigger proof_of_delivery_verified_deployment
before insert or update of
  deployment_event_id,
  repository,
  branch,
  commit_sha,
  environment
on public.proof_of_deliveries
for each row
execute function public.enforce_verified_pod_deployment();

-- =========================================================
-- 7. ROW LEVEL SECURITY
-- =========================================================

alter table public.deployment_events enable row level security;
alter table public.proof_of_deliveries enable row level security;
alter table public.delivery_evidence enable row level security;

-- No direct anonymous or authenticated writes.
revoke all on public.deployment_events from anon, authenticated;
revoke all on public.proof_of_deliveries from anon, authenticated;
revoke all on public.delivery_evidence from anon, authenticated;

-- Authenticated users can read authorized POD records only.
grant select on public.proof_of_deliveries to authenticated;

drop policy if exists "clients and admins read authorized PODs"
  on public.proof_of_deliveries;

create policy "clients and admins read authorized PODs"
on public.proof_of_deliveries
for select
to authenticated
using (
  public.is_admin()
  or public.is_client_member(client_id)
);

-- Evidence metadata follows the POD's client authorization.
grant select on public.delivery_evidence to authenticated;

drop policy if exists "clients and admins read authorized delivery evidence"
  on public.delivery_evidence;

create policy "clients and admins read authorized delivery evidence"
on public.delivery_evidence
for select
to authenticated
using (
  exists (
    select 1
    from public.proof_of_deliveries pod
    where pod.id = delivery_evidence.pod_id
      and (
        public.is_admin()
        or public.is_client_member(pod.client_id)
      )
  )
);

-- =========================================================
-- 8. BACKEND SERVICE ROLE PERMISSIONS
-- =========================================================

grant all on public.deployment_events to service_role;
grant all on public.proof_of_deliveries to service_role;
grant all on public.delivery_evidence to service_role;

grant usage, select
on sequence public.pod_reference_seq
to service_role;

-- =========================================================
-- 9. DATABASE DOCUMENTATION
-- =========================================================

comment on table public.deployment_events is
  'Backend-only record of authenticated deployment webhook events.';

comment on table public.proof_of_deliveries is
  'Client-visible delivery records. Deployment verification does not imply client acceptance.';

comment on table public.delivery_evidence is
  'Metadata for evidence files stored in the existing private client-private bucket.';

comment on function public.enforce_pod_project_tenant() is
  'Prevents a Proof of Delivery from referencing a project owned by another client.';

comment on function public.enforce_verified_pod_deployment() is
  'Requires every POD to reference a matching verified deployment event.';

commit;
