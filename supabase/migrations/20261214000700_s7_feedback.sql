begin;

alter table public.events
  add column recovery_duration_ms bigint,
  add constraint events_recovery_duration_check check (
    recovery_duration_ms is null or
    (type = 'recovery_feedback' and status = 'ready' and recovery_duration_ms >= 0)
  );
alter table public.events drop constraint events_type_check,
  add constraint events_type_check check (type in ('test_action', 'recovery_start', 'paragraph_select',
    'return_attempt', 'return_success', 'return_fail', 'recovery_cancel', 'recovery_feedback'));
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
  );
create unique index events_one_feedback_per_attempt
  on public.events(session_id, attempt_id) where type = 'recovery_feedback';

-- Only successful returns issue this purpose-separated signed receipt.
-- It is kept in browser memory, with no anonymous position stored in the DB.
create function s5_private.feedback_proof(
  p_session uuid, p_document uuid, p_version integer, p_origin uuid, p_attempt uuid
) returns text language sql stable set search_path = '' as $feedback_receipt$
  select encode(extensions.hmac(
    convert_to('feedback:' || p_session::text || ':' || p_document::text || ':' || p_version::text || ':' ||
      p_origin::text || ':' || p_attempt::text, 'UTF8'), secret, 'sha256'), 'hex')
  from s5_private.signing_key where singleton;
$feedback_receipt$;
revoke all on function s5_private.feedback_proof(uuid, uuid, integer, uuid, uuid) from public, anon, authenticated;

create or replace function public.return_recovery_s6(
  p_session_id uuid, p_tab_token text, p_document_id uuid, p_version integer,
  p_origin_id uuid, p_attempt_id uuid, p_proof text, p_action text
) returns jsonb language plpgsql security definer set search_path = '' as $return_s6$
declare
  v_session public.sessions%rowtype;
  v_origin public.paragraphs%rowtype;
  v_recovery public.recoveries%rowtype;
  v_consent uuid;
  v_now timestamptz;
  v_status text;
  v_recorded boolean := false;
  v_event text;
begin
  if p_action is null or p_action not in ('attempt', 'success', 'fail', 'cancel') then
    raise exception 'Invalid return action' using errcode = '22023';
  end if;

  v_session := (select s from public.sessions s
  where s.id = p_session_id and s.document_id = p_document_id
    and s.status = 'active' and s.condition <> 'baseline'
    and s.last_active_at > now() - interval '24 hours'
    and ((auth.uid() is not null and s.owner_id = auth.uid())
      or (auth.uid() is null and s.owner_id is null and length(p_tab_token) = 72
        and s.token_hash = encode(sha256(convert_to(p_tab_token, 'UTF8')), 'hex')))
  for update);
  if v_session.id is null then return null; end if;
  if p_proof is null or p_proof is distinct from s5_private.recovery_proof(
    v_session.id, p_document_id, p_version, p_origin_id, p_attempt_id) then return null; end if;

  v_origin := (select p from public.paragraphs p
  join public.documents d on d.id = p.document_id and d.version = p.version
  where p.id = p_origin_id and p.document_id = v_session.document_id and p.version = p_version
    and (d.kind = 'test' or d.owner_id = auth.uid()
      or (auth.uid() is null and d.owner_id is null and d.kind = 'private')));
  if v_origin.id is null then return null; end if;

  v_now := clock_timestamp();
  v_status := case p_action when 'attempt' then 'returning' when 'success' then 'returned'
    when 'fail' then 'return_failed' else 'cancelled' end;
  v_event := case p_action when 'attempt' then 'return_attempt' when 'success' then 'return_success'
    when 'fail' then 'return_fail' else 'recovery_cancel' end;

  if v_session.owner_id is not null then
    v_recovery := (select r from public.recoveries r
    where r.id = p_attempt_id and r.session_id = v_session.id and r.origin_paragraph_id = v_origin.id
    for update);
    if v_recovery.id is null then return null; end if;
    -- A repeated terminal response is safe after a lost response.
    if v_recovery.status = v_status and v_status in ('returned', 'cancelled', 'return_failed') then
      return jsonb_build_object('status', v_status, 'recorded', false, 'duplicate', true,
        'originOffset', v_recovery.origin_offset,
        'feedbackProof', case when v_status = 'returned' then s5_private.feedback_proof(v_session.id, p_document_id, p_version, p_origin_id, p_attempt_id) else null end);
    end if;
    if not (
        (p_action = 'attempt' and v_recovery.status in ('started', 'return_failed', 'returning'))
        or (p_action in ('success', 'fail') and v_recovery.status = 'returning')
        or (p_action = 'cancel' and v_recovery.status in ('started', 'returning', 'return_failed'))
    ) then return null; end if;
    update public.recoveries set status = v_status,
      returned_at = case when v_status = 'returned' then v_now else null end
    where id = v_recovery.id;
  end if;

  -- Anonymous result state remains in the tab; only consented non-position events
  -- are written. The client reports visual restoration, not cognitive recovery.
  v_consent := (select id from public.consents
  where subject_id = v_session.id and type = 'analytics' and version = '1' and withdrawn_at is null);
  if v_consent is not null and v_session.condition = 'normal'
    and exists (select 1 from public.documents d where d.id = v_session.document_id and d.kind = 'test')
    and exists (select 1 from cron.job where jobname = 'huddling-s3-expire-events' and active) then
    delete from public.events where expires_at <= v_now;
    insert into public.events(pseudo_id, session_id, attempt_id, type, occurred_at, received_at, condition, status, path, expires_at)
    values (v_consent, v_session.id, p_attempt_id, v_event, v_now, v_now, 'normal', v_status, 'manual', v_now + interval '90 days');
    v_recorded := true;
  end if;
  return jsonb_build_object('status', v_status, 'recorded', v_recorded,
    'originOffset', case when v_session.owner_id is not null then v_recovery.origin_offset else null end,
    'feedbackProof', case when v_status = 'returned' then s5_private.feedback_proof(v_session.id, p_document_id, p_version, p_origin_id, p_attempt_id) else null end);
end;
$return_s6$;

create function public.recovery_feedback_s7(
  p_session_id uuid, p_tab_token text, p_document_id uuid, p_version integer,
  p_origin_id uuid, p_attempt_id uuid, p_feedback_proof text, p_choice text
) returns jsonb language plpgsql security definer set search_path = '' as $feedback_s7$
declare
  v_session public.sessions%rowtype;
  v_consent uuid;
  v_now timestamptz;
  v_started timestamptz;
  v_duration bigint;
  v_event public.events%rowtype;
begin
  if p_choice is null or p_choice not in ('ready', 'difficult') then
    raise exception 'Invalid feedback choice' using errcode = '22023';
  end if;
  v_session := (select s from public.sessions s
  where s.id = p_session_id and s.document_id = p_document_id
    and s.status = 'active' and s.condition <> 'baseline'
    and s.last_active_at > now() - interval '24 hours'
    and ((auth.uid() is not null and s.owner_id = auth.uid())
      or (auth.uid() is null and s.owner_id is null and length(p_tab_token) = 72
        and s.token_hash = encode(sha256(convert_to(p_tab_token, 'UTF8')), 'hex')))
  for update);
  if v_session.id is null then return null; end if;
  if p_feedback_proof is null or p_feedback_proof is distinct from s5_private.feedback_proof(
    v_session.id, p_document_id, p_version, p_origin_id, p_attempt_id) then return null; end if;
  if not exists (
    select 1 from public.paragraphs p join public.documents d on d.id = p.document_id and d.version = p.version
    where p.id = p_origin_id and p.document_id = v_session.document_id and p.version = p_version
      and (d.kind = 'test' or d.owner_id = auth.uid()
        or (auth.uid() is null and d.owner_id is null and d.kind = 'private'))
  ) then return null; end if;
  if v_session.owner_id is not null and not exists (
    select 1 from public.recoveries r where r.id = p_attempt_id and r.session_id = v_session.id
      and r.origin_paragraph_id = p_origin_id and r.status = 'returned'
  ) then return null; end if;

  -- Explicit choices only. Skip and non-response never generate analytics.
  -- If consent did not cover the start, never infer a duration from other data.
  v_consent := (select id from public.consents
  where subject_id = v_session.id and type = 'analytics' and version = '1' and withdrawn_at is null);
  if v_consent is null or v_session.condition <> 'normal'
    or not exists (select 1 from public.documents d where d.id = v_session.document_id and d.kind = 'test')
    or not exists (select 1 from cron.job where jobname = 'huddling-s3-expire-events' and active) then
    return jsonb_build_object('choice', p_choice, 'recorded', false, 'durationMs', null);
  end if;

  v_now := clock_timestamp();
  delete from public.events where expires_at <= v_now;
  v_event := (select e from public.events e where e.session_id = v_session.id
    and e.attempt_id = p_attempt_id and e.type = 'recovery_feedback');
  if v_event.id is not null then
    -- First choice wins; consent must also match before returning stored metrics.
    if v_event.pseudo_id <> v_consent then
      return jsonb_build_object('choice', p_choice, 'recorded', false, 'durationMs', null);
    end if;
    return jsonb_build_object('choice', v_event.status, 'recorded', true,
      'durationMs', v_event.recovery_duration_ms);
  end if;
  if p_choice = 'ready' then
    v_started := (select min(occurred_at) from public.events e
    where e.session_id = v_session.id and e.attempt_id = p_attempt_id
      and e.pseudo_id = v_consent and e.type = 'recovery_start'
      and e.occurred_at <= v_now);
    if v_started is not null then
      v_duration := floor(extract(epoch from (v_now - v_started)) * 1000)::bigint;
    end if;
  end if;
  insert into public.events(pseudo_id, session_id, attempt_id, type, occurred_at, received_at, condition,
    status, path, expires_at, recovery_duration_ms)
  values (v_consent, v_session.id, p_attempt_id, 'recovery_feedback', v_now, v_now, 'normal',
    p_choice, 'manual', v_now + interval '90 days', v_duration);
  return jsonb_build_object('choice', p_choice, 'recorded', true, 'durationMs', v_duration);
end;
$feedback_s7$;
revoke all on function public.recovery_feedback_s7(uuid, text, uuid, integer, uuid, uuid, text, text) from public;
grant execute on function public.recovery_feedback_s7(uuid, text, uuid, integer, uuid, uuid, text, text) to anon, authenticated;
commit;
