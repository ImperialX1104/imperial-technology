-- Imperial Technology security hardening and tenant isolation.
-- Apply after 001_initial_schema.sql in the Supabase SQL Editor.

-- Tenant membership must only resolve for active users AND active client workspaces.
create or replace function public.is_client_member(target_client uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.client_members m
    join public.profiles p on p.id = m.user_id
    join public.clients c on c.id = m.client_id
    where m.client_id = target_client
      and m.user_id = auth.uid()
      and p.status = 'active'
      and c.status = 'active'
  );
$$;

-- Enforce that a ticket's optional project belongs to the same tenant.
create or replace function public.enforce_ticket_project_tenant()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.project_id is not null and not exists (
    select 1 from public.projects p
    where p.id = new.project_id and p.client_id = new.client_id
  ) then
    raise exception 'Ticket project must belong to the same client workspace' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists support_ticket_project_tenant on public.support_tickets;
create trigger support_ticket_project_tenant
before insert or update of project_id, client_id on public.support_tickets
for each row execute function public.enforce_ticket_project_tenant();

-- Keep audit records append-only for all application roles; service role is used by API.
revoke insert, update, delete, truncate, references, trigger on public.audit_logs from anon, authenticated;

-- Ensure client-facing authenticated users cannot change privilege-bearing profile fields.
revoke update on public.profiles from authenticated;
grant update (full_name, company_name, updated_at) on public.profiles to authenticated;

-- Tighten notification writes: users may only mark their own notifications read.
drop policy if exists "users update own notifications" on public.notifications;
create policy "users mark own notifications read" on public.notifications
for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

-- Additional lookup indexes for tenant-scoped queries.
create index if not exists client_members_user_id_idx on public.client_members(user_id, client_id);
create index if not exists projects_client_created_idx on public.projects(client_id, created_at desc);
create index if not exists tickets_client_created_idx on public.support_tickets(client_id, created_at desc);
create index if not exists reports_project_published_idx on public.security_reports(project_id, published, published_at desc);
create index if not exists vulnerabilities_report_severity_idx on public.vulnerabilities(report_id, severity, status);

-- Do not permit direct anonymous access to application data.
revoke all on public.profiles, public.clients, public.client_members, public.projects,
  public.security_reports, public.vulnerabilities, public.support_tickets,
  public.ticket_messages, public.invoices, public.notifications, public.audit_logs,
  public.access_requests from anon;

-- Ensure suspended client profiles cannot self-modify profile rows through permissive policy.
drop policy if exists "profiles self update limited by column grants" on public.profiles;
create policy "active clients update own basic profile" on public.profiles
for update to authenticated
using (id = auth.uid() and role = 'client' and status = 'active')
with check (id = auth.uid() and role = 'client' and status = 'active');

comment on function public.is_client_member(uuid) is 'Tenant authorization: requires active profile and active client workspace.';

-- Complete approval as one database transaction after Supabase Auth invitation succeeds.
create or replace function public.complete_client_approval(
  p_request_id uuid,
  p_user_id uuid,
  p_admin_id uuid,
  p_admin_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  request_row public.access_requests%rowtype;
  new_client_id uuid;
begin
  if not exists (
    select 1 from public.profiles
    where id = p_admin_id and role = 'admin' and status = 'active'
  ) then
    raise exception 'Administrator authorization failed' using errcode = '42501';
  end if;
  select * into request_row from public.access_requests
  where id = p_request_id and status = 'pending'
  for update;
  if not found then
    raise exception 'Access request is no longer pending' using errcode = '40001';
  end if;
  insert into public.profiles(id, full_name, company_name, role, status)
  values (p_user_id, request_row.full_name, request_row.company_name, 'client', 'active');
  insert into public.clients(name, company_name, primary_contact, email)
  values (request_row.company_name, request_row.company_name, p_user_id, request_row.email)
  returning id into new_client_id;
  insert into public.client_members(client_id, user_id) values (new_client_id, p_user_id);
  update public.access_requests
  set status = 'approved', reviewed_by = p_admin_id,
      reviewed_at = now(), admin_note = coalesce(p_admin_note, '')
  where id = p_request_id;
  return jsonb_build_object('client_id', new_client_id, 'user_id', p_user_id);
end;
$$;
revoke all on function public.complete_client_approval(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.complete_client_approval(uuid, uuid, uuid, text) to service_role;

-- Restrict notification updates to the read marker only.
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Suspended identities must not read membership or notification rows through direct REST access.
drop policy if exists "client read own membership" on public.client_members;
create policy "active client read own membership" on public.client_members
for select to authenticated
using (user_id = auth.uid() and exists (
  select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active'
));
drop policy if exists "users read own notifications" on public.notifications;
create policy "active users read own notifications" on public.notifications
for select to authenticated
using ((user_id = auth.uid() and exists (
  select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active'
)) or public.is_admin());
drop policy if exists "users mark own notifications read" on public.notifications;
create policy "active users mark own notifications read" on public.notifications
for update to authenticated
using (user_id = auth.uid() and exists (
  select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active'
))
with check (user_id = auth.uid() and exists (
  select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active'
));

-- Require Supabase AAL2 for administrator access at the database/RLS boundary too.
create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
     and exists (
       select 1 from public.profiles p
       where p.id = auth.uid() and p.role = 'admin' and p.status = 'active'
     );
$$;
comment on function public.is_admin() is 'Administrator authorization requires active admin profile and Supabase AAL2 MFA.';
