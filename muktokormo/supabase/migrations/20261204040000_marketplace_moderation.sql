begin;

alter policy projects_select_public on public.projects using (status not in ('draft', 'archived'));
alter policy projects_select_open_or_own on public.projects using (
  status not in ('draft', 'archived')
  or client_id in (select c.id from public.clients c where c.user_id = auth.uid())
);

create table public.project_moderation_actions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete restrict,
  actor_user_id uuid not null references public.users(id) on delete restrict,
  from_status text not null,
  to_status text not null,
  reason text not null,
  created_at timestamptz not null default now()
);
create index project_moderation_recent on public.project_moderation_actions (project_id, created_at desc);
alter table public.project_moderation_actions enable row level security;
revoke all on public.project_moderation_actions from anon, authenticated;

create function public.marketplace_moderate_project(p_admin uuid, p_project uuid, p_action text, p_reason text)
returns text language plpgsql set search_path = '' as $$
declare
  listing public.projects%rowtype;
  owner_id uuid;
  event_id uuid;
  next_status text;
begin
  if not public.is_admin(p_admin) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 12 and 1000 then
    raise exception 'Provide a reason containing 12 to 1,000 characters' using errcode = '23514';
  end if;
  select * into listing from public.projects where id = p_project for update;
  if listing.id is null then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if p_action = 'archive' and listing.status in ('open','paused','closed') then
    next_status := 'archived';
  elsif p_action = 'restore' and listing.status = 'archived' then
    select from_status into next_status from public.project_moderation_actions
      where project_id = listing.id and to_status = 'archived' order by created_at desc, id desc limit 1;
    if next_status = 'open' and listing.application_deadline < (now() at time zone 'Asia/Dhaka')::date then
      next_status := 'closed';
    end if;
  end if;
  if next_status is null then raise exception 'This listing cannot be moderated in its current state' using errcode = '23514'; end if;
  update public.projects set status = next_status where id = listing.id;
  insert into public.project_moderation_actions (project_id, actor_user_id, from_status, to_status, reason)
  values (listing.id,p_admin,listing.status,next_status,btrim(p_reason)) returning id into event_id;
  select user_id into owner_id from public.clients where id = listing.client_id;
  perform public.marketplace_notice(owner_id,'client','project:moderation:' || event_id,
    case when p_action = 'archive' then 'Project listing archived' else 'Project listing restored' end,
    'A marketplace administrator updated the listing status.');
  return next_status;
end;
$$;

revoke all on function public.marketplace_moderate_project(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.marketplace_moderate_project(uuid,uuid,text,text) to service_role;

commit;
