-- Keep legacy assignments while allowing a member to hold multiple review stages.
alter table public.project_workflow_members add column stage_roles text[]
 check (stage_roles <@ array['translator','proofreader','qc'] and array_position(stage_roles,null) is null);

create function public.workflow_roles_for(target_project uuid,actor uuid) returns text[]
language sql stable security definer set search_path='' as $$
 select coalesce((
   select coalesce(m.stage_roles,case when m.workflow_role in ('translator','proofreader','qc')
     then array[m.workflow_role] else '{}'::text[] end)
     || case when w.lead_id=actor then array['lead'] else '{}'::text[] end
   from public.project_workflows w
   left join public.project_workflow_members m on m.project_id=w.project_id and m.user_id=actor
   where w.project_id=target_project and w.enabled
 ),'{}'::text[]);
$$;
revoke all on function public.workflow_roles_for(uuid,uuid) from public,anon,authenticated;

create function public.set_workflow_member_stages(target_project uuid,target_user uuid,new_stages text[]) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); current_lead uuid;
begin
 select lead_id into current_lead from public.project_workflows where project_id=target_project and enabled for update;
 if actor is null or not public.project_actor_can_edit(target_project,actor)
    or current_lead is null or (actor is distinct from current_lead and not exists(
      select 1 from public.projects where id=target_project and owner_id=actor
    )) then
   raise exception 'Owner or Lead access required';
 end if;
 if new_stages is null or not (new_stages <@ array['translator','proofreader','qc'])
    or array_position(new_stages,null) is not null then
   raise exception 'Invalid workflow stages';
 end if;
 if not public.project_actor_can_edit(target_project,target_user)
    or public.launch_tier(target_user) is distinct from 'advanced' then
   raise exception 'Workflow members must be eligible project editors';
 end if;
 insert into public.project_workflow_members(project_id,user_id,workflow_role,assigned_by,stage_roles)
 values(target_project,target_user,coalesce(new_stages[1],'translator'),actor,
   array(select distinct role from unnest(new_stages) role order by role))
 on conflict(project_id,user_id) do update set stage_roles=excluded.stage_roles,assigned_by=actor;
 -- Return claims from removed stages to the queue. The Lead can still cover them.
 update public.chapter_workflows c set claimed_by=null,updated_at=now()
 where c.project_id=target_project and c.claimed_by=target_user
   and c.stage<>'published' and not (c.stage=any(new_stages))
   and not exists(select 1 from public.project_workflows w
     where w.project_id=target_project and w.lead_id=target_user);
end; $$;
revoke all on function public.set_workflow_member_stages(uuid,uuid,text[]) from public,anon,authenticated;
grant execute on function public.set_workflow_member_stages(uuid,uuid,text[]) to authenticated;

create or replace function public.workflow_dashboard(target_project uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; actor uuid:=auth.uid();
begin
 if actor is null or not public.project_actor_can_read_document(target_project,actor) then raise exception 'Project access required'; end if;
 select jsonb_build_object(
  'config',to_jsonb(w),'role',public.workflow_role_for(target_project,actor),
  'roles',public.workflow_roles_for(target_project,actor),
  'members',coalesce((
    select jsonb_agg(jsonb_build_object('userId',roster.user_id,
      'role',public.workflow_role_for(target_project,roster.user_id),
      'roles',public.workflow_roles_for(target_project,roster.user_id),'email',u.email) order by u.email)
    from (
      select m.user_id from public.project_workflow_members m where m.project_id=target_project
      union
      select p.owner_id from public.projects p where p.id=target_project
        and (p.owner_id=actor or (w.lead_id=actor and public.project_actor_can_edit(target_project,actor)))
      union
      select c.user_id from public.project_collaborators c join public.projects p on p.id=c.project_id
      where c.project_id=target_project and c.role='editor'
        and (p.owner_id=actor or (w.lead_id=actor and public.project_actor_can_edit(target_project,actor)))
    ) roster join auth.users u on u.id=roster.user_id
  ),'[]'::jsonb),
  'chapters',coalesce((select jsonb_agg(to_jsonb(c) order by c.updated_at,c.chapter_id) from public.chapter_workflows c where c.project_id=target_project),'[]'::jsonb)
 ) into result from public.project_workflows w where w.project_id=target_project;
 return coalesce(result,jsonb_build_object('config',null,'role',null,'members','[]'::jsonb,'chapters','[]'::jsonb));
end; $$;

-- Allow the current Lead to explicitly cover a review stage.
create or replace function public.workflow_chapter_action(target_project uuid,target_chapter text,operation text,payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); actor_role text; row_state public.chapter_workflows; next_stage text; target_stage text; revision_id bigint; machine_text text; body text:=coalesce(payload->>'translation',''); message text:=coalesce(payload->>'note',''); config public.project_workflows;
begin
 if actor is null or not public.project_actor_can_edit(target_project,actor) or public.launch_tier(actor)<>'advanced' then raise exception 'Teams access required'; end if;
 select * into config from public.project_workflows where project_id=target_project and enabled for update;
 if not found then raise exception 'Workflow is not enabled'; end if;
 actor_role:=public.workflow_role_for(target_project,actor); if cardinality(public.workflow_roles_for(target_project,actor))=0 then raise exception 'Workflow role required'; end if;
 if not exists (select 1 from public.projects p
   cross join lateral jsonb_array_elements(p.snapshot->'novel'->'chapters') chapter
   where p.id=target_project and chapter->>'id'=target_chapter)
 then raise exception 'Chapter not found in the project'; end if;
 insert into public.chapter_workflows(project_id,chapter_id) values(target_project,target_chapter) on conflict do nothing;
 select * into row_state from public.chapter_workflows where project_id=target_project and chapter_id=target_chapter for update;
 if payload ? 'expectedRevision' and to_jsonb(row_state.current_revision) is distinct from payload->'expectedRevision' then
   raise exception 'The chapter has changed. Refresh review and try again.';
 end if;
 if row_state.stage<>'published' and (
   row_state.stage=any(public.workflow_roles_for(target_project,actor))
   or (actor_role='lead' and payload->'coverStage'='true'::jsonb)
 ) then
   actor_role:=row_state.stage;
 else
   actor_role:=null;
 end if;
 if row_state.claimed_by is not null and row_state.claimed_by<>actor then
   raise exception 'Chapter already claimed';
 end if;
 if operation='claim' then
   if row_state.stage='published' or actor_role is distinct from row_state.stage then raise exception 'This chapter is not in your role queue'; end if;
     update public.chapter_workflows set claimed_by=actor,updated_at=now() where project_id=target_project and chapter_id=target_chapter;
   return jsonb_build_object('stage',row_state.stage,'claimedBy',actor);
 end if;
 if operation='return' then
   if actor_role is distinct from row_state.stage then raise exception 'Only the current review stage can return this chapter'; end if;
   if char_length(trim(message))=0 then raise exception 'A return note is required'; end if;
   target_stage:=payload->>'targetStage';
   if target_stage is null or target_stage not in ('translator','proofreader','qc') then raise exception 'Choose an earlier stage'; end if;
   if array_position(array['translator','proofreader','qc','lead'],target_stage)>=array_position(array['translator','proofreader','qc','lead'],row_state.stage) then raise exception 'Return target must be earlier'; end if;
   if (target_stage='proofreader' and not config.proofreader_enabled) or (target_stage='qc' and not config.qc_enabled) then raise exception 'Choose an enabled stage'; end if;
   next_stage:=target_stage;
 elsif operation in ('submit','publish') then
   if actor_role is distinct from row_state.stage then raise exception 'Your role cannot submit this stage'; end if;
   if btrim(body)='' or right(body,8)='…PARTIAL' then raise exception 'A complete translation is required'; end if;
   if operation='publish' then
     if row_state.stage<>'lead' then raise exception 'Only the lead stage can publish'; end if; next_stage:='published';
   elsif row_state.stage='translator' then next_stage:=case when config.proofreader_enabled then 'proofreader' when config.qc_enabled then 'qc' else 'lead' end;
   elsif row_state.stage='proofreader' then next_stage:=case when config.qc_enabled then 'qc' else 'lead' end;
   elsif row_state.stage='qc' then next_stage:='lead';
   else raise exception 'Lead must publish the chapter'; end if;
 else raise exception 'Unknown workflow operation'; end if;
 update public.chapter_workflows set current_revision=current_revision+1,stage=next_stage,claimed_by=null,published_revision=case when next_stage='published' then current_revision+1 else published_revision end,updated_at=now() where project_id=target_project and chapter_id=target_chapter returning * into row_state;
 select base_mtl into machine_text from public.chapter_workflow_revisions
 where project_id=target_project and chapter_id=target_chapter and base_mtl is not null order by revision_number limit 1;
 if machine_text is null and actor_role='translator' then machine_text:=nullif(payload->>'baseMtl',''); end if;
 insert into public.chapter_workflow_revisions(project_id,chapter_id,revision_number,submitted_by,from_stage,to_stage,translation,base_mtl,note)
 values(target_project,target_chapter,row_state.current_revision,actor,actor_role,next_stage,body,machine_text,message) returning id into revision_id;
 return jsonb_build_object('revisionId',revision_id,'revision',row_state.current_revision,'stage',next_stage,'translation',body);
end; $$;

create or replace function public.set_workflow_member_role(target_project uuid,target_user uuid,new_role text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); current_lead uuid;
begin
 select lead_id into current_lead from public.project_workflows where project_id=target_project and enabled for update;
 if actor is null or not public.project_actor_can_edit(target_project,actor)
    or current_lead is null or (actor is distinct from current_lead and not exists(
      select 1 from public.projects where id=target_project and owner_id=actor
    )) then
   raise exception 'Owner or Lead access required';
 end if;
 if new_role not in ('translator','proofreader','qc','lead') then raise exception 'Invalid workflow role'; end if;
 if new_role<>'lead' and exists(select 1 from public.project_workflows where project_id=target_project and lead_id=target_user) then raise exception 'Appoint another Lead before changing this role'; end if;
 if public.launch_tier(target_user)<>'advanced' then raise exception 'Every workflow member needs Teams'; end if;
 if not exists(select 1 from public.projects where id=target_project and owner_id=target_user) and not exists(select 1 from public.project_collaborators where project_id=target_project and user_id=target_user and role='editor') then raise exception 'Workflow members must be project editors'; end if;
 if new_role='lead' then
   update public.project_workflow_members set workflow_role='translator',assigned_by=actor where project_id=target_project and workflow_role='lead' and user_id<>target_user;
 end if;
 insert into public.project_workflow_members(project_id,user_id,workflow_role,assigned_by) values(target_project,target_user,new_role,actor)
 on conflict(project_id,user_id) do update set workflow_role=excluded.workflow_role,assigned_by=actor,
   stage_roles=case when new_role='lead' then project_workflow_members.stage_roles else null end;
 if new_role='lead' then update public.project_workflows set lead_id=target_user,updated_at=now() where project_id=target_project; end if;
end; $$;
