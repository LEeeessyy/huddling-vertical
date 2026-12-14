begin;

-- S3 only: consent is scoped to the current reading session.
create table public.consents (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.sessions(id) on delete cascade,
  type text not null check (type = 'analytics'),
  version text not null check (version = '1'),
  granted_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  check (withdrawn_at is null or withdrawn_at >= granted_at)
);
create unique index consents_one_active on public.consents(subject_id, type)
where withdrawn_at is null;

create table public.events (
  id uuid primary key default gen_random_uuid(),
  pseudo_id uuid not null,
  session_id uuid not null,
  attempt_id uuid,
  type text not null check (type = 'test_action'),
  occurred_at timestamptz not null,
  received_at timestamptz not null,
  condition text not null check (condition = 'normal'),
  status text not null check (status = 'test'),
  path text check (path in ('manual', 'ai')),
  expires_at timestamptz not null,
  check (expires_at = received_at + interval '90 days')
);
create index events_expires_at on public.events(expires_at);
alter table public.consents enable row level security;
alter table public.events enable row level security;
revoke all on public.consents, public.events from public, anon, authenticated;

-- Approved operators can be granted this role by a database administrator.
-- It exposes only the allowlisted, unexpired event columns, never consent mappings.
create role huddling_measurement_reader nologin;
grant usage on schema public to huddling_measurement_reader;
grant select on public.events to huddling_measurement_reader;
create policy events_approved_read on public.events for select
to huddling_measurement_reader using (expires_at > now());

-- Install scheduled deletion before accepting any events.
create extension if not exists pg_cron;
select cron.schedule('huddling-s3-expire-events', '0 * * * *',
  'delete from public.events where expires_at <= now()');

create function public.measurement_s3(
  p_session_id uuid, p_tab_token text, p_version text, p_action text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_session public.sessions%rowtype;
  v_consent public.consents%rowtype;
  v_now timestamptz;
begin
  if p_version is distinct from '1' or p_action is null
     or p_action not in ('grant', 'decline', 'withdraw', 'test') then
    raise exception 'Invalid measurement request' using errcode = '22023';
  end if;

  -- Serializes consent changes and event writes to prevent a withdrawal race.
  select * into v_session from public.sessions s
  where s.id = p_session_id and s.status = 'active'
    and s.last_active_at > now() - interval '24 hours'
    and (
      (auth.uid() is not null and s.owner_id = auth.uid())
      or (s.owner_id is null and auth.uid() is null and length(p_tab_token) = 72
        and s.token_hash = encode(sha256(convert_to(p_tab_token, 'UTF8')), 'hex'))
    )
  for update;
  if not found then return null; end if;

  select * into v_consent from public.consents c
  where c.subject_id = v_session.id and c.type = 'analytics' and c.withdrawn_at is null;
  v_now := clock_timestamp();

  if p_action = 'grant' then
    if v_consent.id is null then
      insert into public.consents(subject_id, type, version, granted_at)
      values (v_session.id, 'analytics', p_version, v_now);
    end if;
    return jsonb_build_object('granted', true);
  elsif p_action in ('decline', 'withdraw') then
    update public.consents set withdrawn_at = v_now
    where subject_id = v_session.id and type = 'analytics' and withdrawn_at is null;
    return jsonb_build_object('granted', false);
  end if;

  if v_consent.id is null or v_consent.version <> p_version then
    return jsonb_build_object('granted', false, 'recorded', false);
  end if;

  -- S3 records only explicit synthetic test actions, never real research data.
  if v_session.condition <> 'normal' or not exists (
    select 1 from public.documents d where d.id = v_session.document_id and d.kind = 'test'
  ) then
    return jsonb_build_object('granted', true, 'recorded', false);
  end if;
  -- Do not accept logs if scheduled retention is disabled.
  if not exists (select 1 from cron.job where jobname = 'huddling-s3-expire-events' and active) then
    raise exception 'Retention unavailable';
  end if;
  delete from public.events where expires_at <= v_now;
  insert into public.events(pseudo_id, session_id, type, occurred_at, received_at, condition, status, expires_at)
  values (v_consent.id, v_session.id, 'test_action', v_now, v_now, 'normal', 'test', v_now + interval '90 days');
  return jsonb_build_object('granted', true, 'recorded', true);
end;
$$;
revoke all on function public.measurement_s3(uuid, text, text, text) from public;
grant execute on function public.measurement_s3(uuid, text, text, text) to anon, authenticated;
commit;
