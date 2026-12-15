begin;
alter table public.documents drop constraint documents_source_type_check,
  add constraint documents_source_type_check check (source_type in ('txt','url','pdf','docx'));
-- The existing owner-only RLS and active anonymous token checks stay in force.
-- Only extracted text is saved. No source bytes or filenames are sent to analytics.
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
      or (type = 'recovery_feedback' and status in ('ready','difficult'))))
    or (attempt_id is null and path is null and (
      (type = 'session_end' and status = 'ended') or (type = 'session_expired' and status = 'expired')
      or (type = 'content_import_success' and status in ('txt','url','pdf','docx'))))
  );

create function public.import_docx_s13(p_title text, p_paragraphs jsonb, p_measure boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $import_docx$
declare
  v_doc uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_owner uuid := auth.uid();
  v_token text;
  v_consent uuid;
  v_now timestamptz := clock_timestamp();
  v_granted boolean := false;
  v_paragraphs jsonb;
begin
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
  if v_owner is null then
    v_token := gen_random_uuid()::text || gen_random_uuid()::text;
  end if;
  insert into public.documents(id,owner_id,kind,version,title,source_type,expires_at)
  values (v_doc,v_owner,'private',1,p_title,'docx',case when v_owner is null then v_now + interval '24 hours' else null end);
  insert into public.paragraphs(document_id,version,ordinal,text)
  select v_doc,1,x.ordinal::integer,x.value #>> '{}'
  from jsonb_array_elements(p_paragraphs) with ordinality x(value,ordinal);
  insert into public.sessions(id,document_id,owner_id,token_hash,last_active_at)
  values (v_session,v_doc,v_owner,case when v_token is not null then encode(sha256(convert_to(v_token,'UTF8')),'hex') end,v_now);

  if p_measure is true then
    insert into public.consents(subject_id,type,version,granted_at)
    values(v_session,'analytics','1',v_now) returning id into v_consent;
    v_granted := true;
    if exists (select 1 from cron.job where jobname = 'huddling-s3-expire-events' and active) then
      delete from public.events where expires_at <= v_now;
      insert into public.events(pseudo_id,session_id,type,occurred_at,received_at,condition,status,expires_at)
      values(v_consent,v_session,'content_import_success',v_now,v_now,'normal','docx',v_now + interval '90 days');
    end if;
  end if;
  v_paragraphs := (select jsonb_agg(jsonb_build_object('id',p.id,'ordinal',p.ordinal,'text',p.text) order by p.ordinal)
    from public.paragraphs p where p.document_id=v_doc and p.version=1);
  return jsonb_build_object('document',jsonb_build_object('id',v_doc,'title',p_title,'version',1),
    'paragraphs',v_paragraphs,'sessionId',v_session,'tabToken',v_token,'analyticsGranted',v_granted);
end;
$import_docx$;
revoke all on function public.import_docx_s13(text,jsonb,boolean) from public;
grant execute on function public.import_docx_s13(text,jsonb,boolean) to anon,authenticated;

do $s13_verify$
declare v_read jsonb; v_doc uuid; v_session uuid; v_result jsonb;
begin
  begin
    v_read := public.import_docx_s13('S13 test','["first","second"]'::jsonb,false);
    v_doc := (v_read->'document'->>'id')::uuid;
    v_session := (v_read->>'sessionId')::uuid;
    if v_read->'paragraphs'->0->>'text' is distinct from 'first'
      or v_read->'paragraphs'->1->>'text' is distinct from 'second'
      or public.open_reading_s2(v_doc,null) is not null
      or not exists(select 1 from public.documents where id=v_doc and kind='private' and source_type='docx')
      or exists(select 1 from public.events where session_id=v_session)
      then raise exception 'S13 order, access or consent test failed'; end if;
    v_result := public.reading_session_s8(v_session,v_read->>'tabToken',v_doc,'end');
    if v_result->>'status' is distinct from 'ended' or exists(select 1 from public.documents where id=v_doc)
      then raise exception 'S13 cleanup test failed'; end if;
    raise exception 'S13 fixture rollback' using errcode='ZX013';
  exception when sqlstate 'ZX013' then null;
  end;
end;
$s13_verify$;
commit;
