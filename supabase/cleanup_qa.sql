-- 글잇 QA v1 cleanup / 별도 테스트 DB 전용.
-- seed_qa.sql에 사용한 동일한 테스트 계정 UUID를 설정.
begin;
do $qa$
declare
  v_owner uuid := null; -- 예: '테스트 계정 UUID'::uuid
  v_confirm_isolated boolean := false; -- 별도 테스트 DB 확인 후 true로 수정
  f record;
  v_doc uuid;
  v_ids uuid[] := array[]::uuid[];
  v_deleted bigint;
  v_event_deleted bigint;
begin
  if not v_confirm_isolated or v_owner is null then
    raise exception 'QA: 격리된 테스트 DB 및 테스트 계정 UUID를 확인하세요.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('geulit-qa-v1:' || v_owner::text, 0));
  perform set_config('geulit.qa_owner', v_owner::text, true);

  -- UUID, 동일 계정, 정확한 QA 제목, private/TXT/version 모두 검증.
  -- 접두어 또는 전체 계정 기준의 포괄 삭제 금지. 불일치 시 모두 롤백.
  for f in select * from (values
    ('work', '[QA] 좋은 문제 정의는 어떻게 만들어지는가'),
    ('humanities', '[QA] 우리는 왜 익숙한 풍경을 잊어버리는가'),
    ('tech', '[QA] 검색과 생성 사이, RAG의 작동 원리'),
    ('study', '[QA] 배운 것을 오래 기억하기 위한 학습 설계'),
    ('news', '[QA] 지역 도서관의 새로운 역할과 변화')
  ) as fixture(key,title)
  loop
    v_doc := md5('geulit-qa-v1:' || v_owner::text || ':doc:' || f.key)::uuid;
    perform 1 from public.documents where id=v_doc for update;
    if not found then continue; end if;
    if not exists (select 1 from public.documents d where d.id=v_doc and d.owner_id=v_owner
        and d.title=f.title and d.kind='private' and d.version=1 and d.source_type='txt'
        and d.expires_at is null) then
      raise exception 'QA: 문서 식별자/소유권 불일치, 삭제 중단 (%)', f.key;
    end if;
    perform 1 from public.sessions where document_id=v_doc for update;
    if exists (select 1 from public.sessions s where s.document_id=v_doc and s.owner_id is distinct from v_owner) then
      raise exception 'QA: 다른 계정의 세션이 있어 삭제 중단 (%)', f.key;
    end if;
    v_ids := array_append(v_ids,v_doc);
  end loop;

  -- S3 events에는 session_id FK가 없으므로 QA 문서 세션에 연결된 로그만 먼저 제거.
  -- 일반 사용자의 글·세션·이벤트에는 접근하지 않음.
  delete from public.events e using public.sessions s
    where e.session_id=s.id and s.document_id=any(v_ids) and s.owner_id=v_owner;
  get diagnostics v_event_deleted=row_count;
  -- S2/S3/S4 FK cascade가 QA 문단, 세션, recoveries, 세션별 consents를 제거.
  delete from public.documents d where d.id=any(v_ids) and d.owner_id=v_owner and d.kind='private';
  get diagnostics v_deleted=row_count;
  raise notice 'QA 삭제: 문서 %개, 연결된 이벤트 %개',v_deleted,v_event_deleted;
end;
$qa$;
select count(*) as remaining_qa_documents
from public.documents d
where d.id in (
  select md5('geulit-qa-v1:' || current_setting('geulit.qa_owner') || ':doc:' || f.key)::uuid
  from (values ('work'),('humanities'),('tech'),('study'),('news')) f(key)
);
commit;
