begin;
-- Create reading position storage; client role permissions remain revoked until S21.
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
revoke all on function public.connect_reading_s16(uuid,text,uuid,integer,uuid,double precision) from public,anon,authenticated;
commit;
