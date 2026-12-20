begin;
-- Atomic rollout: do not enable persistent account reading until deletion is available.
create table public.reading_positions (
  user_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid not null,
  version integer not null,
  paragraph_id uuid not null references public.paragraphs(id) on delete cascade,
  "offset" double precision not null check ("offset" between 0 and 1),
  updated_at timestamptz not null default now(),
  primary key(user_id,document_id),
  foreign key(document_id,version) references public.documents(id,version) on delete cascade
);
alter table public.reading_positions enable row level security;
revoke all on public.reading_positions from public,anon,authenticated;
grant select on public.reading_positions to authenticated;
create policy reading_positions_owner on public.reading_positions for select to authenticated
using (user_id=(select auth.uid()) and exists(select 1 from public.documents d where d.id=document_id and d.owner_id=(select auth.uid())));

-- Require both the authenticated caller and the temporary session capability.
-- No other account can claim a document; lock document before session (S8).
create function public.connect_reading_s16(p_session_id uuid,p_tab_token text,p_document_id uuid,
 p_version integer,p_paragraph_id uuid,p_offset double precision)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_doc public.documents%rowtype; v_session public.sessions%rowtype;
begin
  if v_user is null or length(p_tab_token) is distinct from 72 or p_offset is null or p_offset not between 0 and 1 then return null; end if;
  if not exists(select 1 from public.sessions s where s.id=p_session_id and s.document_id=p_document_id
    and s.owner_id is null and s.token_hash=encode(sha256(convert_to(p_tab_token,'UTF8')),'hex') and s.status='active') then return null; end if;
  select * into v_doc from public.documents d where d.id=p_document_id and d.kind='private' and d.owner_id is null and d.version=p_version for update;
  if not found then return null; end if;
  select * into v_session from public.sessions s where s.id=p_session_id and s.document_id=p_document_id and s.owner_id is null
    and s.token_hash=encode(sha256(convert_to(p_tab_token,'UTF8')),'hex') and s.status='active' and s.last_active_at>now()-interval '24 hours' for update;
  if not found or not exists(select 1 from public.paragraphs p where p.id=p_paragraph_id and p.document_id=p_document_id and p.version=p_version) then return null; end if;
  -- Remove unrelated anonymous sessions and their consent mappings before claiming.
  delete from public.events e where exists(select 1 from public.sessions s where s.id=e.session_id and s.document_id=p_document_id and s.id<>p_session_id and s.owner_id is null);
  delete from public.sessions where document_id=p_document_id and id<>p_session_id and owner_id is null;
  update public.documents set owner_id=v_user,expires_at=null where id=p_document_id;
  update public.sessions set owner_id=v_user,token_hash=null,last_active_at=clock_timestamp() where id=p_session_id;
  insert into public.reading_positions(user_id,document_id,version,paragraph_id,"offset")
    values(v_user,p_document_id,p_version,p_paragraph_id,p_offset);
  return jsonb_build_object('connected',true);
end;
$$;
revoke all on function public.connect_reading_s16(uuid,text,uuid,integer,uuid,double precision) from public,anon;
grant execute on function public.connect_reading_s16(uuid,text,uuid,integer,uuid,double precision) to authenticated;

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
revoke all on function public.save_position_s17(uuid,uuid,integer,uuid,double precision) from public,anon;
grant execute on function public.save_position_s17(uuid,uuid,integer,uuid,double precision) to authenticated;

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
revoke all on function public.recent_readings_s18() from public,anon;
grant execute on function public.recent_readings_s18() to authenticated;
create function public.read_position_s18(p_document_id uuid)
returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object('accountOwned',true,'sourcePages',coalesce((select jsonb_object_agg(p.id,p.source_page) from public.paragraphs p where p.document_id=d.id and p.version=d.version and p.source_page is not null),'{}'::jsonb),'position',case when r.paragraph_id is null then null else
      jsonb_build_object('paragraphId',r.paragraph_id,'offset',r."offset",'version',r.version) end)
  from public.documents d left join public.reading_positions r on d.id=r.document_id and d.version=r.version and r.user_id=auth.uid()
  where auth.uid() is not null and d.kind='private' and d.owner_id=auth.uid() and d.id=p_document_id;
$$;
revoke all on function public.read_position_s18(uuid) from public,anon;
grant execute on function public.read_position_s18(uuid) to authenticated;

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
revoke all on function public.delete_reading_s19(uuid) from public,anon;
grant execute on function public.delete_reading_s19(uuid) to authenticated;

-- S21: called only by an authenticated Auth Admin deleteUser operation.
-- FK cascades remove documents, paragraphs, positions, sessions, recoveries,
-- consents; non-FK measurement rows must be explicitly removed before cascade.
create function s5_private.delete_account_events_s21()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.events e where exists(select 1 from public.sessions s where s.id=e.session_id and s.owner_id=old.id);
  return old;
end;
$$;
revoke all on function s5_private.delete_account_events_s21() from public,anon,authenticated;
create trigger huddling_delete_account_events before delete on auth.users
for each row execute function s5_private.delete_account_events_s21();
commit;
