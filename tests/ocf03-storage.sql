-- Run against a disposable database after applying the project migrations.
-- Fixture data is rolled back even on success.
begin;
do $test$
declare
  v_owner uuid := gen_random_uuid();
  v_request uuid := gen_random_uuid();
  v_failed uuid := gen_random_uuid();
  v_expires bigint := floor(extract(epoch from clock_timestamp())) + 300;
  v_documents bigint := (select count(*) from public.documents);
  v_sessions bigint := (select count(*) from public.sessions);
  v_events bigint := (select count(*) from public.events where type = 'content_import_success');
  v_read jsonb;
begin
  if has_function_privilege('anon','public.import_verified_txt_ocf03(uuid,bigint,uuid,text,text,jsonb,boolean)','EXECUTE')
    or has_function_privilege('authenticated','public.import_verified_txt_ocf03(uuid,bigint,uuid,text,text,jsonb,boolean)','EXECUTE')
    or exists (
      select 1 from pg_proc p join pg_namespace n on p.pronamespace = n.oid
      where n.nspname = 'public'
        and p.proname in ('import_txt_s10','import_url_s11','import_pdf_s12','import_docx_s13')
        and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE'))
    ) then raise exception 'Browser role could write'; end if;

  insert into auth.users(id) values (v_owner);
  set local role service_role;
  v_read := public.import_verified_txt_ocf03(v_request,v_expires,v_owner,'Text',E'첫 문장\n둘째 문장',
    '["첫 문장","둘째 문장"]',false);
  if v_read->'paragraphs'->0->>'text' is distinct from '첫 문장'
    or v_read->'paragraphs'->1->>'text' is distinct from '둘째 문장'
    or v_read->>'tabToken' is not null then raise exception 'Owner or text changed'; end if;
  if public.import_verified_txt_ocf03(v_request,v_expires,v_owner,'Text',E'첫 문장\n둘째 문장',
    '["첫 문장","둘째 문장"]',false) is not null then raise exception 'Duplicate accepted'; end if;
  begin
    perform public.import_verified_txt_ocf03(v_failed,v_expires,null,'Rollback',E'A\nB',
      '["B","A"]',true);
    raise exception 'Changed sequence accepted';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.import_verified_txt_ocf03(gen_random_uuid(),v_expires-1000,null,'Expired','A','["A"]',true);
    raise exception 'Expired confirmation accepted';
  exception when sqlstate '22023' then null;
  end;
  reset role;
  if not exists(select 1 from public.documents where id=(v_read->'document'->>'id')::uuid and owner_id=v_owner)
    or (select count(*) from public.documents) <> v_documents+1
    or (select count(*) from public.sessions) <> v_sessions+1
    or (select count(*) from public.events where type = 'content_import_success') <> v_events
    or exists(select 1 from s5_private.ocf03_import_receipts where request_id=v_failed) then
    raise exception 'Unexpected write after rollback, replay or declined measurement';
  end if;
  set local role service_role;
  v_read := public.import_verified_txt_ocf03(gen_random_uuid(),v_expires,null,'Guest','A','["A"]',true);
  if length(coalesce(v_read->>'tabToken','')) <> 72 then raise exception 'Guest token missing'; end if;
  reset role;
  if exists (select 1 from cron.job where jobname='huddling-s3-expire-events' and active)
    and (select count(*) from public.events where type = 'content_import_success') <> v_events+1 then
    raise exception 'Consented event missing';
  end if;
end;
$test$;
rollback;
