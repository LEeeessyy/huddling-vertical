begin;
create function public.save_position_s17(p_session_id uuid,p_document_id uuid,p_version integer,p_paragraph_id uuid,p_offset double precision)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid();
begin
  if v_user is null or p_offset is null or p_offset not between 0 and 1 then return false; end if;
  perform 1 from public.documents d where d.id=p_document_id and d.owner_id=v_user and d.kind='private' and d.version=p_version for update;
  if not found then return false; end if;
  perform 1 from public.sessions s where s.id=p_session_id and s.document_id=p_document_id and s.owner_id=v_user
    and s.status='active' and s.last_active_at>now()-interval '24 hours' for update;
  if not found or exists(select 1 from public.recoveries r where r.session_id=p_session_id and r.status in ('started','returning','return_failed'))
     or not exists(select 1 from public.paragraphs p where p.id=p_paragraph_id and p.document_id=p_document_id and p.version=p_version) then return false; end if;
  insert into public.reading_positions(user_id,document_id,version,paragraph_id,"offset",updated_at)
    values(v_user,p_document_id,p_version,p_paragraph_id,p_offset,clock_timestamp())
  on conflict(user_id,document_id) do update set version=excluded.version,paragraph_id=excluded.paragraph_id,
    "offset"=excluded."offset",updated_at=excluded.updated_at;
  return true;
end;
$$;
revoke all on function public.save_position_s17(uuid,uuid,integer,uuid,double precision) from public,anon,authenticated;
commit;
