begin;

create table s5_private.ocf03_import_receipts (
  request_id uuid primary key,
  expires_at timestamptz not null
);
create index on s5_private.ocf03_import_receipts (expires_at);
revoke all on table s5_private.ocf03_import_receipts from public,anon,authenticated,service_role;

create function public.import_verified_txt_ocf03(
  p_request uuid, p_expires bigint, p_owner uuid, p_title text,
  p_original text, p_paragraphs jsonb, p_measure boolean
)
returns jsonb language plpgsql security definer
set search_path = ''
as $verified_txt$
declare
  v_now timestamptz := clock_timestamp();
  v_doc uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_token text;
  v_consent uuid;
  v_granted boolean := false;
  v_paragraphs jsonb;
  v_stored text;
  v_title text;
  v_count bigint;
begin
  if p_request is null or p_expires is null
    or p_expires <= extract(epoch from v_now)
    or p_expires > extract(epoch from v_now) + 600 then
    raise exception 'Invalid confirmation' using errcode = '22023';
  end if;
  if p_original is null or octet_length(p_original) > 2000000 then
    raise exception 'Invalid original' using errcode = '22023';
  end if;

  if p_title is null or char_length(p_title) not between 1 and 150
    or p_paragraphs is null or jsonb_typeof(p_paragraphs) <> 'array' then
    raise exception 'Invalid text document' using errcode = '22023';
  end if;
  if jsonb_array_length(p_paragraphs) not between 1 and 2000
    or octet_length(p_paragraphs::text) > 2200000
    or exists (select 1 from jsonb_array_elements(p_paragraphs) x(value)
      where jsonb_typeof(x.value) <> 'string' or length(btrim(x.value #>> '{}')) = 0
        or octet_length(x.value #>> '{}') > 20000) then
    raise exception 'Invalid paragraph data' using errcode = '22023';
  end if;

  delete from s5_private.ocf03_import_receipts where expires_at <= v_now;
  insert into s5_private.ocf03_import_receipts(request_id,expires_at)
    values (p_request,to_timestamp(p_expires))
    on conflict (request_id) do nothing;
  if not found then return null; end if;
  if p_expires <= extract(epoch from clock_timestamp()) then
    raise exception 'Confirmation expired before storage' using errcode = '22023';
  end if;

  -- The server verifies the owner before calling this service-role-only function.
  -- Preserve the existing ownership, session, expiry and consent contracts.
  if p_owner is null then
    v_token := gen_random_uuid()::text || gen_random_uuid()::text;
  end if;
  insert into public.documents(id,owner_id,kind,version,title,source_type,expires_at)
  values (v_doc,p_owner,'private',1,p_title,'txt',case when p_owner is null then v_now + interval '24 hours' else null end);
  insert into public.paragraphs(document_id,version,ordinal,text)
  select v_doc,1,x.ordinal::integer,x.value #>> '{}'
  from jsonb_array_elements(p_paragraphs) with ordinality x(value,ordinal);
  insert into public.sessions(id,document_id,owner_id,token_hash,last_active_at)
  values (v_session,v_doc,p_owner,case when v_token is not null then encode(sha256(convert_to(v_token,'UTF8')),'hex') end,v_now);

  select d.title into v_title from public.documents d
    where d.id = v_doc and d.version = 1 and d.owner_id is not distinct from p_owner;
  select string_agg(p.text,E'\n' order by p.ordinal),count(*) into v_stored,v_count
    from public.paragraphs p where p.document_id = v_doc and p.version = 1;
  if convert_to(v_stored,'UTF8') is distinct from convert_to(p_original,'UTF8')
    or convert_to(v_title,'UTF8') is distinct from convert_to(p_title,'UTF8')
    or v_count <> jsonb_array_length(p_paragraphs) then
    raise exception 'Original did not survive storage' using errcode = '22023';
  end if;
  if p_measure is true then
    insert into public.consents(subject_id,type,version,granted_at)
    values(v_session,'analytics','1',v_now) returning id into v_consent;
    v_granted := true;
    if exists (select 1 from cron.job where jobname = 'huddling-s3-expire-events' and active) then
      delete from public.events where expires_at <= v_now;
      insert into public.events(pseudo_id,session_id,type,occurred_at,received_at,condition,status,expires_at)
      values(v_consent,v_session,'content_import_success',v_now,v_now,'normal','txt',v_now + interval '90 days');
    end if;
  end if;
  v_paragraphs := (select jsonb_agg(jsonb_build_object('id',p.id,'ordinal',p.ordinal,'text',p.text) order by p.ordinal)
    from public.paragraphs p where p.document_id=v_doc and p.version=1);
  return jsonb_build_object('document',jsonb_build_object('id',v_doc,'title',p_title,'version',1),
    'paragraphs',v_paragraphs,'sessionId',v_session,'tabToken',v_token,'analyticsGranted',v_granted);
end;
$verified_txt$;
revoke all on function public.import_verified_txt_ocf03(uuid,bigint,uuid,text,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.import_verified_txt_ocf03(uuid,bigint,uuid,text,text,jsonb,boolean) to service_role;

commit;
