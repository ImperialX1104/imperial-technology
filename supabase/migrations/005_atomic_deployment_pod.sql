begin;

create or replace function public.process_verified_deployment(
  p_github_delivery_id text,
  p_repository text,
  p_branch text,
  p_commit_sha text,
  p_provider text,
  p_provider_deployment_id text,
  p_payload_digest text,
  p_event_created_at timestamptz,
  p_project_id uuid,
  p_summary text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event public.deployment_events%rowtype;
  v_pod public.proof_of_deliveries%rowtype;
  v_client_id uuid;
begin
  if p_branch <> 'staging' then
    raise exception 'Only staging deployments are accepted';
  end if;

  if p_repository = '' or p_commit_sha !~ '^[a-fA-F0-9]{40,64}$' then
    raise exception 'Invalid repository or commit SHA';
  end if;

  select client_id into v_client_id
  from public.projects
  where id = p_project_id;

  if not found then
    raise exception 'Configured project does not exist';
  end if;

  insert into public.deployment_events (
    github_delivery_id, repository, branch, commit_sha,
    environment, deployment_status, provider,
    provider_deployment_id, payload_digest, event_created_at
  )
  values (
    p_github_delivery_id, p_repository, p_branch, lower(p_commit_sha),
    'staging', 'received', p_provider,
    p_provider_deployment_id, p_payload_digest, p_event_created_at
  )
  on conflict (github_delivery_id) do nothing;

  select * into v_event
  from public.deployment_events
  where github_delivery_id = p_github_delivery_id
  for update;

  if v_event.payload_digest <> p_payload_digest then
    raise exception 'Delivery ID was reused with a different payload';
  end if;

  if v_event.deployment_status = 'verified' then
    select * into v_pod
    from public.proof_of_deliveries
    where deployment_event_id = v_event.id;

    if not found then
      raise exception 'Verified deployment has no associated POD';
    end if;

    return jsonb_build_object(
      'duplicate', true,
      'pod_id', v_pod.id,
      'pod_reference', v_pod.reference
    );
  end if;

  if v_event.deployment_status <> 'received' then
    raise exception 'Deployment event is not eligible for verification';
  end if;

  update public.deployment_events
  set deployment_status = 'verified',
      verified_at = now(),
      updated_at = now()
  where id = v_event.id;

  insert into public.proof_of_deliveries (
    project_id, client_id, deployment_event_id,
    environment, repository, branch, commit_sha, summary
  )
  values (
    p_project_id, v_client_id, v_event.id,
    'staging', p_repository, p_branch, lower(p_commit_sha),
    coalesce(nullif(trim(p_summary), ''), 'Verified staging deployment')
  )
  returning * into v_pod;

  return jsonb_build_object(
    'duplicate', false,
    'pod_id', v_pod.id,
    'pod_reference', v_pod.reference
  );
end;
$$;

revoke all on function public.process_verified_deployment(
  text,text,text,text,text,text,text,timestamptz,uuid,text
) from public, anon, authenticated;

grant execute on function public.process_verified_deployment(
  text,text,text,text,text,text,text,timestamptz,uuid,text
) to service_role;

commit;
