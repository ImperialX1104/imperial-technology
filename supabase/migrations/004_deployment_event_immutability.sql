begin;

create or replace function public.prevent_verified_deployment_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.deployment_status = 'verified' then
    raise exception 'Verified deployment events are immutable'
      using errcode = '23514';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

drop trigger if exists deployment_event_immutability
on public.deployment_events;

create trigger deployment_event_immutability
before update or delete
on public.deployment_events
for each row
execute function public.prevent_verified_deployment_mutation();

comment on function public.prevent_verified_deployment_mutation() is
  'Prevents modification or deletion of verified deployment events.';

commit;
