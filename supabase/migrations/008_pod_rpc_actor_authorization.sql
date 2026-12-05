
begin;

-- =========================================================
-- 1. CLIENT POD DECISION: VERIFY ACTOR AND MEMBERSHIP
-- =========================================================

create or replace function public.process_client_pod_decision(
  p_pod_id uuid,
  p_actor_id uuid,
  p_client_ids uuid[],
  p_decision text,
  p_feedback text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pod public.proof_of_deliveries%rowtype;
  v_now timestamptz := now();
  v_action text;
  v_metadata jsonb := '{}'::jsonb;
begin
  if p_pod_id is null or p_actor_id is null then
    raise exception 'POD not found'
      using errcode = 'P0002';
  end if;

  -- The actor must be an active client account.
  if not exists (
    select 1
    from public.profiles
    where id = p_actor_id
      and role = 'client'
      and status = 'active'
  ) then
    raise exception 'POD not found'
      using errcode = 'P0002';
  end if;

  if p_decision is null
     or p_decision not in ('accepted', 'changes_requested') then
    raise exception 'Invalid POD decision'
      using errcode = '22023';
  end if;

  if p_decision = 'changes_requested'
     and (
       p_feedback is null
       or length(trim(p_feedback)) < 10
       or length(trim(p_feedback)) > 3000
     ) then
    raise exception 'Invalid change request feedback'
      using errcode = '22023';
  end if;

  select *
  into v_pod
  from public.proof_of_deliveries
  where id = p_pod_id
  for update;

  if not found then
    raise exception 'POD not found'
      using errcode = 'P0002';
  end if;

  -- Verify actual membership. Never trust p_client_ids.
  if not exists (
    select 1
    from public.client_members cm
    join public.clients c
      on c.id = cm.client_id
    where cm.user_id = p_actor_id
      and cm.client_id = v_pod.client_id
      and c.status = 'active'
  ) then
    raise exception 'POD not found'
      using errcode = 'P0002';
  end if;

  if v_pod.delivery_status = 'accepted' then
    raise exception 'This delivery has already been accepted'
      using errcode = '55000';
  end if;

  if v_pod.delivery_status not in (
    'awaiting_client_acceptance',
    'changes_requested'
  ) then
    raise exception 'POD is not eligible for a client decision'
      using errcode = '55000';
  end if;

  if p_decision = 'accepted' then
    update public.proof_of_deliveries
    set delivery_status = 'accepted',
        accepted_by = p_actor_id,
        accepted_at = v_now,
        changes_requested_by = null,
        changes_requested_at = null,
        client_feedback = null,
        updated_at = v_now
    where id = v_pod.id
    returning * into v_pod;

    v_action := 'pod.client_accepted';
  else
    update public.proof_of_deliveries
    set delivery_status = 'changes_requested',
        accepted_by = null,
        accepted_at = null,
        changes_requested_by = p_actor_id,
        changes_requested_at = v_now,
        client_feedback = trim(p_feedback),
        updated_at = v_now
    where id = v_pod.id
    returning * into v_pod;

    v_action := 'pod.changes_requested';

    v_metadata := jsonb_build_object(
      'feedback',
      trim(p_feedback)
    );
  end if;

  insert into public.audit_logs (
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata
  )
  values (
    p_actor_id,
    v_action,
    'proof_of_delivery',
    v_pod.id,
    jsonb_build_object(
      'reference',
      v_pod.reference,
      'environment',
      v_pod.environment
    ) || v_metadata
  );

  return jsonb_build_object('pod', to_jsonb(v_pod));
end;
$$;


-- =========================================================
-- 2. EVIDENCE REGISTRATION: VERIFY ACTIVE ADMIN ACTOR
-- =========================================================

create or replace function public.register_pod_evidence(
  p_pod_id uuid,
  p_actor_id uuid,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_file_size_bytes bigint,
  p_sha256 text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pod public.proof_of_deliveries%rowtype;
  v_intent public.delivery_evidence_upload_intents%rowtype;
  v_evidence public.delivery_evidence%rowtype;
  v_expected_prefix text;
begin
  if p_pod_id is null
     or p_actor_id is null
     or p_storage_path is null
     or p_file_name is null
     or p_mime_type is null
     or p_file_size_bytes is null
     or p_sha256 is null then
    raise exception 'Missing evidence registration details'
      using errcode = '22023';
  end if;

  -- Evidence attachment is an administrator-only operation.
  if not exists (
    select 1
    from public.profiles
    where id = p_actor_id
      and role = 'admin'
      and status = 'active'
  ) then
    raise exception 'Evidence registration not authorized'
      using errcode = '42501';
  end if;

  if p_sha256 !~ '^[a-fA-F0-9]{64}$' then
    raise exception 'Invalid evidence hash'
      using errcode = '22023';
  end if;

  if p_file_size_bytes < 1
     or p_file_size_bytes > 15728640 then
    raise exception 'Invalid evidence file size'
      using errcode = '22023';
  end if;

  select *
  into v_pod
  from public.proof_of_deliveries
  where id = p_pod_id;

  if not found then
    raise exception 'POD not found'
      using errcode = 'P0002';
  end if;

  v_expected_prefix :=
    v_pod.client_id::text || '/' ||
    v_pod.project_id::text || '/' ||
    v_pod.id::text || '/';

  if left(p_storage_path, length(v_expected_prefix))
     <> v_expected_prefix then
    raise exception 'Evidence path does not belong to this POD'
      using errcode = '22023';
  end if;

  select *
  into v_intent
  from public.delivery_evidence_upload_intents
  where pod_id = p_pod_id
    and storage_path = p_storage_path
    and created_by = p_actor_id
    and used_at is null
    and expires_at > now()
  for update;

  if not found then
    raise exception 'Upload authorization is missing, expired or already used'
      using errcode = 'P0002';
  end if;

  if v_intent.expected_file_name <> p_file_name
     or v_intent.expected_mime_type <> p_mime_type
     or v_intent.expected_file_size_bytes <> p_file_size_bytes then
    raise exception 'Evidence does not match its upload authorization'
      using errcode = '22023';
  end if;

  update public.delivery_evidence_upload_intents
  set used_at = now()
  where id = v_intent.id;

  insert into public.delivery_evidence (
    pod_id,
    bucket_id,
    storage_path,
    file_name,
    mime_type,
    file_size_bytes,
    sha256
  )
  values (
    v_pod.id,
    'client-private',
    p_storage_path,
    v_intent.expected_file_name,
    v_intent.expected_mime_type,
    p_file_size_bytes,
    lower(p_sha256)
  )
  returning * into v_evidence;

  insert into public.audit_logs (
    actor_id,
    action,
    entity_type,
    entity_id,
    metadata
  )
  values (
    p_actor_id,
    'pod.evidence_attached',
    'proof_of_delivery',
    v_pod.id,
    jsonb_build_object(
      'reference', v_pod.reference,
      'environment', v_pod.environment,
      'evidence_id', v_evidence.id,
      'file_name', v_evidence.file_name,
      'mime_type', v_evidence.mime_type,
      'file_size_bytes', v_evidence.file_size_bytes,
      'sha256', lower(p_sha256)
    )
  );

  return jsonb_build_object(
    'evidence',
    jsonb_build_object(
      'id', v_evidence.id,
      'pod_id', v_evidence.pod_id,
      'file_name', v_evidence.file_name,
      'mime_type', v_evidence.mime_type,
      'file_size_bytes', v_evidence.file_size_bytes,
      'sha256', v_evidence.sha256,
      'created_at', v_evidence.created_at
    )
  );
end;
$$;


-- =========================================================
-- 3. KEEP RPC EXECUTION SERVICE-ROLE ONLY
-- =========================================================

revoke all on function public.process_client_pod_decision(
  uuid, uuid, uuid[], text, text
) from public, anon, authenticated;

revoke all on function public.register_pod_evidence(
  uuid, uuid, text, text, text, bigint, text
) from public, anon, authenticated;

grant execute on function public.process_client_pod_decision(
  uuid, uuid, uuid[], text, text
) to service_role;

grant execute on function public.register_pod_evidence(
  uuid, uuid, text, text, text, bigint, text
) to service_role;

comment on function public.process_client_pod_decision(
  uuid, uuid, uuid[], text, text
) is
  'Atomically applies a client POD decision after independently validating active profile and client membership, then writes its audit record.';

comment on function public.register_pod_evidence(
  uuid, uuid, text, text, text, bigint, text
) is
  'Atomically registers POD evidence after independently validating an active administrator and upload intent, then writes its audit record.';

commit;
