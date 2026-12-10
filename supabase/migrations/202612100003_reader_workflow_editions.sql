-- Freeze the first complete preliminary edition during staged review.
alter table public.project_reader_links add column preliminary_translations jsonb;

create function public.capture_reader_preliminary() returns trigger
language plpgsql security definer set search_path='' as $$
declare preliminary jsonb;
begin
 if tg_table_name='project_reader_links' then
   if tg_op='INSERT' or new.token is distinct from old.token or new.preliminary_translations is null then
     select public.reader_snapshot(p.snapshot)->'translations' into preliminary
       from public.projects p where p.id=new.project_id;
     new.preliminary_translations:=nullif(preliminary,'{}'::jsonb);
   end if;
   return new;
 end if;
 if exists(select 1 from public.project_reader_links l where l.project_id=new.id
   and l.revoked_at is null and l.preliminary_translations is null) then
   preliminary:=public.reader_snapshot(new.snapshot)->'translations';
   if preliminary<>'{}'::jsonb then
     update public.project_reader_links set preliminary_translations=preliminary
     where project_id=new.id and revoked_at is null and preliminary_translations is null;
   end if;
 end if;
 return new;
end; $$;
revoke all on function public.capture_reader_preliminary() from public,anon,authenticated;

create trigger capture_reader_link_preliminary
before insert or update of token on public.project_reader_links
for each row execute function public.capture_reader_preliminary();

create trigger capture_saved_reader_preliminary
after update of snapshot on public.projects
for each row execute function public.capture_reader_preliminary();

update public.project_reader_links l set preliminary_translations=nullif(
   public.reader_snapshot(p.snapshot)->'translations','{}'::jsonb)
from public.projects p where p.id=l.project_id and l.revoked_at is null;

-- A public edition can start with a complete preliminary translation.
-- Published revisions then replace only their matching chapters.
create or replace function public.workflow_reader_snapshot(target_project uuid,value jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
 with preliminary as (
   select public.reader_snapshot(value) as snapshot
 ), baseline as (
   select coalesce(jsonb_object_agg(chapter->>'id',l.preliminary_translations->(chapter->>'id')),'{}'::jsonb) translations
   from preliminary p
   join public.project_reader_links l on l.project_id=target_project and l.revoked_at is null
   cross join lateral jsonb_array_elements(p.snapshot->'novel'->'chapters') chapter
   where l.preliminary_translations ? (chapter->>'id')
     and not coalesce(p.snapshot->'exportExcluded','[]'::jsonb) ? (chapter->>'id')
 ), revisions as (
   select coalesce(jsonb_object_agg(c.chapter_id,r.translation),'{}'::jsonb) as translations
   from public.chapter_workflows c
   join public.chapter_workflow_revisions r on r.project_id=c.project_id
     and r.chapter_id=c.chapter_id and r.revision_number=c.published_revision
   cross join preliminary p
   join lateral jsonb_array_elements(p.snapshot->'novel'->'chapters') chapter
     on chapter->>'id'=c.chapter_id
   where c.project_id=target_project
     and btrim(r.translation)<>'' and right(r.translation,8)<>'…PARTIAL'
     and not coalesce(p.snapshot->'exportExcluded','[]'::jsonb) ? c.chapter_id
 )
 select case when p.snapshot is null or not exists (
   select 1 from public.project_workflows where project_id=target_project and enabled
 ) then p.snapshot else jsonb_set(p.snapshot,'{translations}',
   b.translations || r.translations) end
 from preliminary p cross join baseline b cross join revisions r;
$$;

create or replace function public.reader_chapter_text(target_project uuid,target_chapter text) returns text
language sql stable security definer set search_path='' as $$
 select s.snapshot->'translations'->>target_chapter
 from public.projects p
 cross join lateral (select public.workflow_reader_snapshot(p.id,p.snapshot) snapshot) s
 where p.id=target_project;
$$;
