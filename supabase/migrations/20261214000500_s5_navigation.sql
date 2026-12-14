begin;

-- A signed, tab-held proof binds anonymous navigation to the original attempt.
-- The database stores only a signing key, never anonymous reading positions.
create schema if not exists s5_private;
revoke all on schema s5_private from public, anon, authenticated;
create extension if not exists pgcrypto with schema extensions;
create table s5_private.signing_key (
  singleton boolean primary key default true check (singleton),
  secret bytea not null
);
alter table s5_private.signing_key enable row level security;
revoke all on s5_private.signing_key from public, anon, authenticated;
insert into s5_private.signing_key(secret) values (extensions.gen_random_bytes(32));

create function s5_private.recovery_proof(
  p_session uuid, p_document uuid, p_version integer, p_origin uuid, p_attempt uuid
) returns text language sql stable set search_path = '' as $$
  select encode(extensions.hmac(
    convert_to(p_session::text || ':' || p_document::text || ':' || p_version::text || ':' ||
      p_origin::text || ':' || p_attempt::text, 'UTF8'), secret, 'sha256'), 'hex')
  from s5_private.signing_key where singleton;
$$;
revoke all on function s5_private.recovery_proof(uuid, uuid, integer, uuid, uuid) from public, anon, authenticated;

alter table public.events drop constraint events_type_check,
  add constraint events_type_check check (type in ('test_action', 'recovery_start', 'paragraph_select'));
alter table public.events drop constraint events_status_check,
  add constraint events_status_check check (
    (type = 'test_action' and status = 'test')
    or (type = 'recovery_start' and status = 'started' and attempt_id is not null and path = 'manual')
    or (type = 'paragraph_select' and status = 'selected' and attempt_id is not null and path = 'manual')
  );

-- Preserve S4 behavior and additionally return the signed origin proof.
create or replace function public.start_recovery_s4(
  p_session_id uuid, p_tab_token text, p_document_id uuid,
  p_version integer, p_paragraph_id uuid, p_offset double precision default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_session public.sessions%rowtype;
  v_origin public.paragraphs%rowtype;
  v_previous public.paragraphs%rowtype;
  v_attempt uuid := gen_random_uuid();
  v_consent uuid;
  v_now timestamptz;
  v_recorded boolean := false;
begin
  select * into v_session from public.sessions s
  where s.id = p_session_id and s.document_id = p_document_id
    and s.condition <> 'baseline'
    and s.status = 'active' and s.last_active_at > now() - interval '24 hours'
    and ((auth.uid() is not null and s.owner_id = auth.uid())
      or (auth.uid() is null and s.owner_id is null and length(p_tab_token) = 72
        and s.token_hash = encode(sha256(convert_to(p_tab_token, 'UTF8')), 'hex')))
  for update;
  if not found then return null; end if;

  select p.* into v_origin from public.paragraphs p
  join public.documents d on d.id = p.document_id and d.version = p.version
  where p.id = p_paragraph_id and p.document_id = v_session.document_id
    and p.version = p_version
    and (d.kind = 'test' or d.owner_id = auth.uid()
      or (auth.uid() is null and d.owner_id is null and d.kind = 'private'));
  if not found then return null; end if;

  -- Anonymous offsets never leave tab memory. Authenticated offsets are required.
  if (v_session.owner_id is null and p_offset is not null)
     or (v_session.owner_id is not null and
        (p_offset is null or p_offset < 0 or p_offset > 1)) then
    raise exception 'Invalid origin offset' using errcode = '22023';
  end if;

  select * into v_previous from public.paragraphs p
  where p.document_id = v_origin.document_id and p.version = v_origin.version
    and p.ordinal < v_origin.ordinal
  order by p.ordinal desc limit 1;
  if not found then return jsonb_build_object('kind', 'no_previous'); end if;

  v_now := clock_timestamp();
  if v_session.owner_id is not null then
    insert into public.recoveries(id, session_id, origin_paragraph_id, origin_offset, started_at)
    values (v_attempt, v_session.id, v_origin.id, p_offset, v_now);
  end if;

  select id into v_consent from public.consents
  where subject_id = v_session.id and type = 'analytics' and version = '1' and withdrawn_at is null;

  -- Only normal, test-document behavior is collected in this MVP stage.
  -- No position, paragraph ID, text, or document ID enters analytics.
  if v_consent is not null and v_session.condition = 'normal'
    and exists (select 1 from public.documents d where d.id = v_session.document_id and d.kind = 'test')
    and exists (select 1 from cron.job where jobname = 'huddling-s3-expire-events' and active) then
    delete from public.events where expires_at <= v_now;
    insert into public.events(pseudo_id, session_id, attempt_id, type, occurred_at, received_at, condition, status, path, expires_at)
    values (v_consent, v_session.id, v_attempt, 'recovery_start', v_now, v_now, 'normal', 'started', 'manual', v_now + interval '90 days');
    v_recorded := true;
  end if;

  return jsonb_build_object('kind', 'previous', 'attemptId', v_attempt,
    'proof', s5_private.recovery_proof(v_session.id, v_origin.document_id, v_origin.version, v_origin.id, v_attempt),
    'previous', jsonb_build_object('id', v_previous.id, 'ordinal', v_previous.ordinal, 'text', v_previous.text),
    'recorded', v_recorded);
end;
$$;

create function public.navigate_recovery_s5(
  p_session_id uuid, p_tab_token text, p_document_id uuid, p_version integer,
  p_origin_id uuid, p_attempt_id uuid, p_proof text, p_current_id uuid, p_direction text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_session public.sessions%rowtype;
  v_origin public.paragraphs%rowtype;
  v_current public.paragraphs%rowtype;
  v_target public.paragraphs%rowtype;
  v_consent uuid;
  v_now timestamptz;
  v_recorded boolean := false;
begin
  if p_direction is null or p_direction not in ('previous', 'next') then
    raise exception 'Invalid navigation direction' using errcode = '22023';
  end if;
  select * into v_session from public.sessions s
  where s.id = p_session_id and s.document_id = p_document_id
    and s.status = 'active' and s.condition <> 'baseline'
    and s.last_active_at > now() - interval '24 hours'
    and ((auth.uid() is not null and s.owner_id = auth.uid())
      or (auth.uid() is null and s.owner_id is null and length(p_tab_token) = 72
        and s.token_hash = encode(sha256(convert_to(p_tab_token, 'UTF8')), 'hex')))
  for update;
  if not found then return null; end if;

  if p_proof is null or p_proof is distinct from s5_private.recovery_proof(
    v_session.id, p_document_id, p_version, p_origin_id, p_attempt_id) then
    return null;
  end if;
  if v_session.owner_id is not null and not exists (
    select 1 from public.recoveries r where r.id = p_attempt_id
      and r.session_id = v_session.id and r.origin_paragraph_id = p_origin_id
      and r.status = 'started'
  ) then return null; end if;

  select p.* into v_origin from public.paragraphs p
  join public.documents d on d.id = p.document_id and d.version = p.version
  where p.id = p_origin_id and p.document_id = v_session.document_id and p.version = p_version
    and (d.kind = 'test' or d.owner_id = auth.uid()
      or (auth.uid() is null and d.owner_id is null and d.kind = 'private'));
  if not found then return null; end if;
  select * into v_current from public.paragraphs p
  where p.id = p_current_id and p.document_id = v_origin.document_id
    and p.version = v_origin.version and p.ordinal < v_origin.ordinal;
  if not found then return null; end if;

  if p_direction = 'previous' then
    select * into v_target from public.paragraphs p
    where p.document_id = v_origin.document_id and p.version = v_origin.version
      and p.ordinal < v_current.ordinal order by p.ordinal desc limit 1;
  else
    select * into v_target from public.paragraphs p
    where p.document_id = v_origin.document_id and p.version = v_origin.version
      and p.ordinal > v_current.ordinal and p.ordinal < v_origin.ordinal
    order by p.ordinal asc limit 1;
  end if;
  if not found then return jsonb_build_object('kind', 'boundary'); end if;
  v_now := clock_timestamp();
  select id into v_consent from public.consents
  where subject_id = v_session.id and type = 'analytics' and version = '1' and withdrawn_at is null;
  if v_consent is not null and v_session.condition = 'normal'
    and exists (select 1 from public.documents d where d.id = v_session.document_id and d.kind = 'test')
    and exists (select 1 from cron.job where jobname = 'huddling-s3-expire-events' and active) then
    delete from public.events where expires_at <= v_now;
    insert into public.events(pseudo_id, session_id, attempt_id, type, occurred_at, received_at, condition, status, path, expires_at)
    values (v_consent, v_session.id, p_attempt_id, 'paragraph_select', v_now, v_now, 'normal', 'selected', 'manual', v_now + interval '90 days');
    v_recorded := true;
  end if;
  return jsonb_build_object('kind', 'paragraph', 'paragraph',
    jsonb_build_object('id', v_target.id, 'ordinal', v_target.ordinal, 'text', v_target.text),
    'recorded', v_recorded);
end;
$$;
revoke all on function public.navigate_recovery_s5(uuid, text, uuid, integer, uuid, uuid, text, uuid, text) from public;
grant execute on function public.navigate_recovery_s5(uuid, text, uuid, integer, uuid, uuid, text, uuid, text) to anon, authenticated;
commit;
