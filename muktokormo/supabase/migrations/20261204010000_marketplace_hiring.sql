begin;

alter table public.proposals add column relevant_skills text[] not null default '{}';
alter table public.proposals drop constraint proposals_status_check;
alter table public.proposals add constraint proposals_status_check check (
  status in ('pending', 'shortlisted', 'accepted', 'rejected', 'withdrawn', 'expired')
);
alter table public.projects add column screening_questions text[] not null default '{}'
  check (cardinality(screening_questions) <= 5);
alter table public.proposals add column screening_answers text[] not null default '{}'
  check (cardinality(screening_answers) <= 5);

alter table public.contracts
  add column agreement_terms jsonb,
  add column agreement_version integer,
  add column client_accepted_at timestamptz,
  add column freelancer_accepted_at timestamptz;
alter table public.contracts drop constraint contracts_status_check;
alter table public.contracts add constraint contracts_status_check check (lower(status) in (
  'active', 'completed', 'disputed', 'terminated', 'pending_acceptance'
));

drop policy if exists proposals_insert_own on public.proposals;
drop policy if exists proposals_update_parties on public.proposals;
drop policy if exists proposals_delete_own on public.proposals;
drop policy if exists proposal_milestones_write_own on public.proposal_milestones;
drop policy if exists contracts_insert_parties on public.contracts;
drop policy if exists contracts_update_parties on public.contracts;

create function public.marketplace_notice(p_user uuid, p_role text, p_key text, p_title text,
  p_message text, p_contract uuid default null)
returns void language sql security invoker set search_path = '' as $$
  insert into public.notifications (user_id, role_target, event_key, title, message, contract_id)
  values (p_user, p_role, p_key, p_title, p_message, p_contract)
  on conflict (user_id, event_key) do nothing;
$$;

create function public.marketplace_write_proposal(
  p_user uuid, p_project uuid, p_proposal uuid, p_bid numeric, p_delivery integer, p_cover text,
  p_mode text, p_milestones jsonb, p_links text[], p_skills text[], p_answers text[]
) returns uuid language plpgsql set search_path = '' as $$
declare
  worker public.freelancers%rowtype;
  project public.projects%rowtype;
  proposal public.proposals%rowtype;
  owner_id uuid;
  result_id uuid;
  total numeric;
  item jsonb;
begin
  select * into worker from public.freelancers where user_id = p_user;
  select * into project from public.projects where id = p_project for update;
  if worker.id is null or project.id is null then
    raise exception 'Project or freelancer profile not found' using errcode = 'P0002';
  end if;
  select user_id into owner_id from public.clients where id = project.client_id;
  if owner_id = p_user then
    raise exception 'You cannot submit a proposal to your own project' using errcode = '42501';
  end if;
  if project.status <> 'open' or project.application_deadline < (now() at time zone 'Asia/Dhaka')::date then
    raise exception 'This project is closed to proposals' using errcode = '23514';
  end if;
  if p_proposal is not null then
    select * into proposal from public.proposals where id = p_proposal and project_id = p_project for update;
    if proposal.id is null or proposal.freelancer_id <> worker.id then
      raise exception 'Proposal not found' using errcode = 'P0002';
    end if;
    if proposal.status <> 'pending' then
      raise exception 'Only pending proposals can be edited' using errcode = '23514';
    end if;
  end if;
  if p_bid is null or p_bid < 10 or p_bid > 9999999999.99 or round(p_bid,2) <> p_bid
    or p_delivery is null or p_delivery not between 1 and 730
    or p_cover is null or char_length(btrim(p_cover)) not between 20 and 6000
    or p_mode is null or p_mode not in ('PROJECT','MILESTONES')
    or cardinality(p_links) > 5 or cardinality(p_skills) > 12
    or coalesce(cardinality(p_answers), 0) <> cardinality(project.screening_questions)
    or exists (select 1 from unnest(p_links) l where l is null or char_length(l) > 500 or l !~ '^https?://[^[:space:]]+$')
    or exists (select 1 from unnest(p_skills) s where s is null or char_length(btrim(s)) not between 1 and 70)
    or exists (select 1 from unnest(p_answers) a where a is null or char_length(btrim(a)) not between 1 and 1000)
  then
    raise exception 'Check your proposal amount, delivery estimate, cover letter, links and answers' using errcode = '23514';
  end if;
  if p_mode = 'MILESTONES' then
    if jsonb_typeof(p_milestones) is distinct from 'array' then
      raise exception 'Provide the proposed milestones' using errcode = '23514';
    end if;
    if jsonb_array_length(p_milestones) not between 1 and 20 then
      raise exception 'Provide between 1 and 20 milestones' using errcode = '23514';
    end if;
    total := 0;
    for item in select value from jsonb_array_elements(p_milestones) loop
      if char_length(btrim(coalesce(item->>'title', ''))) not between 3 and 160
        or (item->>'amountBdt') is null or (item->>'amountBdt')::numeric < 10
        or round((item->>'amountBdt')::numeric,2) <> (item->>'amountBdt')::numeric
        or (item->>'deliveryDays') is null or (item->>'deliveryDays')::integer not between 1 and 730
      then
        raise exception 'Each milestone needs a title, positive amount and delivery estimate' using errcode = '23514';
      end if;
      total := total + (item->>'amountBdt')::numeric;
    end loop;
    if total <> p_bid then
      raise exception 'Milestones must total the proposal amount' using errcode = '23514';
    end if;
  end if;

  if p_proposal is null then
    insert into public.proposals (project_id, freelancer_id, bid_amount, cover_letter, delivery_days, bidding_type,
      platform_fee, net_earned, portfolio_links, relevant_skills, screening_answers)
    values (project.id, worker.id, p_bid, btrim(p_cover), p_delivery, p_mode,
      round(p_bid * .07,2), p_bid - round(p_bid * .07,2),
      coalesce(p_links,'{}'), coalesce(p_skills,'{}'), coalesce(p_answers,'{}')) returning id into result_id;
    perform public.marketplace_notice(owner_id,'client','proposal:new:' || result_id,'New proposal',
      'A freelancer submitted a proposal for your project.');
  else
    result_id := proposal.id;
    update public.proposals set bid_amount = p_bid, cover_letter = btrim(p_cover), delivery_days = p_delivery,
      bidding_type = p_mode, platform_fee = round(p_bid * .07,2), net_earned = p_bid - round(p_bid * .07,2),
      portfolio_links = coalesce(p_links,'{}'), relevant_skills = coalesce(p_skills,'{}'),
      screening_answers = coalesce(p_answers,'{}'), updated_at = now()
    where id = result_id;
    delete from public.proposal_milestones where proposal_id = result_id;
  end if;
  if p_mode = 'MILESTONES' then
    insert into public.proposal_milestones (proposal_id, sort_order, title, amount_bdt, delivery_days)
    select result_id, sequence::integer, btrim(value->>'title'), (value->>'amountBdt')::numeric,
      (value->>'deliveryDays')::integer
    from jsonb_array_elements(p_milestones) with ordinality as a(value, sequence);
  end if;
  return result_id;
end;
$$;

create function public.marketplace_worker_eligible(p_worker uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u where u.id = p_worker and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until <= now()));
$$;

create function public.marketplace_proposal_action(p_user uuid, p_proposal uuid, p_action text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  project public.projects%rowtype;
  candidate public.proposals%rowtype;
  owner_id uuid;
  worker_id uuid;
  contract_id uuid;
  mode text;
  next_status text;
  competitor record;
begin
  select j.* into project from public.projects j join public.proposals p on p.project_id = j.id
    where p.id = p_proposal for update of j;
  select * into candidate from public.proposals where id = p_proposal for update;
  select user_id into owner_id from public.clients where id = project.client_id;
  select user_id into worker_id from public.freelancers where id = candidate.freelancer_id;
  if project.id is null or worker_id is null
    or (case when p_action = 'withdraw' then worker_id else owner_id end) is distinct from p_user then
    raise exception 'Proposal not found' using errcode = 'P0002';
  end if;
  if p_action = 'accept' and candidate.status = 'accepted' then
    select id into contract_id from public.contracts where proposal_id = candidate.id;
    if contract_id is not null then
      return jsonb_build_object('status','accepted','contractId',contract_id);
    end if;
  elsif candidate.status not in ('pending','shortlisted') then
    raise exception 'This proposal is already closed' using errcode = '23514';
  end if;

  if p_action = 'accept' then
    if project.status not in ('open','paused','in_progress') then
      raise exception 'This project cannot be awarded' using errcode = '23514';
    end if;
    if worker_id = owner_id or not public.marketplace_worker_eligible(worker_id) then
      raise exception 'This freelancer is not eligible for hiring' using errcode = '23514';
    end if;
    if exists (select 1 from public.contracts c where c.project_id = project.id
      and lower(c.status) <> 'terminated') then
      raise exception 'This project already has a contract' using errcode = '23505';
    end if;
    if exists (select 1 from public.proposals p where p.project_id = project.id
        and p.id <> candidate.id and p.status = 'accepted') then
      raise exception 'Another proposal has already been accepted' using errcode = '23505';
    end if;

    mode := case when project.job_type = 'Milestone Based' or candidate.bidding_type = 'MILESTONES'
      then 'MILESTONE' else 'SINGLE' end;
    update public.proposals set status = 'accepted', updated_at = now() where id = candidate.id;
    insert into public.contracts (proposal_id, project_id, client_id, freelancer_id, total_amount, platform_fee_pct,
      billing_mode, milestone_plan_status, status, end_date, agreement_terms, agreement_version, client_accepted_at)
    values (candidate.id, project.id, project.client_id, candidate.freelancer_id, candidate.bid_amount, 7,
      mode, case when mode = 'MILESTONE' then 'DRAFT' else 'NONE' end, 'pending_acceptance',
      case when project.delivery_deadline >= (now() at time zone 'Asia/Dhaka')::date
        then (project.delivery_deadline + time '23:59:59') at time zone 'Asia/Dhaka' else null end,
      jsonb_build_object(
        'title', project.title, 'scope', project.description, 'requirements', project.additional_requirements,
        'proposal', candidate.cover_letter, 'budgetBdt', candidate.bid_amount, 'billingMode', mode,
        'deliveryDays', coalesce(candidate.delivery_days, project.timeline_days, 14),
        'deadline', project.delivery_deadline,
        'milestones', coalesce((select jsonb_agg(jsonb_build_object('title', m.title, 'amountBdt', m.amount_bdt,
          'deliveryDays', m.delivery_days) order by m.sort_order) from public.proposal_milestones m where m.proposal_id = candidate.id),'[]')
      ), 1, now()) returning id into contract_id;
    update public.projects set status = 'in_progress' where id = project.id;
    for competitor in
      with rejected as (
        update public.proposals set status = 'rejected', updated_at = now()
        where project_id = project.id and id <> candidate.id and status in ('pending','shortlisted')
        returning id, freelancer_id
      ) select r.id, f.user_id from rejected r join public.freelancers f on f.id = r.freelancer_id
    loop
      perform public.marketplace_notice(competitor.user_id,'freelancer','proposal:rejected:' || competitor.id,
        'Project awarded','This project was awarded to another freelancer.');
    end loop;
    insert into public.milestone_events (contract_id, actor_user_id, actor_role, event_type, to_status)
    values (contract_id, p_user, 'client', 'CONTRACT_CREATED', 'pending_acceptance');
    perform public.marketplace_notice(worker_id,'freelancer','contract:invited:' || contract_id,'Contract invitation',
      'Your proposal was selected. Review the terms in the contract workspace.',contract_id);
    perform public.marketplace_notice(owner_id,'client','contract:created:' || contract_id,'Contract created',
      'The contract is awaiting acceptance by the freelancer.',contract_id);
    return jsonb_build_object('status','accepted','contractId',contract_id);
  end if;

  next_status := case p_action when 'shortlist' then 'shortlisted' when 'unshortlist' then 'pending'
    when 'reject' then 'rejected' when 'withdraw' then 'withdrawn' else null end;
  if next_status is null
    or (p_action = 'shortlist' and candidate.status <> 'pending')
    or (p_action = 'unshortlist' and candidate.status <> 'shortlisted') then
    raise exception 'This proposal action is unavailable' using errcode = '23514';
  end if;
  update public.proposals set status = next_status, updated_at = now() where id = candidate.id;
  if p_action in ('shortlist','reject') then
    perform public.marketplace_notice(worker_id,'freelancer','proposal:' || next_status || ':' || candidate.id,
      'Proposal ' || next_status,'Open your dashboard for the latest proposal status.');
  elsif p_action = 'withdraw' then
    perform public.marketplace_notice(owner_id,'client','proposal:withdrawn:' || candidate.id,
      'Proposal withdrawn','A freelancer withdrew their proposal.');
  end if;
  return jsonb_build_object('status',next_status);
end;
$$;

create function public.marketplace_confirm_contract(p_user uuid, p_contract uuid, p_version integer)
returns void language plpgsql set search_path = '' as $$
declare
  agreement public.contracts%rowtype;
  worker_id uuid;
  owner_id uuid;
begin
  select * into agreement from public.contracts where id = p_contract for update;
  select user_id into worker_id from public.freelancers where id = agreement.freelancer_id;
  select user_id into owner_id from public.clients where id = agreement.client_id;
  if agreement.id is null or worker_id is distinct from p_user then
    raise exception 'Contract not found' using errcode = 'P0002';
  end if;
  if agreement.agreement_version is null or agreement.agreement_version is distinct from p_version then
    raise exception 'The contract terms changed. Reload and review the current version' using errcode = '23514';
  end if;
  if agreement.freelancer_accepted_at is not null then return; end if;
  if agreement.status <> 'pending_acceptance' or agreement.client_accepted_at is null then
    raise exception 'This contract cannot be accepted' using errcode = '23514';
  end if;
  update public.contracts set status = 'active', freelancer_accepted_at = now(), start_date = now(),
    end_date = greatest(now(), coalesce(agreement.end_date,
      now() + make_interval(days => (agreement.agreement_terms->>'deliveryDays')::integer)))
  where id = agreement.id;
  insert into public.milestone_events (contract_id, actor_user_id, actor_role, event_type, from_status, to_status)
  values (agreement.id,p_user,'freelancer','CONTRACT_ACCEPTED','pending_acceptance','active');
  perform public.marketplace_notice(owner_id,'client','contract:accepted:' || agreement.id,'Contract accepted',
    'The freelancer accepted the contract terms.',agreement.id);
  perform public.marketplace_notice(worker_id,'freelancer','contract:accepted:' || agreement.id,'Contract active',
    'Both parties have agreed to the contract terms.',agreement.id);
end;
$$;

create function public.marketplace_sync_completion() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  client_user uuid;
  freelancer_user uuid;
begin
  if lower(new.status) = 'completed' and lower(old.status) <> 'completed' then
    update public.projects set status = 'completed'
    where id = new.project_id and status = 'in_progress'
      and not exists (select 1 from public.contracts c where c.project_id = new.project_id and c.id <> new.id
        and lower(c.status) in ('active','disputed','pending_acceptance'));
    insert into public.milestone_events (contract_id, actor_role, event_type, from_status, to_status)
    values (new.id, 'system', 'CONTRACT_COMPLETED', old.status, new.status);
    select user_id into client_user from public.clients where id = new.client_id;
    select user_id into freelancer_user from public.freelancers where id = new.freelancer_id;
    if client_user is not null then
      perform public.marketplace_notice(client_user,'client','contract:completed:' || new.id,
        'Contract completed','Open the contract workspace to review completed work.',new.id);
    end if;
    if freelancer_user is not null then
      perform public.marketplace_notice(freelancer_user,'freelancer','contract:completed:' || new.id,
        'Contract completed','Open the contract workspace to review completed work.',new.id);
    end if;
  end if;
  return null;
end;
$$;
create trigger marketplace_sync_completion after update of status on public.contracts
  for each row execute function public.marketplace_sync_completion();

revoke all on function public.marketplace_notice(uuid,text,text,text,text,uuid),
  public.marketplace_worker_eligible(uuid),
  public.marketplace_write_proposal(uuid,uuid,uuid,numeric,integer,text,text,jsonb,text[],text[],text[]),
  public.marketplace_proposal_action(uuid,uuid,text), public.marketplace_confirm_contract(uuid,uuid,integer),
  public.marketplace_sync_completion() from public, anon, authenticated;
grant execute on function public.marketplace_notice(uuid,text,text,text,text,uuid),
  public.marketplace_worker_eligible(uuid),
  public.marketplace_write_proposal(uuid,uuid,uuid,numeric,integer,text,text,jsonb,text[],text[],text[]),
  public.marketplace_proposal_action(uuid,uuid,text), public.marketplace_confirm_contract(uuid,uuid,integer)
  to service_role;

commit;
