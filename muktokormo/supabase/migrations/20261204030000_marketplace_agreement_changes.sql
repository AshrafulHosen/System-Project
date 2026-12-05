begin;

create table public.marketplace_agreement_changes (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete restrict,
  requested_by uuid not null references public.users(id) on delete restrict,
  requester_role text not null check (requester_role in ('client','freelancer')),
  base_version integer not null check (base_version > 0),
  previous_terms jsonb not null,
  proposed_terms jsonb not null,
  status text not null default 'pending' check (status in ('pending','accepted','rejected','withdrawn')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index marketplace_agreement_change_pending
  on public.marketplace_agreement_changes (contract_id) where status = 'pending';
create index marketplace_agreement_change_history on public.marketplace_agreement_changes (contract_id, created_at desc);
alter table public.marketplace_agreement_changes enable row level security;
revoke all on public.marketplace_agreement_changes from anon, authenticated;

create function public.marketplace_agreement_change(
  p_user uuid, p_contract uuid, p_version integer, p_action text,
  p_change uuid, p_scope text, p_deadline date
) returns uuid language plpgsql set search_path = '' as $$
declare
  agreement public.contracts%rowtype;
  amendment public.marketplace_agreement_changes%rowtype;
  client_user uuid;
  worker_user uuid;
  actor_role text;
  recipient uuid;
  recipient_role text;
  result_id uuid;
  proposed jsonb;
  next_status text;
begin
  select * into agreement from public.contracts where id = p_contract for update;
  select user_id into client_user from public.clients where id = agreement.client_id;
  select user_id into worker_user from public.freelancers where id = agreement.freelancer_id;
  case p_user
    when client_user then actor_role := 'client'; recipient := worker_user; recipient_role := 'freelancer';
    when worker_user then actor_role := 'freelancer'; recipient := client_user; recipient_role := 'client';
    else raise exception 'Contract not found' using errcode = 'P0002';
  end case;
  if agreement.agreement_version is null or p_version is distinct from agreement.agreement_version
    or lower(agreement.status) not in ('pending_acceptance','active') then
    raise exception 'Reload the contract to review the current terms' using errcode = '23514';
  end if;
  if p_action = 'request' then
    if p_scope is null or char_length(btrim(p_scope)) not between 20 and 12000
      or (p_deadline is not null and p_deadline < (now() at time zone 'Asia/Dhaka')::date) then
      raise exception 'Provide a scope and a valid expected completion date' using errcode = '23514';
    end if;
    proposed := agreement.agreement_terms || jsonb_build_object('scope', btrim(p_scope), 'deadline', p_deadline);
    if proposed = agreement.agreement_terms then
      raise exception 'Change the scope or expected completion date first' using errcode = '23514';
    end if;
    insert into public.marketplace_agreement_changes
      (contract_id, requested_by, requester_role, base_version, previous_terms, proposed_terms)
    values (agreement.id, p_user, actor_role, p_version, agreement.agreement_terms, proposed) returning id into result_id;
    next_status := 'pending';
  else
    select * into amendment from public.marketplace_agreement_changes
      where id = p_change and contract_id = agreement.id for update;
    if amendment.id is null or amendment.status <> 'pending' or amendment.base_version <> p_version
      or (p_action = 'withdraw' and amendment.requested_by <> p_user)
      or (p_action in ('accept','reject') and amendment.requested_by = p_user) then
      raise exception 'This change request cannot be updated' using errcode = '23514';
    end if;
    result_id := amendment.id;
    next_status := case p_action when 'accept' then 'accepted' when 'reject' then 'rejected'
      when 'withdraw' then 'withdrawn' else null end;
    if next_status is null then raise exception 'Invalid change action' using errcode = '23514'; end if;
    if next_status = 'accepted' then
      if (amendment.proposed_terms ->> 'deadline')::date < (now() at time zone 'Asia/Dhaka')::date then
        raise exception 'The proposed completion date has passed' using errcode = '23514';
      end if;
      update public.contracts set agreement_terms = amendment.proposed_terms, agreement_version = agreement_version + 1,
        client_accepted_at = case when actor_role = 'client' then now() else amendment.created_at end,
        freelancer_accepted_at = case when actor_role = 'freelancer' then now() else amendment.created_at end,
        start_date = case when status = 'pending_acceptance' then now() else start_date end,
        end_date = coalesce((amendment.proposed_terms ->> 'deadline')::date + time '23:59:59', 
          ((now() at time zone 'Asia/Dhaka') + make_interval(days => (agreement.agreement_terms ->> 'deliveryDays')::integer)))
          at time zone 'Asia/Dhaka',
        status = 'active'
      where id = agreement.id;
    end if;
    update public.marketplace_agreement_changes set status = next_status, decided_at = now() where id = result_id;
  end if;
  insert into public.milestone_events (contract_id, actor_user_id, actor_role, event_type, to_status)
  values (agreement.id,p_user,actor_role,'AGREEMENT_CHANGE_' || upper(next_status),next_status);
  perform public.marketplace_notice(recipient,recipient_role,'contract:change:' || result_id || ':' || next_status,
    'Contract change ' || next_status,'Open the contract workspace to review the change.',agreement.id);
  return result_id;
end;
$$;

create function public.marketplace_require_no_pending_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'pending_acceptance' and new.status = 'active'
    and new.agreement_version = old.agreement_version
    and exists (select 1 from public.marketplace_agreement_changes
      where contract_id = old.id and status = 'pending') then
    raise exception 'Resolve the open change request before accepting these terms' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger marketplace_agreement_pending_change before update of status on public.contracts
  for each row execute function public.marketplace_require_no_pending_change();

revoke all on function public.marketplace_agreement_change(uuid,uuid,integer,text,uuid,text,date),
  public.marketplace_require_no_pending_change() from public, anon, authenticated;
grant execute on function public.marketplace_agreement_change(uuid,uuid,integer,text,uuid,text,date) to service_role;

commit;
