begin;

alter table public.sessions add column ended_at timestamptz;
create index sessions_expiry_lookup on public.sessions(last_active_at) where status = 'active';
create index sessions_document_lookup on public.sessions(document_id);
grant select (ended_at) on public.sessions to authenticated;

alter table public.events drop constraint events_type_check,
  add constraint events_type_check check (type in ('test_action', 'recovery_start', 'paragraph_select',
    'return_attempt', 'return_success', 'return_fail', 'recovery_cancel', 'recovery_feedback', 'session_end', 'session_expired'));
alter table public.events drop constraint events_status_check,
  add constraint events_status_check check (
    (type = 'test_action' and status = 'test')
    or (type = 'recovery_start' and status = 'started' and attempt_id is not null and path = 'manual')
    or (type = 'paragraph_select' and status = 'selected' and attempt_id is not null and path = 'manual')
    or (attempt_id is not null and path = 'manual' and (
      (type = 'return_attempt' and status = 'returning')
      or (type = 'return_success' and status = 'returned')
      or (type = 'return_fail' and status = 'return_failed')
      or (type = 'recovery_cancel' and status = 'cancelled')
      or (type = 'recovery_feedback' and status in ('ready', 'difficult'))))
    or (attempt_id is null and path is null and (
      (type = 'session_end' and status = 'ended') or (type = 'session_expired' and status = 'expired')))
  );

-- All cleanup operations use the document lock before changing or removing its sessions.
-- Preserve common test documents and account-owned documents.
create function s5_private.cleanup_document_s8(p_document_id uuid)
returns void language plpgsql security definer set search_path = '' as $cleanup$
declare v_doc public.documents%rowtype;
begin
  v_doc := (select d from public.documents d where d.id = p_document_id for update);
  if v_doc.id is null or v_doc.kind <> 'private' or v_doc.owner_id is not null then return; end if;
  if exists (select 1 from public.sessions s where s.document_id = v_doc.id)
    and not exists (select 1 from public.sessions s where s.document_id = v_doc.id
      and (s.status = 'active' or s.owner_id is not null)) then
    delete from public.documents where id = v_doc.id and kind = 'private' and owner_id is null;
  end if;
end;
$cleanup$;
revoke all on function s5_private.cleanup_document_s8(uuid) from public, anon, authenticated;

-- End/expire one previously locked active session. Event is written only with
-- active analytics consent and only in the existing normal test-document scope.
create function s5_private.close_session_s8(p_session_id uuid, p_status text)
returns boolean language plpgsql security definer set search_path = '' as $close_session$
declare
  v_session public.sessions%rowtype;
  v_consent uuid;
  v_now timestamptz := clock_timestamp();
begin
  if p_status is null or p_status not in ('ended', 'expired') then raise exception 'Invalid session status'; end if;
  v_session := (select s from public.sessions s where s.id = p_session_id and s.status = 'active' for update);
  if v_session.id is null then return false; end if;
  update public.sessions set status = p_status, ended_at = v_now where id = v_session.id;
  v_consent := (select id from public.consents where subject_id = v_session.id and type = 'analytics'
    and version = '1' and withdrawn_at is null);
  if v_consent is not null and v_session.condition = 'normal'
    and exists (select 1 from public.documents d where d.id = v_session.document_id and d.kind = 'test')
    and exists (select 1 from cron.job where jobname = 'huddling-s3-expire-events' and active) then
    delete from public.events where expires_at <= v_now;
    insert into public.events(pseudo_id, session_id, type, occurred_at, received_at, condition, status, expires_at)
    values (v_consent, v_session.id, case when p_status = 'ended' then 'session_end' else 'session_expired' end,
      v_now, v_now, 'normal', p_status, v_now + interval '90 days');
    return true;
  end if;
  return false;
end;
$close_session$;
revoke all on function s5_private.close_session_s8(uuid, text) from public, anon, authenticated;

create function public.reading_session_s8(p_session_id uuid, p_tab_token text, p_document_id uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = '' as $session_s8$
declare
  v_session public.sessions%rowtype;
  v_doc public.documents%rowtype;
  v_status text;
  v_recorded boolean := false;
begin
  if p_action is null or p_action not in ('touch', 'check', 'end') then
    raise exception 'Invalid session action' using errcode = '22023';
  end if;
  -- Check ownership before acquiring any document lock.
  if not exists (select 1 from public.sessions s where s.id = p_session_id and s.document_id = p_document_id
    and ((auth.uid() is not null and s.owner_id = auth.uid())
      or (auth.uid() is null and s.owner_id is null and length(p_tab_token) = 72
        and s.token_hash = encode(sha256(convert_to(p_tab_token, 'UTF8')), 'hex')))) then return null; end if;
  v_doc := (select d from public.documents d where d.id = p_document_id for update);
  if v_doc.id is null then return null; end if;
  v_session := (select s from public.sessions s where s.id = p_session_id and s.document_id = v_doc.id
    and ((auth.uid() is not null and s.owner_id = auth.uid())
      or (auth.uid() is null and s.owner_id is null and length(p_tab_token) = 72
        and s.token_hash = encode(sha256(convert_to(p_tab_token, 'UTF8')), 'hex'))) for update);
  if v_session.id is null then return null; end if;
  v_status := v_session.status;
  if v_status = 'active' and v_session.last_active_at <= clock_timestamp() - interval '24 hours' then
    v_status := 'expired';
    v_recorded := s5_private.close_session_s8(v_session.id, v_status);
  elsif v_status = 'active' and p_action = 'end' then
    v_status := 'ended';
    v_recorded := s5_private.close_session_s8(v_session.id, v_status);
  elsif v_status = 'active' and p_action = 'touch' then
    update public.sessions set last_active_at = clock_timestamp() where id = v_session.id;
  end if;
  if v_status <> 'active' and v_session.owner_id is null then
    perform s5_private.cleanup_document_s8(v_doc.id);
  end if;
  return jsonb_build_object('status', v_status, 'recorded', v_recorded);
end;
$session_s8$;
revoke all on function public.reading_session_s8(uuid, text, uuid, text) from public;
grant execute on function public.reading_session_s8(uuid, text, uuid, text) to anon, authenticated;

-- Acquire a document lock before opening a new session. Recheck private
-- authorization after acquiring it, so a concurrent cleanup cannot race a read.
create or replace function public.open_reading_s2(p_document_id uuid, p_tab_token text default null)
returns jsonb language plpgsql security definer set search_path = '' as $open_reading$
declare
  v_doc public.documents%rowtype;
  v_user uuid := auth.uid();
  v_session uuid;
  v_token text;
  v_paragraphs jsonb;
begin
  if not exists (select 1 from public.documents d where d.id = p_document_id and (
    d.kind = 'test' or (v_user is not null and d.owner_id = v_user)
    or (v_user is null and d.kind = 'private' and d.owner_id is null and length(p_tab_token) = 72
      and exists (select 1 from public.sessions s where s.document_id = d.id and s.owner_id is null
        and s.status = 'active' and s.last_active_at > now() - interval '24 hours'
        and s.token_hash = encode(sha256(convert_to(p_tab_token, 'UTF8')), 'hex'))))) then return null; end if;
  v_doc := (select d from public.documents d where d.id = p_document_id for update);
  if v_doc.id is null then return null; end if;
  if (v_doc.kind = 'test' or (v_user is not null and v_doc.owner_id = v_user)
    or (v_user is null and v_doc.kind = 'private' and v_doc.owner_id is null and length(p_tab_token) = 72
      and exists (select 1 from public.sessions s where s.document_id = v_doc.id and s.owner_id is null
        and s.status = 'active' and s.last_active_at > now() - interval '24 hours'
        and s.token_hash = encode(sha256(convert_to(p_tab_token, 'UTF8')), 'hex')))) is not true then return null; end if;
  v_paragraphs := (select jsonb_agg(jsonb_build_object('id', p.id, 'ordinal', p.ordinal, 'text', p.text) order by p.ordinal)
    from public.paragraphs p where p.document_id = v_doc.id and p.version = v_doc.version);
  if v_paragraphs is null then return null; end if;
  if v_user is null then v_token := gen_random_uuid()::text || gen_random_uuid()::text; end if;
  insert into public.sessions(document_id, owner_id, token_hash)
  values (v_doc.id, v_user, case when v_token is not null then encode(sha256(convert_to(v_token, 'UTF8')), 'hex') end)
  returning id into v_session;
  return jsonb_build_object('document', jsonb_build_object('id', v_doc.id, 'title', v_doc.title, 'version', v_doc.version),
    'paragraphs', v_paragraphs, 'sessionId', v_session, 'tabToken', v_token);
end;
$open_reading$;

-- Expiry and cleanup are separate transactions to avoid lock-order conflicts.
create function s5_private.expire_sessions_s8()
returns void language plpgsql security definer set search_path = '' as $expire_sessions$
declare v_id uuid;
begin
  for v_id in select s.id from public.sessions s where s.status = 'active'
    and s.last_active_at <= clock_timestamp() - interval '24 hours'
    order by s.id for update skip locked
  loop
    perform s5_private.close_session_s8(v_id, 'expired');
  end loop;
end;
$expire_sessions$;
revoke all on function s5_private.expire_sessions_s8() from public, anon, authenticated;

create function s5_private.cleanup_documents_s8()
returns void language plpgsql security definer set search_path = '' as $cleanup_documents$
declare v_id uuid;
begin
  for v_id in select d.id from public.documents d where d.kind = 'private' and d.owner_id is null
    and exists (select 1 from public.sessions s where s.document_id = d.id)
    and not exists (select 1 from public.sessions s where s.document_id = d.id and (s.status = 'active' or s.owner_id is not null))
    order by d.id for update skip locked
  loop
    perform s5_private.cleanup_document_s8(v_id);
  end loop;
end;
$cleanup_documents$;
revoke all on function s5_private.cleanup_documents_s8() from public, anon, authenticated;
select cron.schedule('huddling-s8-expire-sessions', '* * * * *', 'select s5_private.expire_sessions_s8()');
select cron.schedule('huddling-s8-cleanup-documents', '*/5 * * * *', 'select s5_private.cleanup_documents_s8()');
-- Transaction-local synthetic fixture: verify expiry, explicit termination,
-- rejection of invalid tokens, and cleanup. Roll back only these test rows.
do $s8_verify$
declare
  v_document uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_token text := gen_random_uuid()::text || gen_random_uuid()::text;
  v_result jsonb;
begin
  begin
    insert into public.documents(id, kind, title) values (v_document, 'private', 'S8 temporary fixture');
    insert into public.paragraphs(document_id, version, ordinal, text) values (v_document, 1, 1, 'temporary test');
    insert into public.sessions(id, document_id, token_hash, last_active_at)
      values(v_session, v_document, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), now() - interval '25 hours');
    if public.reading_session_s8(v_session, repeat('x',72), v_document, 'end') is not null then
      raise exception 'S8 unauthorized token test failed';
    end if;
    v_result := public.reading_session_s8(v_session, v_token, v_document, 'check');
    if v_result->>'status' is distinct from 'expired' or exists (select 1 from public.documents d where d.id = v_document) then
      raise exception 'S8 expiry or cleanup test failed';
    end if;
    v_document := gen_random_uuid();
    v_session := gen_random_uuid();
    insert into public.documents(id, kind, title) values (v_document, 'private', 'S8 temporary fixture');
    insert into public.paragraphs(document_id, version, ordinal, text) values (v_document, 1, 1, 'temporary test');
    insert into public.sessions(id, document_id, token_hash)
      values(v_session, v_document, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'));
    v_result := public.reading_session_s8(v_session, v_token, v_document, 'end');
    if v_result->>'status' is distinct from 'ended' or exists (select 1 from public.documents d where d.id = v_document) then
      raise exception 'S8 end or cleanup test failed';
    end if;
    if public.open_reading_s2(v_document, v_token) is not null then
      raise exception 'S8 ended private document reopened';
    end if;
    raise exception 'S8 synthetic fixtures rolled back' using errcode = 'ZX008';
  exception when sqlstate 'ZX008' then null;
  end;
end;
$s8_verify$;
commit;
