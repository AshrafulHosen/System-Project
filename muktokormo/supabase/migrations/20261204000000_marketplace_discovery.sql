begin;

alter table public.projects
  add column visibility text not null default 'public',
  add column application_deadline date,
  add column delivery_deadline date,
  add column additional_requirements text not null default '',
  add constraint projects_visibility_check check (visibility in ('public', 'unlisted')),
  add constraint projects_requirements_length check (char_length(additional_requirements) <= 4000),
  add constraint projects_deadline_order check (
    application_deadline is null or delivery_deadline is null or application_deadline <= delivery_deadline
  );

alter table public.projects drop constraint projects_status_check;
alter table public.projects add constraint projects_status_check check (status in (
  'draft', 'open', 'paused', 'closed', 'in_progress', 'completed', 'cancelled',
  'archived', 'pending_review', 'expired'
));

create index projects_marketplace_idx on public.projects (status, created_at desc, id)
  where visibility = 'public';

create table public.saved_projects (
  freelancer_id uuid not null references public.freelancers(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (freelancer_id, project_id)
);
create index saved_projects_project_idx on public.saved_projects (project_id);
alter table public.saved_projects enable row level security;
grant select, insert, delete on public.saved_projects to authenticated;
create policy saved_projects_read_own on public.saved_projects for select to authenticated
  using (exists (select 1 from public.freelancers f where f.id = freelancer_id and f.user_id = auth.uid()));
create policy saved_projects_delete_own on public.saved_projects for delete to authenticated
  using (exists (select 1 from public.freelancers f where f.id = freelancer_id and f.user_id = auth.uid()));
create policy saved_projects_insert_own on public.saved_projects for insert to authenticated
  with check (
    exists (select 1 from public.freelancers f where f.id = freelancer_id and f.user_id = auth.uid())
    and exists (select 1 from public.projects p where p.id = project_id and p.status <> 'draft')
  );

-- Owners archive work through status changes so proposals and contracts remain traceable.
drop policy if exists projects_delete_own on public.projects;

create function public.validate_marketplace_project() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then return new; end if;
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'open') then
      raise exception 'Projects must start as drafts or published listings' using errcode = '23514';
    end if;
    new.proposals_count := 0;
  else
    if new.client_id is distinct from old.client_id or new.id is distinct from old.id
      or new.proposals_count is distinct from old.proposals_count then
      raise exception 'Project ownership and proposal counts are managed by the platform' using errcode = '42501';
    end if;
    if new.status is distinct from old.status and not (
      (old.status = 'draft' and new.status in ('open', 'cancelled'))
      or (old.status = 'open' and new.status in ('paused', 'closed', 'cancelled'))
      or (old.status = 'paused' and new.status in ('open', 'closed', 'cancelled'))
    ) then
      raise exception 'This project cannot move to the requested status' using errcode = '23514';
    end if;
    if old.status not in ('draft', 'open', 'paused') and new is distinct from old then
      raise exception 'This project can no longer be edited' using errcode = '23514';
    end if;
    if new.title is not distinct from old.title
       and new.description is not distinct from old.description
       and new.budget_min is not distinct from old.budget_min
       and new.budget_max is not distinct from old.budget_max
       and new.budget_bdt is not distinct from old.budget_bdt
       and new.skills_required is not distinct from old.skills_required
       and new.application_deadline is not distinct from old.application_deadline
       and new.delivery_deadline is not distinct from old.delivery_deadline
       and (new.status <> 'open' or old.status = 'open') then
      return new;
    end if;
  end if;
  if char_length(btrim(new.title)) not between 8 and 255
    or char_length(btrim(new.description)) not between 20 and 50000
    or cardinality(new.skills_required) not between 1 and 25
    or coalesce(new.budget_min, 0) <= 0 or coalesce(new.budget_max, 0) < new.budget_min then
    raise exception 'Provide a title, description, skills, and valid fixed-price budget range' using errcode = '23514';
  end if;
  if new.status = 'open' and new.application_deadline < (now() at time zone 'Asia/Dhaka')::date then
    raise exception 'The application deadline has already passed' using errcode = '23514';
  end if;
  new.budget_bdt := new.budget_max;
  return new;
end;
$$;
create trigger validate_marketplace_project before insert or update on public.projects
  for each row execute function public.validate_marketplace_project();

create function public.search_marketplace_projects(
  p_query text default '', p_category text default null, p_skill text default null,
  p_budget_min numeric default null, p_budget_max numeric default null,
  p_experience text default null, p_type text default null, p_status text default 'open',
  p_sort text default 'newest', p_saved boolean default false,
  p_offset integer default 0, p_limit integer default 13
) returns setof public.projects
language sql stable set search_path = '' as $$
  with terms as (
    select lower(btrim(left(coalesce(p_query,''), 120))) as q,
           lower(btrim(left(coalesce(p_skill,''), 70))) as skill
  )
  select p.* from public.projects p cross join terms t
  where (
    (p_saved and exists (select 1 from public.saved_projects s where s.project_id = p.id))
    or (not p_saved and p.visibility = 'public')
  )
  and case p_status
    when 'closed' then p.status in ('completed', 'closed', 'expired')
      or (p.status = 'open' and p.application_deadline < (now() at time zone 'Asia/Dhaka')::date)
    when 'all' then p_saved and p.status <> 'draft'
    else p.status = 'open' and (p.application_deadline is null
      or p.application_deadline >= (now() at time zone 'Asia/Dhaka')::date)
  end
  and (p_category is null or p.category = p_category)
  and (p_experience is null or p.experience_level = p_experience)
  and (p_type is null or p.job_type = p_type)
  and (p_budget_min is null or coalesce(p.budget_max, p.budget_bdt, 0) >= p_budget_min)
  and (p_budget_max is null or coalesce(p.budget_min, p.budget_bdt, 0) <= p_budget_max)
  and (t.skill = '' or exists (
    select 1 from unnest(p.skills_required) s where strpos(lower(s), t.skill) > 0
  ))
  and (t.q = '' or strpos(lower(concat_ws(' ', p.title, p.title_bn, p.description,
    p.description_bn, array_to_string(p.skills_required, ' '))), t.q) > 0)
  order by
    case when p_sort = 'relevance' and t.q <> '' then
      case when lower(p.title) = t.q then 0 when strpos(lower(p.title), t.q) > 0 then 1
        when strpos(lower(array_to_string(p.skills_required, ' ')), t.q) > 0 then 2 else 3 end end,
    case when p_sort = 'budget_high' then coalesce(p.budget_max, p.budget_bdt, 0) end desc,
    case when p_sort = 'budget_low' then coalesce(p.budget_min, p.budget_bdt, 0) end,
    case when p_sort = 'fewest_bids' then p.proposals_count end,
    p.created_at desc, p.id
  offset least(100000, greatest(0, coalesce(p_offset, 0)))
  limit least(51, greatest(1, coalesce(p_limit, 13)));
$$;
revoke all on function public.search_marketplace_projects(text,text,text,numeric,numeric,text,text,text,text,boolean,integer,integer) from public;
grant execute on function public.search_marketplace_projects(text,text,text,numeric,numeric,text,text,text,text,boolean,integer,integer) to anon, authenticated;
grant select on public.saved_projects to anon;

commit;
