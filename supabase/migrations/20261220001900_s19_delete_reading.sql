begin;
create function public.delete_reading_s19(p_document_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then return false; end if;
  perform 1 from public.documents d where d.id=p_document_id and d.kind='private' and d.owner_id=auth.uid() for update;
  if not found then return false; end if;
  delete from public.events e where exists(select 1 from public.sessions s where s.id=e.session_id and s.document_id=p_document_id);
  delete from public.documents where id=p_document_id and owner_id=auth.uid() and kind='private';
  return found;
end;
$$;
revoke all on function public.delete_reading_s19(uuid) from public,anon,authenticated;
commit;
