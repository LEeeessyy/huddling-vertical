begin;

create table public.recoveries (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  origin_paragraph_id uuid not null references public.paragraphs(id) on delete cascade,
  origin_offset double precision not null check (origin_offset >= 0 and origin_offset <= 1),
  status text not null default 'started' check (status = 'started'),
  started_at timestamptz not null default now()
);
alter table public.recoveries enable row level security;
revoke all on public.recoveries from public, anon, authenticated;
grant select on public.recoveries to authenticated;
create policy recoveries_owner_read on public.recoveries for select to authenticated
using (exists (select 1 from public.sessions s
  where s.id = session_id and s.owner_id = (select auth.uid())));

-- Extend the S3 allowlist only for the S4 event.
alter table public.events drop constraint events_type_check,
  add constraint events_type_check check (type in ('test_action', 'recovery_start'));
alter table public.events drop constraint events_status_check,
  add constraint events_status_check check (
    (type = 'test_action' and status = 'test')
    or (type = 'recovery_start' and status = 'started' and attempt_id is not null and path = 'manual')
  );

-- The session lock also serializes with S3 consent changes.
create function public.start_recovery_s4(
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
    'previous', jsonb_build_object('id', v_previous.id, 'ordinal', v_previous.ordinal, 'text', v_previous.text),
    'recorded', v_recorded);
end;
$$;
revoke all on function public.start_recovery_s4(uuid, text, uuid, integer, uuid, double precision) from public;
grant execute on function public.start_recovery_s4(uuid, text, uuid, integer, uuid, double precision) to anon, authenticated;
commit;
