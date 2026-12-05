begin;

alter table public.freelancers
  add column experience_level text check (experience_level in ('Entry Level', 'Intermediate', 'Expert')),
  add column portfolio_urls text[] not null default '{}' check (cardinality(portfolio_urls) <= 8);

create function public.marketplace_profile_links_valid(p_urls text[]) returns boolean
language sql immutable set search_path = '' as $$
  select not exists (select 1 from unnest(p_urls) u
    where u is null or char_length(u) > 500 or u !~ '^https?://[^[:space:]]+$');
$$;
alter table public.freelancers add constraint freelancers_portfolio_url_format
  check (public.marketplace_profile_links_valid(portfolio_urls));

create function public.validate_marketplace_questions() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from unnest(new.screening_questions) q
    where q is null or char_length(btrim(q)) not between 1 and 250) then
    raise exception 'Each screening question must contain 1 to 250 characters' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.screening_questions is distinct from old.screening_questions
    and exists (select 1 from public.proposals p where p.project_id = old.id) then
    raise exception 'Screening questions cannot change after an application has been made' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger validate_marketplace_questions before insert or update of screening_questions on public.projects
  for each row execute function public.validate_marketplace_questions();

create policy saved_projects_verified_session on public.saved_projects as restrictive for all to authenticated
  using ((select public.account_access() ->> 'status') = 'active')
  with check ((select public.account_access() ->> 'status') = 'active');

-- Explicit directory columns keep account identifiers and earnings out of discovery results.
create function public.search_marketplace_talent(
  p_query text default '', p_rate text default 'ALL', p_experience text default null,
  p_min_rating numeric default null, p_available boolean default true, p_saved boolean default false,
  p_offset integer default 0, p_limit integer default 13
) returns table (
  id uuid, display_name text, title text, location text, avatar_url text, rating numeric,
  reviews_count integer, hourly_rate numeric, is_nid_verified boolean, skills text[],
  success_rate numeric, bio text, available boolean, experience_level text, portfolio_urls text[]
)
language sql stable set search_path = '' as $$
  with terms as (select lower(btrim(left(coalesce(p_query, ''), 120))) as query)
  select f.id, f.display_name::text, f.title::text, f.location::text, f.avatar_url::text,
    f.rating, f.reviews_count, f.hourly_rate, f.is_nid_verified, f.skills, f.success_rate::numeric,
    f.bio, f.available, f.experience_level, f.portfolio_urls
  from public.freelancers f cross join terms t
  where (not p_available or f.available = true)
    and (p_experience is null or f.experience_level = p_experience)
    and (p_min_rating is null or (f.reviews_count > 0 and f.rating >= p_min_rating))
    and (not p_saved or exists (select 1 from public.saved_talent s where s.freelancer_id = f.id))
    and case p_rate
      when 'UNDER_1000' then f.hourly_rate > 0 and f.hourly_rate < 1000
      when '1000_2500' then f.hourly_rate between 1000 and 2500
      when '2500_PLUS' then f.hourly_rate > 2500
      else true end
    and (t.query = '' or strpos(lower(concat_ws(' ', f.display_name, f.title, f.location,
      array_to_string(f.skills,' '))), t.query) > 0)
  order by case when t.query = '' then 0 when lower(f.display_name) = t.query then 0
      when strpos(lower(concat_ws(' ',f.display_name,f.title)),t.query) > 0 then 1 else 2 end,
    f.rating desc nulls last, f.reviews_count desc nulls last, f.id
  limit least(greatest(coalesce(p_limit,13),1),51)
  offset greatest(coalesce(p_offset,0),0);
$$;
grant select on public.saved_talent to anon;
revoke all on function public.search_marketplace_talent(text,text,text,numeric,boolean,boolean,integer,integer) from public;
grant execute on function public.search_marketplace_talent(text,text,text,numeric,boolean,boolean,integer,integer) to anon, authenticated;

commit;
