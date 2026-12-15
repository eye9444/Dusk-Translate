create table public.project_mtl_policies (
  project_id uuid primary key references public.projects(id) on delete cascade,
  allowed boolean not null
);

alter table public.project_mtl_policies enable row level security;
revoke all on public.project_mtl_policies from public, anon, authenticated;
grant select on public.project_mtl_policies to service_role;

create function public.project_mtl_policy(target_project uuid, new_allowed boolean default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  can_manage boolean;
begin
  if actor is null or not public.project_actor_can_read_document(target_project, actor) then
    raise exception 'Project access required';
  end if;
  select exists (
    select 1 from public.projects p
    left join public.project_workflows w on w.project_id = p.id and w.enabled
    where p.id = target_project and (
      p.owner_id = actor or (w.lead_id = actor and public.project_actor_can_edit(target_project, actor))
    )
  ) into can_manage;
  if new_allowed is not null then
    if not can_manage then raise exception 'Only the project owner or workflow Lead can change machine translation access'; end if;
    insert into public.project_mtl_policies(project_id, allowed) values (target_project, new_allowed)
      on conflict (project_id) do update set allowed = excluded.allowed;
  end if;
  return jsonb_build_object(
    'allowed', coalesce((select allowed from public.project_mtl_policies where project_id = target_project), true),
    'canManage', can_manage
  );
end;
$$;

revoke all on function public.project_mtl_policy(uuid, boolean) from public, anon, authenticated;
grant execute on function public.project_mtl_policy(uuid, boolean) to authenticated;
