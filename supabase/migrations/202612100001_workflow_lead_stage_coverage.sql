-- Allow the current Lead to explicitly cover a review stage.
create or replace function public.workflow_chapter_action(target_project uuid,target_chapter text,operation text,payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); actor_role text; row_state public.chapter_workflows; next_stage text; target_stage text; revision_id bigint; body text:=coalesce(payload->>'translation',''); message text:=coalesce(payload->>'note',''); config public.project_workflows;
begin
 if actor is null or not public.project_actor_can_edit(target_project,actor) or public.launch_tier(actor)<>'advanced' then raise exception 'Teams access required'; end if;
 select * into config from public.project_workflows where project_id=target_project and enabled for update;
 if not found then raise exception 'Workflow is not enabled'; end if;
 actor_role:=public.workflow_role_for(target_project,actor); if actor_role is null then raise exception 'Workflow role required'; end if;
 insert into public.chapter_workflows(project_id,chapter_id) values(target_project,target_chapter) on conflict do nothing;
 select * into row_state from public.chapter_workflows where project_id=target_project and chapter_id=target_chapter for update;
 if actor_role='lead' and payload->'coverStage'='true'::jsonb and row_state.stage<>'published' then
   actor_role:=row_state.stage;
 end if;
 if row_state.claimed_by is not null and row_state.claimed_by<>actor then
   raise exception 'Chapter already claimed';
 end if;
 if operation='claim' then
   if row_state.stage='published' or actor_role<>row_state.stage then raise exception 'This chapter is not in your role queue'; end if;
   if row_state.claimed_by is not null and row_state.claimed_by<>actor then raise exception 'Chapter already claimed'; end if;
   update public.chapter_workflows set claimed_by=actor,updated_at=now() where project_id=target_project and chapter_id=target_chapter;
   return jsonb_build_object('stage',row_state.stage,'claimedBy',actor);
 end if;
 if operation='return' then
   if actor_role<>row_state.stage then raise exception 'Only the current review stage can return this chapter'; end if;
   if char_length(trim(message))=0 then raise exception 'A return note is required'; end if;
   target_stage:=payload->>'targetStage';
   if target_stage is null or target_stage not in ('translator','proofreader','qc') then raise exception 'Choose an earlier stage'; end if;
   if array_position(array['translator','proofreader','qc','lead'],target_stage)>=array_position(array['translator','proofreader','qc','lead'],row_state.stage) then raise exception 'Return target must be earlier'; end if;
   if (target_stage='proofreader' and not config.proofreader_enabled) or (target_stage='qc' and not config.qc_enabled) then raise exception 'Choose an enabled stage'; end if;
   next_stage:=target_stage;
 elsif operation in ('submit','publish') then
   if actor_role<>row_state.stage then raise exception 'Your role cannot submit this stage'; end if;
   if body='' then raise exception 'Translation is required'; end if;
   if operation='publish' then
     if row_state.stage<>'lead' then raise exception 'Only the lead stage can publish'; end if; next_stage:='published';
   elsif row_state.stage='translator' then next_stage:=case when config.proofreader_enabled then 'proofreader' when config.qc_enabled then 'qc' else 'lead' end;
   elsif row_state.stage='proofreader' then next_stage:=case when config.qc_enabled then 'qc' else 'lead' end;
   elsif row_state.stage='qc' then next_stage:='lead';
   else raise exception 'Lead must publish the chapter'; end if;
 else raise exception 'Unknown workflow operation'; end if;
 update public.chapter_workflows set current_revision=current_revision+1,stage=next_stage,claimed_by=null,published_revision=case when next_stage='published' then current_revision+1 else published_revision end,updated_at=now() where project_id=target_project and chapter_id=target_chapter returning * into row_state;
 insert into public.chapter_workflow_revisions(project_id,chapter_id,revision_number,submitted_by,from_stage,to_stage,translation,base_mtl,note)
 values(target_project,target_chapter,row_state.current_revision,actor,actor_role,next_stage,body,nullif(payload->>'baseMtl',''),message) returning id into revision_id;
 return jsonb_build_object('revisionId',revision_id,'revision',row_state.current_revision,'stage',next_stage,'translation',body);
end; $$;

create or replace function public.set_workflow_member_role(target_project uuid,target_user uuid,new_role text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if actor is null or not public.project_actor_can_edit(target_project,actor) or public.workflow_role_for(target_project,actor) is distinct from 'lead' then raise exception 'Lead access required'; end if;
 if new_role not in ('translator','proofreader','qc','lead') then raise exception 'Invalid workflow role'; end if;
 if new_role<>'lead' and exists(select 1 from public.project_workflows where project_id=target_project and lead_id=target_user) then raise exception 'Appoint another Lead before changing this role'; end if;
 if public.launch_tier(target_user)<>'advanced' then raise exception 'Every workflow member needs Teams'; end if;
 if not exists(select 1 from public.projects where id=target_project and owner_id=target_user) and not exists(select 1 from public.project_collaborators where project_id=target_project and user_id=target_user and role='editor') then raise exception 'Workflow members must be project editors'; end if;
 if new_role='lead' then
   update public.project_workflow_members set workflow_role='translator',assigned_by=actor where project_id=target_project and workflow_role='lead' and user_id<>target_user;
 end if;
 insert into public.project_workflow_members(project_id,user_id,workflow_role,assigned_by) values(target_project,target_user,new_role,actor)
 on conflict(project_id,user_id) do update set workflow_role=excluded.workflow_role,assigned_by=actor;
 if new_role='lead' then update public.project_workflows set lead_id=target_user,updated_at=now() where project_id=target_project; end if;
end; $$;
