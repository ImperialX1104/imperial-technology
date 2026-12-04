-- Imperial Technology initial schema.
-- Run in Supabase SQL Editor using the project owner role.

create extension if not exists pgcrypto;

create type public.app_role as enum ('admin', 'client');
create type public.access_request_status as enum ('pending', 'approved', 'rejected');
create type public.project_status as enum ('planning', 'active', 'on_hold', 'completed', 'archived');
create type public.ticket_status as enum ('open', 'in_progress', 'waiting_on_client', 'resolved', 'closed');
create type public.severity_level as enum ('critical', 'high', 'medium', 'low', 'informational');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  company_name text,
  role public.app_role not null default 'client',
  status text not null default 'active' check (status in ('active','suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.access_requests (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  company_name text not null,
  website text,
  reason text not null,
  status public.access_request_status not null default 'pending',
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  admin_note text,
  created_at timestamptz not null default now(),
  constraint access_requests_email_lower check (email = lower(email))
);
create unique index access_requests_pending_email_idx on public.access_requests(email) where status = 'pending';

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  primary_contact uuid references public.profiles(id),
  company_name text not null,
  email text,
  status text not null default 'active' check (status in ('active','suspended','archived')),
  created_at timestamptz not null default now()
);

create table public.client_members (
  client_id uuid not null references public.clients(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (client_id, user_id)
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null,
  description text not null default '',
  status public.project_status not null default 'planning',
  progress integer not null default 0 check (progress between 0 and 100),
  start_date date,
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  summary text not null,
  description text not null default '',
  category text not null,
  is_published boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.security_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null,
  summary text not null default '',
  report_storage_path text,
  published boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.vulnerabilities (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.security_reports(id) on delete cascade,
  title text not null,
  severity public.severity_level not null,
  status text not null default 'open' check (status in ('open','accepted','remediated','verified')),
  description text not null default '',
  remediation text not null default '',
  created_at timestamptz not null default now()
);

create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  created_by uuid not null references public.profiles(id),
  subject text not null,
  description text not null,
  status public.ticket_status not null default 'open',
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  sender_id uuid not null references public.profiles(id),
  message text not null,
  created_at timestamptz not null default now()
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  invoice_number text not null unique,
  amount numeric(12,2) not null check (amount >= 0),
  currency char(3) not null default 'INR',
  status text not null default 'draft' check (status in ('draft','sent','paid','overdue','void')),
  due_date date,
  created_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles(id),
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index projects_client_id_idx on public.projects(client_id);
create index reports_project_id_idx on public.security_reports(project_id);
create index tickets_client_id_idx on public.support_tickets(client_id);
create index notifications_user_created_idx on public.notifications(user_id, created_at desc);
create index audit_logs_created_idx on public.audit_logs(created_at desc);

-- Profile creation is intentionally not handled by a public trigger. The API creates
-- profiles only after an administrator approves an access request.
alter table public.profiles enable row level security;
alter table public.access_requests enable row level security;
alter table public.clients enable row level security;
alter table public.client_members enable row level security;
alter table public.projects enable row level security;
alter table public.services enable row level security;
alter table public.security_reports enable row level security;
alter table public.vulnerabilities enable row level security;
alter table public.support_tickets enable row level security;
alter table public.ticket_messages enable row level security;
alter table public.invoices enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

create or replace function public.is_admin()
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and p.status = 'active');
$$;

create or replace function public.is_client_member(target_client uuid)
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists(select 1 from public.client_members m join public.profiles p on p.id=m.user_id
    where m.client_id=target_client and m.user_id=auth.uid() and p.status='active');
$$;

create policy "profiles self or admin read" on public.profiles for select to authenticated
using (id = auth.uid() or public.is_admin());
create policy "profiles self update limited by column grants" on public.profiles for update to authenticated
using (id = auth.uid() and role = 'client' and status = 'active')
with check (id = auth.uid() and role = 'client' and status = 'active');

create policy "admin manage access requests" on public.access_requests for all to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "admin manage clients" on public.clients for all to authenticated
using (public.is_admin()) with check (public.is_admin());
create policy "client read own client" on public.clients for select to authenticated
using (public.is_client_member(id));

create policy "admin manage client members" on public.client_members for all to authenticated
using (public.is_admin()) with check (public.is_admin());
create policy "client read own membership" on public.client_members for select to authenticated
using (user_id = auth.uid());

create policy "admin manage projects" on public.projects for all to authenticated
using (public.is_admin()) with check (public.is_admin());
create policy "client read assigned projects" on public.projects for select to authenticated
using (public.is_client_member(client_id));

create policy "public read published services" on public.services for select to anon, authenticated
using (is_published = true or public.is_admin());
create policy "admin manage services" on public.services for all to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "admin manage reports" on public.security_reports for all to authenticated
using (public.is_admin()) with check (public.is_admin());
create policy "client read published reports" on public.security_reports for select to authenticated
using (published = true and exists(select 1 from public.projects p where p.id=project_id and public.is_client_member(p.client_id)));

create policy "admin manage vulnerabilities" on public.vulnerabilities for all to authenticated
using (public.is_admin()) with check (public.is_admin());
create policy "client read vulnerabilities of published reports" on public.vulnerabilities for select to authenticated
using (exists(select 1 from public.security_reports r join public.projects p on p.id=r.project_id
  where r.id=report_id and r.published=true and public.is_client_member(p.client_id)));

create policy "admin manage tickets" on public.support_tickets for all to authenticated
using (public.is_admin()) with check (public.is_admin());
create policy "client read own tickets" on public.support_tickets for select to authenticated
using (public.is_client_member(client_id));
create policy "client create own tickets" on public.support_tickets for insert to authenticated
with check (created_by=auth.uid() and public.is_client_member(client_id));

create policy "admin manage ticket messages" on public.ticket_messages for all to authenticated
using (public.is_admin()) with check (public.is_admin());
create policy "ticket members read messages" on public.ticket_messages for select to authenticated
using (exists(select 1 from public.support_tickets t where t.id=ticket_id and public.is_client_member(t.client_id)));
create policy "ticket members send messages" on public.ticket_messages for insert to authenticated
with check (sender_id=auth.uid() and exists(select 1 from public.support_tickets t where t.id=ticket_id and public.is_client_member(t.client_id)));

create policy "admin manage invoices" on public.invoices for all to authenticated
using (public.is_admin()) with check (public.is_admin());
create policy "client read own invoices" on public.invoices for select to authenticated
using (public.is_client_member(client_id));

create policy "users read own notifications" on public.notifications for select to authenticated
using (user_id=auth.uid() or public.is_admin());
create policy "users update own notifications" on public.notifications for update to authenticated
using (user_id=auth.uid()) with check (user_id=auth.uid());

create policy "admin read audit logs" on public.audit_logs for select to authenticated
using (public.is_admin());
-- No user-facing INSERT/UPDATE/DELETE policy for audit_logs. Server service role writes audit events.

-- Private bucket for client deliverables. Never make this bucket public.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('client-private', 'client-private', false, 15728640,
  array['application/pdf','image/png','image/jpeg','text/plain','application/zip'])
on conflict (id) do nothing;

-- Storage object policies are intentionally restrictive. Use the Express API to authorize
-- access and issue signed URLs after checking client membership.
create policy "no direct client bucket reads" on storage.objects for select to authenticated
using (bucket_id = 'client-private' and public.is_admin());
create policy "admin upload client bucket" on storage.objects for insert to authenticated
with check (bucket_id = 'client-private' and public.is_admin());
create policy "admin delete client bucket" on storage.objects for delete to authenticated
using (bucket_id = 'client-private' and public.is_admin());

-- Public access requests are created through Express using the server-side service role.
-- No anon/authenticated table policy is granted.
