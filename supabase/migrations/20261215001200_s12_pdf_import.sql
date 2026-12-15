begin;
alter table public.documents drop constraint documents_source_type_check,
  add constraint documents_source_type_check check (source_type in ('txt','url','pdf'));
alter table public.paragraphs add column source_page integer check (source_page between 1 and 50);
-- The existing owner-only RLS and active anonymous token checks stay in force.
-- PDF source bytes are never saved; only the extracted text and page number are stored.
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
      or (type = 'content_import_success' and status in ('txt','url','pdf'))))
  );

create function public.import_pdf_s12(p_title text, p_paragraphs jsonb, p_measure boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $import_pdf$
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
      where jsonb_typeof(x.value) is distinct from 'object'
        or jsonb_typeof(x.value->'text') is distinct from 'string'
        or length(btrim(x.value->>'text')) = 0
        or octet_length(x.value->>'text') > 20000
        or jsonb_typeof(x.value->'sourcePage') is distinct from 'number'
        or (x.value->>'sourcePage') !~ '^([1-9]|[1-4][0-9]|50)$') then
    raise exception 'Invalid paragraph data' using errcode = '22023';
  end if;
  if exists (select 1 from (
    select (x.value->>'sourcePage')::integer as page,
      lag((x.value->>'sourcePage')::integer) over (order by x.ordinal) as previous_page
    from jsonb_array_elements(p_paragraphs) with ordinality x(value,ordinal)
  ) ordered_pages where page < previous_page) then
    raise exception 'PDF page order is invalid' using errcode='22023';
  end if;
  if v_owner is null then
    v_token := gen_random_uuid()::text || gen_random_uuid()::text;
  end if;
  insert into public.documents(id,owner_id,kind,version,title,source_type,expires_at)
  values (v_doc,v_owner,'private',1,p_title,'pdf',case when v_owner is null then v_now + interval '24 hours' else null end);
  insert into public.paragraphs(document_id,version,ordinal,text,source_page)
  select v_doc,1,x.ordinal::integer,x.value->>'text',(x.value->>'sourcePage')::integer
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
      values(v_consent,v_session,'content_import_success',v_now,v_now,'normal','pdf',v_now + interval '90 days');
    end if;
  end if;
  v_paragraphs := (select jsonb_agg(jsonb_build_object('id',p.id,'ordinal',p.ordinal,'text',p.text,'sourcePage',p.source_page) order by p.ordinal)
    from public.paragraphs p where p.document_id=v_doc and p.version=1);
  return jsonb_build_object('document',jsonb_build_object('id',v_doc,'title',p_title,'version',1),
    'paragraphs',v_paragraphs,'sessionId',v_session,'tabToken',v_token,'analyticsGranted',v_granted);
end;
$import_pdf$;
revoke all on function public.import_pdf_s12(text,jsonb,boolean) from public;
grant execute on function public.import_pdf_s12(text,jsonb,boolean) to anon,authenticated;


do $s12_verify$
declare v_read jsonb; v_doc uuid; v_session uuid; v_token text; v_result jsonb;
begin
  begin
    v_read := public.import_pdf_s12('S12 test','[{"text":"첫 문단","sourcePage":1},{"text":"둘째 문단","sourcePage":2}]'::jsonb,false);
    v_doc := (v_read->'document'->>'id')::uuid;
    v_session := (v_read->>'sessionId')::uuid;
    v_token := v_read->>'tabToken';
    if v_read->'paragraphs'->0->>'text' is distinct from '첫 문단'
      or v_read->'paragraphs'->1->>'text' is distinct from '둘째 문단'
      or v_read->'paragraphs'->0->>'sourcePage' is distinct from '1'
      or v_read->'paragraphs'->1->>'sourcePage' is distinct from '2'
      or public.open_reading_s2(v_doc,null) is not null
      or exists(select 1 from public.events where session_id=v_session)
      then raise exception 'S12 order, page, access or consent test failed'; end if;
    begin
      perform public.import_pdf_s12('Bad page','[{"text":"A","sourcePage":51}]'::jsonb,false);
      raise exception 'S12 invalid page was accepted';
    exception when sqlstate '22023' then null;
    end;
    v_result := public.reading_session_s8(v_session,v_token,v_doc,'end');
    if v_result->>'status' is distinct from 'ended' or exists(select 1 from public.documents where id=v_doc)
      then raise exception 'S12 cleanup test failed'; end if;
    raise exception 'S12 fixture rollback' using errcode='ZX012';
  exception when sqlstate 'ZX012' then null;
  end;
end;
$s12_verify$;
commit;
