begin;
-- List includes imported account documents even before their first position save.
create function public.recent_readings_s18()
returns jsonb language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(x order by x."updatedAt" desc),'[]'::jsonb)
  from (select d.id,d.title,d.source_type as "sourceType",coalesce(r.updated_at,
      (select max(s.last_active_at) from public.sessions s where s.document_id=d.id and s.owner_id=auth.uid()),now()) as "updatedAt"
    from public.documents d left join public.reading_positions r on r.document_id=d.id and r.user_id=auth.uid()
    where auth.uid() is not null and d.kind='private' and d.owner_id=auth.uid()
    order by "updatedAt" desc,d.id limit 100) x;
$$;
revoke all on function public.recent_readings_s18() from public,anon,authenticated;
create function public.read_position_s18(p_document_id uuid)
returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object('accountOwned',true,'sourcePages',coalesce((select jsonb_object_agg(p.id,p.source_page) from public.paragraphs p where p.document_id=d.id and p.version=d.version and p.source_page is not null),'{}'::jsonb),'position',case when r.paragraph_id is null then null else
      jsonb_build_object('paragraphId',r.paragraph_id,'offset',r."offset",'version',r.version) end)
  from public.documents d left join public.reading_positions r on d.id=r.document_id and d.version=r.version and r.user_id=auth.uid()
  where auth.uid() is not null and d.kind='private' and d.owner_id=auth.uid() and d.id=p_document_id;
$$;
revoke all on function public.read_position_s18(uuid) from public,anon,authenticated;
commit;
