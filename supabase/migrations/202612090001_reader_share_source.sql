-- Only the server may look up the original or the internal chapter paths.
create function public.reader_share_source(reader_token uuid)
returns table(project_id uuid,title text,file_name text,file_path text,revision bigint,chapters jsonb,blocked_paths jsonb)
language sql stable security definer set search_path='' as $$
 select p.id,p.title,p.file_name,p.file_path,p.revision::bigint,coalesce((
   select jsonb_agg(jsonb_build_object('id',c->'id','path',c->'xhtmlPath') order by ordinal)
   from jsonb_array_elements(s.snapshot->'novel'->'chapters') with ordinality as entries(c,ordinal)
   where coalesce(s.snapshot->'translations','{}'::jsonb) ? (c->>'id')
 ),'[]'::jsonb),coalesce((
   select jsonb_agg(c->>'xhtmlPath')
   from jsonb_array_elements(coalesce(p.snapshot->'deletedChapters','[]'::jsonb) || coalesce(p.snapshot->'novel'->'chapters','[]'::jsonb)) c
   where c->>'xhtmlPath' is not null
     and not coalesce(s.snapshot->'translations','{}'::jsonb) ? (c->>'id')
 ),'[]'::jsonb)
 from public.projects p
 cross join lateral (select public.workflow_reader_snapshot(p.id,p.snapshot) snapshot) s
 where p.id=public.active_reader_project(reader_token);
$$;
revoke all on function public.reader_share_source(uuid) from public,anon,authenticated;
grant execute on function public.reader_share_source(uuid) to service_role;
