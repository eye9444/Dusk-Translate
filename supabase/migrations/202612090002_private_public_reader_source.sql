-- The share token grants access to the translated edition, not the books bucket.
drop policy if exists "Shared reader link downloads" on storage.objects;
revoke execute on function public.can_read_shared_book(text) from public, anon, authenticated;

create or replace function public.open_public_reader_link(reader_token uuid)
returns table(project_id uuid,title text,file_name text,file_path text,snapshot jsonb)
language sql security definer set search_path='' as $$
 select p.id,p.title,p.file_name,null::text,jsonb_build_object(
   'novel',jsonb_build_object('chapters',coalesce((
     select jsonb_agg(jsonb_build_object('id',c->'id','title',c->'title') order by ordinal)
     from jsonb_array_elements(s.snapshot->'novel'->'chapters') with ordinality as chapters(c,ordinal)
     where not coalesce(s.snapshot->'exportExcluded','[]'::jsonb) ? (c->>'id')
   ),'[]'::jsonb)),
   'translations',s.snapshot->'translations')
 from public.projects p
 cross join lateral (select public.workflow_reader_snapshot(p.id,p.snapshot) snapshot) s
 where p.id=public.active_reader_project(reader_token);
$$;

create or replace function public.reader_chapter_text(target_project uuid,target_chapter text)
returns text language sql stable security definer set search_path='' as $$
 select public.workflow_reader_snapshot(p.id,p.snapshot)->'translations'->>target_chapter
 from public.projects p where p.id=target_project;
$$;
