-- Run on the local Supabase database. Fixtures are rolled back.
begin;

do $$
<<marketplace_workflow>>
declare
  client_user uuid := gen_random_uuid();
  selected_user uuid := gen_random_uuid();
  other_user uuid := gen_random_uuid();
  admin_user uuid := gen_random_uuid();
  client_profile uuid;
  selected_profile uuid;
  project_id uuid;
  selected_bid uuid;
  other_bid uuid;
  contract_id uuid;
  change_id uuid;
  first_award jsonb;
  plan jsonb := '[{"title":"First delivery","amountBdt":300,"deliveryDays":7}]';
begin
  insert into auth.users (id,email,aud,role,email_confirmed_at) values
    (client_user,client_user || '@test.local','authenticated','authenticated',now()),
    (selected_user,selected_user || '@test.local','authenticated','authenticated',now()),
    (other_user,other_user || '@test.local','authenticated','authenticated',now()),
    (admin_user,admin_user || '@test.local','authenticated','authenticated',now());
  insert into public.clients (user_id) values (client_user) returning id into client_profile;
  insert into public.freelancers (user_id) values (selected_user) returning id into selected_profile;
  insert into public.freelancers (user_id) values (other_user);
  insert into public.admins (user_id) values (admin_user);
  insert into public.projects (client_id,title,description,status,job_type,visibility,screening_questions)
    values (client_profile,'Marketplace test scope','Create the fixture workflow for the marketplace.','open',
      'Milestone Based','public',array['How will you deliver?']) returning id into project_id;

  assert not has_function_privilege('authenticated','public.marketplace_proposal_action(uuid,uuid,text)','execute');
  assert has_function_privilege('service_role','public.marketplace_confirm_contract(uuid,uuid,integer)','execute');
  execute 'set local role service_role';
  begin
    perform public.marketplace_moderate_project(other_user,project_id,'archive','Testing project moderation.');
    raise exception 'A marketplace user cannot moderate projects';
  exception when insufficient_privilege then null;
  end;
  assert public.marketplace_moderate_project(admin_user,project_id,'archive','Testing project moderation.') = 'archived';
  assert not exists (select 1 from public.search_marketplace_projects(p_query => 'marketplace test scope') p where p.id = project_id);
  assert public.marketplace_moderate_project(admin_user,project_id,'restore','Restore the moderated test project.') = 'open';
  assert (select count(*) = 2 from public.project_moderation_actions a where a.project_id = marketplace_workflow.project_id);
  assert exists (select 1 from public.search_marketplace_projects(p_query => 'marketplace test scope') p where p.id = project_id);
  begin
    perform public.marketplace_write_proposal(selected_user,project_id,null,350,7,'This is a complete test proposal.',
      'MILESTONES',plan,'{}','{}',array['A test answer']);
    raise exception 'A milestone amount mismatch should fail';
  exception when check_violation then null;
  end;
  assert not exists (select 1 from public.proposals p where p.project_id = marketplace_workflow.project_id);

  selected_bid := public.marketplace_write_proposal(selected_user,project_id,null,300,7,'I will deliver the first milestone.',
    'MILESTONES',plan,'{}',array['TypeScript'],array['Automated tests']);
  assert (select platform_fee = 21 and net_earned = 279 from public.proposals where id = selected_bid);
  assert (select count(*) = 1 from public.proposal_milestones where proposal_id = selected_bid);
  assert (select proposals_count = 1 from public.projects where id = project_id);
  perform public.marketplace_write_proposal(selected_user,project_id,selected_bid,350,8,'The revised proposal uses a fixed amount.',
    'PROJECT','[]','{}','{}',array['Updated answer']);
  assert not exists (select 1 from public.proposal_milestones where proposal_id = selected_bid);

  other_bid := public.marketplace_write_proposal(other_user,project_id,null,400,10,'I can deliver this test project.',
    'PROJECT','[]','{}','{}',array['Test answer']);
  begin
    perform public.marketplace_proposal_action(other_user,selected_bid,'accept');
    raise exception 'An outsider must not award this project';
  exception when no_data_found then null;
  end;
  perform public.marketplace_proposal_action(client_user,selected_bid,'shortlist');
  first_award := public.marketplace_proposal_action(client_user,selected_bid,'accept');
  contract_id := (first_award ->> 'contractId')::uuid;
  assert first_award = public.marketplace_proposal_action(client_user,selected_bid,'accept');
  assert (select status = 'rejected' from public.proposals where id = other_bid);
  assert (select status = 'in_progress' from public.projects where id = project_id);
  assert (select status = 'pending_acceptance' and agreement_version = 1 and platform_fee_pct = 7
    and client_accepted_at is not null and freelancer_accepted_at is null
    and agreement_terms ->> 'title' = 'Marketplace test scope' from public.contracts where id = contract_id);
  begin
    perform public.marketplace_confirm_contract(other_user,contract_id,1);
    raise exception 'An unrelated freelancer must not accept';
  exception when no_data_found then null;
  end;
  begin
    perform public.marketplace_confirm_contract(selected_user,contract_id,2);
    raise exception 'Accepting a different version should fail';
  exception when check_violation then null;
  end;
  perform public.marketplace_confirm_contract(selected_user,contract_id,1);
  perform public.marketplace_confirm_contract(selected_user,contract_id,1);
  assert (select status = 'active' and freelancer_accepted_at is not null from public.contracts where id = contract_id);
  assert (select count(*) = 1 from public.milestone_events e
    where e.contract_id = marketplace_workflow.contract_id and e.event_type = 'CONTRACT_ACCEPTED');

  change_id := public.marketplace_agreement_change(client_user,contract_id,1,'request',null,
    'The customer proposed a revised scope for the fixture.',current_date + 12);
  assert (select agreement_version = 1 from public.contracts where id = contract_id);
  begin
    perform public.marketplace_agreement_change(client_user,contract_id,1,'accept',change_id,null,null);
    raise exception 'A requester cannot accept their own change';
  exception when check_violation then null;
  end;
  perform public.marketplace_agreement_change(selected_user,contract_id,1,'accept',change_id,null,null);
  assert (select agreement_version = 2 and total_amount = 350 from public.contracts where id = contract_id);
  assert (select previous_terms ->> 'scope' = 'Create the fixture workflow for the marketplace.'
    and status = 'accepted' from public.marketplace_agreement_changes where id = change_id);
  update public.freelancers set available = true, skills = array['MarketplaceFixture'], experience_level = 'Expert',
    portfolio_urls = array['https://example.test/work'] where id = selected_profile;
  assert exists (select 1 from public.search_marketplace_talent(p_query => 'MarketplaceFixture', p_experience => 'Expert') f
    where f.id = selected_profile and f.portfolio_urls = array['https://example.test/work']);
  update public.contracts set status = 'completed' where id = contract_id;
  assert (select status = 'completed' from public.projects where id = project_id);
  assert (select count(*) = 2 from public.notifications n
    where n.contract_id = marketplace_workflow.contract_id and n.event_key = 'contract:completed:' || marketplace_workflow.contract_id);
  raise notice 'PASS: discovery, atomic proposals, project award, authorization, and versioned agreements';
end $$;

rollback;
