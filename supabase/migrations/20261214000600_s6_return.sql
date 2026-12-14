begin;

alter table public.recoveries
  add column returned_at timestamptz,
  drop constraint recoveries_status_check,
  add constraint recoveries_status_check check (status in ('started', 'returning', 'return_failed', 'returned', 'cancelled')),
  add constraint recoveries_returned_at_check check ((status = 'returned') = (returned_at is not null));

alter table public.events drop constraint events_type_check,
  add constraint events_type_check check (type in ('test_action', 'recovery_start', 'paragraph_select',
    'return_attempt', 'return_success', 'return_fail', 'recovery_cancel'));
alter table public.events drop constraint events_status_check,
  add constraint events_status_check check (
    (type = 'test_action' and status = 'test')
    or (type = 'recovery_start' and status = 'started' and attempt_id is not null and path = 'manual')
    or (type = 'paragraph_select' and status = 'selected' and attempt_id is not null and path = 'manual')
    or (attempt_id is not null and path = 'manual' and (
      (type = 'return_attempt' and status = 'returning')
      or (type = 'return_success' and status = 'returned')
      or (type = 'return_fail' and status = 'return_failed')
      or (type = 'recovery_cancel' and status = 'cancelled')))
  );

-- A failed return can be followed by retry or further exploration. Preserve S5's
-- other checks; no anonymous origin is persisted.
create or replace function public.navigate_recovery_s5(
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
      and r.status in ('started', 'return_failed')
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

create function public.return_recovery_s6(
  p_session_id uuid, p_tab_token text, p_document_id uuid, p_version integer,
  p_origin_id uuid, p_attempt_id uuid, p_proof text, p_action text
) returns jsonb language plpgsql security definer set search_path = '' as $$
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
    v_session.id, p_document_id, p_version, p_origin_id, p_attempt_id) then return null; end if;

  select p.* into v_origin from public.paragraphs p
  join public.documents d on d.id = p.document_id and d.version = p.version
  where p.id = p_origin_id and p.document_id = v_session.document_id and p.version = p_version
    and (d.kind = 'test' or d.owner_id = auth.uid()
      or (auth.uid() is null and d.owner_id is null and d.kind = 'private'));
  if not found then return null; end if;

  v_now := clock_timestamp();
  v_status := case p_action when 'attempt' then 'returning' when 'success' then 'returned'
    when 'fail' then 'return_failed' else 'cancelled' end;
  v_event := case p_action when 'attempt' then 'return_attempt' when 'success' then 'return_success'
    when 'fail' then 'return_fail' else 'recovery_cancel' end;

  if v_session.owner_id is not null then
    select * into v_recovery from public.recoveries r
    where r.id = p_attempt_id and r.session_id = v_session.id and r.origin_paragraph_id = v_origin.id
    for update;
    if not found then return null; end if;
    -- A repeated terminal response is safe after a lost response.
    if v_recovery.status = v_status and v_status in ('returned', 'cancelled', 'return_failed') then
      return jsonb_build_object('status', v_status, 'recorded', false, 'duplicate', true,
        'originOffset', v_recovery.origin_offset);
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
  select id into v_consent from public.consents
  where subject_id = v_session.id and type = 'analytics' and version = '1' and withdrawn_at is null;
  if v_consent is not null and v_session.condition = 'normal'
    and exists (select 1 from public.documents d where d.id = v_session.document_id and d.kind = 'test')
    and exists (select 1 from cron.job where jobname = 'huddling-s3-expire-events' and active) then
    delete from public.events where expires_at <= v_now;
    insert into public.events(pseudo_id, session_id, attempt_id, type, occurred_at, received_at, condition, status, path, expires_at)
    values (v_consent, v_session.id, p_attempt_id, v_event, v_now, v_now, 'normal', v_status, 'manual', v_now + interval '90 days');
    v_recorded := true;
  end if;
  return jsonb_build_object('status', v_status, 'recorded', v_recorded,
    'originOffset', case when v_session.owner_id is not null then v_recovery.origin_offset else null end);
end;
$$;
revoke all on function public.return_recovery_s6(uuid, text, uuid, integer, uuid, uuid, text, text) from public;
grant execute on function public.return_recovery_s6(uuid, text, uuid, integer, uuid, uuid, text, text) to anon, authenticated;
commit;
