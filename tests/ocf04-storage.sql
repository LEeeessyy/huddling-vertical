-- Run after migrations in a disposable DB. All test rows are rolled back.
begin;
do $test$
declare
  v_owner uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_request uuid := gen_random_uuid();
  v_exp bigint := floor(extract(epoch from clock_timestamp())) + 300;
  v_count bigint := (select count(*) from public.documents);
  v_sessions bigint := (select count(*) from public.sessions);
  v_events bigint := (select count(*) from public.events);
  v_data jsonb;
  v_read jsonb;
  v_legacy jsonb;
  v_doc uuid;
  v_guest uuid;
  v_session uuid;
  v_token text;
  v_pid uuid;
  v_bad jsonb;
  v_content jsonb := '{
    "schemaVersion":1,
    "source":{"url":"https://example.org/flow","author":"Fixture author","publishedAt":"2026-12-23"},
    "blocks":[
      {"id":"p","ordinal":1,"kind":"paragraph","locator":"article/1","text":"At dawn the gauge recorded 12 mm of rain in the valley."},
      {"id":"fig","ordinal":2,"kind":"figure","locator":"article/2"},
      {"id":"img","ordinal":3,"kind":"image","parentId":"fig","locator":"article/2/img","src":"rain.png","alt":"Rain bars","assetDigest":"fixture"},
      {"id":"cap","ordinal":4,"kind":"caption","parentId":"fig","locator":"article/2/caption","text":"Rain in mm: 12, 18."},
      {"id":"p2","ordinal":5,"kind":"paragraph","locator":"article/3","text":"By noon the same gauge recorded 18 mm of rain in the valley."},
      {"id":"t","ordinal":6,"kind":"table","locator":"article/4"},
      {"id":"head","ordinal":7,"kind":"cell","parentId":"t","locator":"article/4/1/1","row":1,"column":1,"rowSpan":1,"colSpan":1,"header":true,"group":"head","headers":[],"text":"mm"},
      {"id":"cell","ordinal":8,"kind":"cell","parentId":"t","locator":"article/4/2/1","row":2,"column":1,"rowSpan":1,"colSpan":1,"header":false,"group":"body","headers":["head"],"text":"18"}
    ]}'::jsonb;
  v_plain jsonb := '{"schemaVersion":1,"source":{},"blocks":[{"id":"1","ordinal":1,"kind":"paragraph","locator":"line/1","text":"Hello"}]}';
  v_original text := E'At dawn the gauge recorded 12 mm of rain in the valley.\nRain in mm: 12, 18.\nBy noon the same gauge recorded 18 mm of rain in the valley.\nmm\n18';
begin
  if has_table_privilege('anon','s5_private.content_blocks','SELECT')
     or has_table_privilege('authenticated','s5_private.document_content','SELECT')
     or has_function_privilege('anon','public.import_verified_content_ocf04(uuid,bigint,uuid,text,text,text,jsonb,boolean)','EXECUTE')
     or has_function_privilege('authenticated','public.import_verified_content_ocf04(uuid,bigint,uuid,text,text,text,jsonb,boolean)','EXECUTE')
     or has_function_privilege('anon','s5_private.read_content_ocf04(uuid,integer)','EXECUTE') then
    raise exception 'Storage grants bypass application checks';
  end if;

  -- Simulate the state before OCF-04, with the old server role storage call.
  set local role service_role;
  v_legacy := public.import_verified_txt_ocf03(gen_random_uuid(),v_exp,null,'Legacy','Old line','["Old line"]',false);
  reset role;
  v_read := public.open_reading_ocf04((v_legacy->'document'->>'id')::uuid,v_legacy->>'tabToken');
  if v_read ? 'content' or v_read->'paragraphs' is distinct from v_legacy->'paragraphs' then
    raise exception 'Legacy read response changed';
  end if;

  insert into auth.users(id) values (v_owner),(v_other);
  foreach v_bad in array array[
    jsonb_set(v_content,'{blocks,1,ordinal}','1'),
    jsonb_set(v_content,'{blocks,2,parentId}','"missing"'),
    jsonb_set(v_content,'{blocks,7,headers}','["missing"]')
  ] loop
    begin
      set local role service_role;
      perform public.import_verified_content_ocf04(v_request,v_exp,v_owner,'Bad',v_original,'url',v_bad,true);
      raise exception 'Invalid content was accepted';
    exception when sqlstate '22023' then null;
    end;
  end loop;
  if (select count(*) from public.documents) <> v_count+1 or
     (select count(*) from public.sessions) <> v_sessions+2 or
     (select count(*) from public.events) <> v_events or
     exists(select 1 from s5_private.ocf03_import_receipts where request_id=v_request) then
    raise exception 'Invalid content left writes behind';
  end if;

  set local role service_role;
  v_data := public.import_verified_content_ocf04(v_request,v_exp,v_owner,'Flow',v_original,'url',v_content,true);
  if public.import_verified_content_ocf04(v_request,v_exp,v_owner,'Flow',v_original,'url',v_content,true) is not null then
    raise exception 'Repeated confirmation created a document';
  end if;
  reset role;
  v_doc := (v_data->'document'->>'id')::uuid;
  if v_data->'content' is distinct from v_content
     or v_data->'blockParagraphIds'->>'cap' is distinct from v_data->'paragraphs'->1->>'id'
     or v_data->'blockParagraphIds' ? 'img' then raise exception 'Write round trip differed'; end if;
  if exists (select 1 from cron.job where jobname='huddling-s3-expire-events' and active)
     and not exists(select 1 from public.events where session_id=(v_data->>'sessionId')::uuid
        and type='content_import_success' and status='url') then raise exception 'Wrong event format'; end if;
  perform set_config('request.jwt.claim.sub',v_other::text,true);
  set local role authenticated;
  if public.open_reading_ocf04(v_doc,null) is not null then raise exception 'Cross-account read'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  set local role authenticated;
  v_read := public.open_reading_ocf04(v_doc,null);
  if v_read->'content' is distinct from v_content or v_read->'paragraphs' is distinct from v_data->'paragraphs'
     or v_read->'blockParagraphIds' is distinct from v_data->'blockParagraphIds' then
    raise exception 'Reopen changed content or paragraph IDs';
  end if;
  if not exists(select 1 from jsonb_array_elements(public.recent_readings_s18()) x where x->>'id'=v_doc::text) then
    raise exception 'Structured document missing from recent readings';
  end if;
  perform public.delete_reading_s19(v_doc);
  reset role;
  if exists(select 1 from s5_private.content_blocks where document_id=v_doc) or
     exists(select 1 from s5_private.document_content where document_id=v_doc) then raise exception 'Delete left blocks'; end if;

  perform set_config('request.jwt.claim.sub','',true);
  set local role service_role;
  v_data := public.import_verified_content_ocf04(gen_random_uuid(),v_exp,null,'Guest','Hello','txt',v_plain,false);
  reset role;
  v_guest := (v_data->'document'->>'id')::uuid;
  v_session := (v_data->>'sessionId')::uuid;
  v_token := v_data->>'tabToken';
  v_pid := (v_data->'paragraphs'->0->>'id')::uuid;
  set local role anon;
  if public.open_reading_ocf04(v_guest,null) is not null then raise exception 'Guest token bypass'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  set local role authenticated;
  if public.connect_reading_s16(v_session,v_token,v_guest,1,v_pid,0.5)->>'connected' is distinct from 'true' then
    raise exception 'Guest connection failed';
  end if;
  v_read := public.open_reading_ocf04(v_guest,null);
  if v_read->'content' is distinct from v_plain or v_read->'paragraphs'->0->>'id' is distinct from v_pid::text then
    raise exception 'Connected structure or anchor changed';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub','',true);
  set local role service_role;
  v_data := public.import_verified_content_ocf04(gen_random_uuid(),v_exp,null,'Expires','Hello','txt',v_plain,false);
  reset role;
  v_guest := (v_data->'document'->>'id')::uuid;
  update public.sessions set last_active_at=now()-interval '25 hours' where document_id=v_guest;
  set local role anon;
  if public.open_reading_ocf04(v_guest,v_data->>'tabToken') is not null then raise exception 'Expired token accepted'; end if;
  reset role;
  perform s5_private.expire_sessions_s8();
  perform s5_private.cleanup_documents_s8();
  if exists(select 1 from s5_private.document_content where document_id=v_guest) then raise exception 'Expiry left blocks'; end if;
end;
$test$;
rollback;
