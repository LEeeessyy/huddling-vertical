-- 글잇 QA v1 / S1~S8, S10~S13. 별도 테스트 DB 전용. 자동 마이그레이션 아님.
-- 입력: 테스트 계정 UUID(auth.users.id), 격리 확인 true. 실제 계정/운영 DB 금지.
-- 모든 원문은 이 QA용으로 자체 작성한 창작 텍스트. 뉴스는 가상 기사.
begin;
do $qa$
declare
  v_owner uuid := null; -- 예: '테스트 계정 UUID'::uuid
  v_confirm_isolated boolean := false; -- 별도 테스트 DB 확인 후 true로 수정
  v_now timestamptz := clock_timestamp();
  f record;
  v_doc uuid;
  v_session uuid;
  v_recovery uuid;
  v_origin uuid;
  v_paragraphs text[];
  v_existing text[];
  v_status text;
begin
  if not v_confirm_isolated or v_owner is null then
    raise exception 'QA: 격리된 테스트 DB를 확인하고 테스트 계정 UUID 및 true를 설정하세요.';
  end if;
  if not exists (select 1 from auth.users where id = v_owner) then
    raise exception 'QA: 지정한 테스트 계정이 이 DB에 없습니다.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('geulit-qa-v1:' || v_owner::text, 0));
  perform set_config('geulit.qa_owner', v_owner::text, true);

  for f in select * from (values
    ('work', '[QA] 좋은 문제 정의는 어떻게 만들어지는가', 24, $article$제품 회의에서 새로운 기능을 제안하는 일은 쉽지만, 왜 그 기능이 필요한지 설명하는 일은 훨씬 어렵다. 기능은 해결책의 형태이고 문제 정의는 해결해야 할 상황에 대한 설명이다.
문제 정의는 정답을 선언하는 것이 아니라 팀이 같은 질문을 보도록 만드는 과정이다. 이 글에서는 가상의 예약 서비스 팀을 예로 들어 그 과정을 살펴본다.
관찰부터 시작하기
팀은 예약 화면에서 많은 사람이 날짜를 선택한 뒤 떠난다는 사실을 발견했다. 처음에는 달력의 디자인이 복잡해서 그렇다고 생각했지만, 로그만으로는 그 이유를 확인할 수 없었다.
관찰은 사람이 무엇을 했는지를 보여준다. 해석은 왜 그렇게 했는지에 대한 설명이다. 두 가지를 구별하지 않으면 가설이 사실처럼 굳어진다.
고객에게 화면을 공유하도록 부탁하자 일부 사용자는 예약 가능한 시간이 없어서 나갔고, 다른 사용자는 친구와 일정을 확인하려고 화면을 닫았다. 같은 이탈 행동에도 서로 다른 맥락이 있었다.
따라서 이탈률만으로 모든 사용자의 불편을 설명할 수 없었다.
팀은 관찰과 해석을 서로 다른 칸에 적었다. 날짜 선택 후 화면을 나갔다는 사실과 선택 과정이 어렵다는 추측을 분리하니 추가로 무엇을 확인해야 하는지가 보였다.
문제의 범위 정하기
모든 불편을 한 번에 해결하려 하면 목표가 흐려진다. 문제 정의에는 대상 사용자, 일이 발생하는 상황, 실제 어려움과 그 결과가 들어가야 한다.
예를 들어 친구와 함께 방문하려는 사용자가 예약 가능한 시간을 비교하지 못해 여러 번 달력을 확인한다는 문장은 비교적 구체적이다.
반면 예약 경험을 개선한다는 표현은 방향을 말할 뿐 무엇을 바꾸어야 할지 결정하기 어렵다. 문제 정의에는 해결책을 미리 넣지 않는 것도 중요하다.
가설과 지표 연결하기
이제 팀은 방문 가능한 시간대를 쉽게 비교할 수 있다면 예약 화면을 반복 확인하는 횟수가 감소할 것이라는 가설을 세웠다. 관찰한 어려움과 기대 행동이 연결되었다.
가설은 틀릴 수도 있다.
측정 지표로는 일정 비교를 시작한 사람 중 예약을 이어가는 비율과 같은 화면으로 돌아온 횟수를 후보로 삼았다. 다만 반복 방문이 모두 혼란 때문이라고 가정하지 않기로 했다.
그래서 사용자 인터뷰에서 예약을 미루게 된 이유도 함께 확인했다. 정량 지표는 변화의 규모를 보여주고 정성 자료는 변화가 생긴 맥락을 설명하는 데 도움을 준다.
효과가 없는 결과도 가치가 있다. 가설이 빗나갔다면 문제 정의를 다시 검토할 근거가 생기기 때문이다.
작은 실험 설계하기
처음부터 새 달력을 개발하는 대신, 기존 화면에 비교 가능한 시간 목록을 보여주는 간단한 시안을 만들었다. 기능 완성도보다 핵심 가설이 드러나는지를 우선 확인하기로 했다.
실험에서는 참여자가 스스로 생각하며 예약을 진행하도록 했다. 진행자가 어디를 눌러야 하는지 안내하면 기존 화면과 새 화면의 차이를 제대로 확인하기 어렵기 때문이다.
하지만 실험 참여자가 적다면 관찰 결과를 전체 사용자에게 일반화할 수 없다. 팀은 확인한 사실과 아직 모르는 점을 함께 기록했다.
문제 정의는 완료되는 문장이 아니라 갱신되는 문장이다.
관찰, 해석, 가설, 지표의 연결이 분명해지면 이해관계자와 의견이 다를 때에도 무엇을 근거로 결정할지 대화할 수 있다.$article$),
    ('humanities', '[QA] 우리는 왜 익숙한 풍경을 잊어버리는가', 20, $article$매일 출근하는 길에는 작은 오래된 문구점이 있다. 나는 그곳을 수백 번 지나쳤지만 어느 날 문이 닫혀 있는 것을 보고서야 간판의 색을 떠올렸다.
익숙한 풍경은 사라지기 전까지 기억 속에서 선명한 형태를 갖지 않는 듯하다. 반복해서 보았다는 사실과 자세히 기억한다는 사실은 다르다.
익숙함의 두 얼굴
익숙함은 우리에게 안도감을 준다. 계단의 높이와 길모퉁이의 위치를 익히면 매번 주변을 새롭게 판단하지 않아도 된다.
하지만 익숙함이 편안함을 주는 만큼 관찰의 폭을 좁힐 수도 있다. 목적지에 도착하는 것만 생각하면 길 위에 새로 생긴 작은 변화는 쉽게 지나친다.
나는 어느 토요일 일부러 평소와 반대 방향에서 문구점이 있던 길로 들어섰다. 같은 건물인데도 창문에 걸린 커튼, 보도 경계의 작은 풀, 빛이 들어오는 방향이 낯설게 느껴졌다. 길이 달라진 것이 아니라 시선이 달라진 것이다.
기억과 관심의 관계
기억을 완벽한 사진첩으로 생각하면 왜 일부 순간만 남는지 설명하기 어렵다. 우리가 기억하는 장면에는 당시의 관심과 감정, 나중에 부여한 의미도 스며 있다.
친구와 나눈 대화는 장소보다 말투가 먼저 떠오르기도 한다. 어떤 날은 나무 냄새가 오래전 산책의 기억을 불러낸다.
기억은 빈틈이 있는 기록이고 그 빈틈을 이해하는 일은 자신의 관심을 발견하는 일이기도 하다.
오래된 사진을 보면 사진에 담기지 않은 풍경이 더 궁금해진다. 촬영한 사람은 무엇 때문에 발걸음을 멈추었을까. 사진 밖의 순간은 어떤 소리를 가지고 있었을까.
주의 깊게 걷는 연습
나는 매일 새로운 길을 찾아다니지는 않는다. 다만 같은 길을 걷더라도 오늘만큼은 한 가지를 자세히 보고 싶다고 생각한다.
하루는 사라진 물건에, 다음 날에는 남아 있는 것에 관심을 둔다. 그 작은 선택 덕분에 익숙한 거리가 조금씩 다른 이야기를 들려준다.
주의는 억지로 모든 것을 기억하는 능력이 아니다. 무엇을 바라볼 것인지 선택하고, 선택하지 않은 것에는 여백을 남기는 태도에 가깝다.
물론 모든 순간이 특별할 필요는 없다.
피곤한 날에는 그저 집에 도착하는 것만으로 충분하다. 의미를 발견하지 못한 산책도 무의미한 것은 아니다.
익숙한 풍경을 다시 보는 일은 잊어버린 기억을 강제로 되찾는 일이 아니라 현재의 관심을 새롭게 확인하는 일일지도 모른다.
문구점이 있던 자리에는 아직 빈 창문이 남아 있다. 나는 이제 그 앞을 지날 때마다 잠깐 속도를 늦춘다.
그곳에 무엇이 다시 생길지는 모르지만, 적어도 이번에는 변화의 순간을 놓치지 않고 싶다.$article$),
    ('tech', '[QA] 검색과 생성 사이, RAG의 작동 원리', 26, $article$언어 모델에 회사 내부 문서를 바탕으로 질문하면 언제나 정확한 답이 나올까. 문서가 모델에 전달되지 않았거나 최신 내용이 없다면 그 답을 신뢰하기 어렵다.
검색 증강 생성이라는 이름의 RAG는 질문과 관련 있는 자료를 찾아 모델의 입력에 함께 제공하는 접근 방식이다.
검색과 생성의 역할
검색은 필요한 근거를 찾는 과정이고 생성은 그 근거를 바탕으로 답을 표현하는 과정이다. 두 역할을 구분하면 오류가 발생한 위치를 추적하기 쉽다.
검색 단계에서 엉뚱한 자료를 가져왔다면 모델이 그 내용을 잘 설명하더라도 사용자가 원하는 답이 되지 않는다.
반대로 적절한 자료를 찾았더라도 생성 단계에서 근거에 없는 내용을 덧붙일 수 있다. 검색 성공은 답변의 정확성을 보장하지 않는다.
문서 준비와 청크
긴 문서를 검색하려면 한 문서 전체를 하나의 항목으로 다루기보다 여러 부분으로 나누기도 한다. 여기에서는 나눈 텍스트 조각을 청크라고 부른다.
청크가 너무 길면 관련 없는 내용이 함께 검색될 수 있다. 너무 짧으면 문장의 의미를 이해하는 데 필요한 앞선 맥락이 사라질 수 있다.
예를 들어 서비스 이용 약관에서 예외 조건을 설명하는 문단은 직전 문단의 기본 조건과 연결되어야 뜻을 온전히 이해할 수 있다.
따라서 문단 경계, 제목, 앞뒤 관계 같은 구조 정보를 함께 유지하는 설계가 유용하다.
벡터와 키워드
검색 시스템은 단어의 일치 여부를 비교할 수 있고 문장의 표현을 숫자 벡터로 나타내어 유사성을 계산할 수도 있다. 벡터가 비슷하다는 사실은 의미가 관련 있을 가능성을 나타내지만 정답이라는 뜻은 아니다. 제품명이나 오류 코드처럼 정확한 표현이 중요한 질문에는 키워드 검색도 도움이 될 수 있다.
두 방식의 결과를 결합하는 방법도 있다.
가상의 사내 도움말 검색에서 휴가 신청 철회라는 표현은 예약 취소라는 문장과 일부 의미가 비슷하지만 실제 업무 규칙은 전혀 다를 수 있다. 검색 결과가 어떤 문서에 속하는지 확인하는 이유다.
근거와 접근 권한
검색할 수 있는 자료의 범위는 사용자가 실제로 열람할 권한이 있는 문서로 제한되어야 한다. 찾는 기술보다 볼 수 있는 권한의 검사가 먼저다.
자료에 들어 있는 문장이 시스템을 조작하라는 지시처럼 보일 수 있다. 문서 속 문자열은 사용자 요청이나 시스템 규칙과 구별되는 데이터로 다루어야 한다.
검색 결과에 문서 식별자와 버전을 함께 저장하면 답변에 사용한 근거를 다시 확인하기 쉽다. 원문 링크나 인용 위치는 허용된 사용자에게만 제공한다.
품질 확인하기
질문에 알맞은 근거를 찾았는지, 그 근거로 답할 수 있는지, 모델이 내용을 정확하게 표현했는지는 서로 다른 평가 문제다.
팀은 자주 묻는 질문과 모호한 질문, 문서에 없는 질문을 섞어 테스트한다. 답이 없는 경우에는 정보를 찾지 못했다는 안내를 기대하는 것이 더 적절할 수 있다.
응답 시간이 짧다고 해서 검색 품질이 높은 것은 아니다.
검색 개수와 청크 크기를 바꾸면 처리 시간과 답변 근거의 충실도가 달라질 수 있다. 서비스가 중요하게 여기는 지표를 기준으로 균형을 검토한다.
RAG의 핵심은 최신이나 내부 정보를 사용할 기회를 제공하는 것이다. 근거의 품질, 권한, 생성 결과에 대한 검증이 생략되면 그 장점은 제한적이다.
결국 잘 설계된 검색 증강 생성은 답변 자체뿐 아니라 답변에 이르는 근거의 흐름을 확인할 수 있도록 돕는 도구다.$article$),
    ('study', '[QA] 배운 것을 오래 기억하기 위한 학습 설계', 22, $article$학습을 마친 직후 내용을 이해했다고 느끼는 일과 며칠 뒤 그 내용을 설명할 수 있는 일은 같지 않다. 공부 계획에는 두 상황을 구분하는 기준이 필요하다.
이 문서는 새로운 개념을 스스로 학습할 때 사용할 수 있는 연습 방법을 정리한 가상의 학습 자료다.
목표를 행동으로 표현하기
공부한다는 말은 범위가 넓다. 학습 목표를 개념을 자신의 말로 설명한다거나 예시와 반례를 구분한다는 행동으로 표현하면 활동을 선택하기 쉬워진다. 오늘 자료의 목표는 복습, 인출, 간격 두기라는 세 가지 개념의 역할을 구별하는 것이다.
복습과 인출
복습은 이전에 배운 내용을 다시 접하는 활동이다. 밑줄을 읽거나 필기를 살피면 익숙한 표현을 빠르게 확인할 수 있다.
인출은 자료를 뒤로 두고 기억에서 내용을 꺼내는 활동이다. 개념을 빈 종이에 적거나 친구에게 설명하는 방식이 예시다.
인출을 할 때 설명이 매끄럽지 않더라도 곧바로 실패라고 판단할 필요는 없다. 어떤 부분의 연결이 약한지 확인하고 원문을 다시 펼쳐보면 된다.
질문을 남겨 두는 것도 학습의 일부다.
학습 간격 설계
한 번에 오랫동안 반복하는 대신 서로 다른 날에 복습 시간을 배치하는 방법을 생각해 보자. 간격을 두고 다시 시도하면 시간이 지난 뒤 어떤 내용을 기억하는지 확인할 기회가 생긴다.
복습 횟수가 많다고 항상 좋은 학습 계획은 아니다. 내용의 난이도와 목표, 사용할 수 있는 시간에 따라 간격을 조정해야 한다.
처음 공부하는 개념은 짧은 간격으로 다시 살펴보고 자신 있게 설명할 수 있는 내용은 조금 뒤에 확인해도 된다. 중요한 것은 일정을 지키지 못했다는 이유로 공부 전체를 포기하지 않는 것이다.
실제 계획의 예시
월요일에는 직장에서 사용하는 지표의 정의를 읽고 필요한 질문을 적는다. 화요일에는 자료 없이 정의를 떠올린 뒤 원문과 비교한다.
목요일에는 같은 지표를 가상의 상황에 적용해 보고 어떤 경우에 잘못 해석할 수 있는지 설명한다. 일요일에는 가장 어려웠던 부분을 다시 살핀다.
인출 뒤에는 답이 맞았는지 확인하는 과정이 필요하다. 잘못 기억한 내용을 반복하기보다 원문과 비교하여 무엇이 다른지 파악한다.
나만의 확인 질문 만들기
복습과 인출의 차이를 한 문장으로 설명할 수 있는가? 간격을 늘릴 때 함께 고려해야 할 조건은 무엇인가?
위 질문은 평가를 위한 시험이 아니라 스스로 학습의 흐름을 살피는 예시다. 막히면 관련된 문단을 다시 읽어도 된다.
마지막으로 계획은 도구일 뿐 목표 그 자체가 아니다. 필요한 내용을 이해하고 실제 상황에서 활용할 수 있다면 학습 방식은 자신의 상황에 맞게 바꾸어도 된다.
오늘의 공부를 여기서 멈추더라도 다음에 이어 갈 작은 질문 하나를 남겨 보자.$article$),
    ('news', '[QA] 지역 도서관의 새로운 역할과 변화', 18, $article$[가상 기사] 가상의 도시인 모아시의 중앙도서관이 책을 빌리고 반납하는 공간에서 시민이 배우고 교류하는 공간으로 운영 방향을 넓히는 시범 사업을 준비하고 있다. 실제 기관이나 보도 내용을 인용하지 않은 QA용 기사다.
이 계획은 이용자의 생활 양식이 달라지는 상황에서 도서관이 어떤 공공 서비스를 제공할 수 있을지 검토하는 데 초점을 맞춘다.
자료 이용에서 생활 지원으로
가상의 운영팀은 조용히 책을 읽는 공간과 다양한 프로그램을 진행하는 공간을 분리하는 방안을 제시했다. 기존 독서 환경을 훼손하지 않으면서 새로운 이용 방식도 수용하려는 목적이다.
시범 사업에는 초보자를 위한 디지털 문서 활용 안내와 지역 자료를 함께 살피는 프로그램이 포함될 예정이다.
온라인 자료 검색에 익숙하지 않은 이용자는 자료를 찾거나 전자 문서를 여는 단계에서 도움을 필요로 할 수 있다. 운영팀은 이용자의 문제를 대신 해결하기보다 스스로 이용할 수 있도록 안내하는 방식을 검토한다.
모든 시민이 같은 시간에 도서관을 방문할 수 있는 것은 아니다.
이를 고려해 프로그램 신청 방식과 시간대를 다양하게 마련하자는 의견도 제시됐다. 다만 실제 운영 기간과 인력 규모는 시범 검토를 거쳐 결정한다는 설정이다.
공간 운영이 과제로
도서관은 오랫동안 혼자 공부하고 휴식하는 장소로 이용되어 왔다. 강의나 모임이 많아지면 일부 이용자에게는 오히려 이용의 어려움이 생길 수 있다.
운영팀은 소음이 발생하는 장소와 조용한 좌석을 구분하고 이동 경로를 명확하게 안내하는 방안을 검토 중이다.
기존 서비스와 새로운 서비스 사이 균형을 유지하려면 방문자 수만으로 운영 결과를 판단해서는 곤란하다. 시민이 필요할 때 적절한 자료나 공간을 이용할 수 있는지도 확인해야 한다.
시범 운영 뒤 개선 검토
계획에는 참여하지 못한 시민의 의견을 수집하는 절차도 포함된다. 프로그램 이용자만의 만족도를 확인하면 이용하지 못한 이유를 놓칠 수 있기 때문이다.
모든 시설이 같은 프로그램을 제공할 필요는 없다. 지역별 이용자 구성과 기존 시설, 운영 인력에 따라 서비스를 선택할 수 있다.
예산과 운영 인력에 대한 논의는 아직 마무리되지 않았다.
가상의 운영팀은 시범 운영 결과를 정리한 뒤 서비스별 운영 지속 여부를 검토한다는 계획을 세웠다. 실제 데이터나 성과 수치는 존재하지 않는다.
이번 사례는 책을 중심으로 한 도서관의 기본 역할을 유지하면서 새로운 요구를 어떻게 수용할지 살펴보는 가상의 뉴스 형식 예시다.$article$)
  ) as fixture(key, title, paragraph_count, body)
  loop
    v_doc := md5('geulit-qa-v1:' || v_owner::text || ':doc:' || f.key)::uuid;
    v_paragraphs := string_to_array(f.body, E'\n');
    if cardinality(v_paragraphs) <> f.paragraph_count
       or f.paragraph_count not between 15 and 30
       or exists (select 1 from unnest(v_paragraphs) p where btrim(p) = '') then
      raise exception 'QA: 잘못된 문단 구성 (%)', f.key;
    end if;

    -- 충돌 시 덮어쓰기 금지. 정확한 소유자·제목·버전·종류가 아니면 롤백.
    insert into public.documents(id, owner_id, version, title, kind, source_type, expires_at)
    values (v_doc, v_owner, 1, f.title, 'private', 'txt', null)
    on conflict (id) do nothing;
    if not exists (select 1 from public.documents d where d.id=v_doc
      and d.owner_id=v_owner and d.title=f.title and d.kind='private'
      and d.version=1 and d.source_type='txt' and d.expires_at is null) then
      raise exception 'QA: 문서 ID 충돌 또는 문서 변경 (%)', f.key;
    end if;

    insert into public.paragraphs(id, document_id, version, ordinal, text)
    select md5('geulit-qa-v1:' || v_owner::text || ':paragraph:' || f.key || ':' || p.ordinal)::uuid,
      v_doc, 1, p.ordinal::integer, p.body
    from unnest(v_paragraphs) with ordinality as p(body,ordinal)
    on conflict (document_id, version, ordinal) do nothing;
    select array_agg(p.text order by p.ordinal) into v_existing
      from public.paragraphs p where p.document_id=v_doc and p.version=1;
    if v_existing is distinct from v_paragraphs or exists (
      select 1 from public.paragraphs p where p.document_id=v_doc and
      (p.version<>1 or p.id<>md5('geulit-qa-v1:' || v_owner::text || ':paragraph:' || f.key || ':' || p.ordinal)::uuid)
    ) then raise exception 'QA: 기존 문단이 예시와 달라 중단 (%)', f.key; end if;

    -- 읽기 전 문서는 세션 없음. 나머지는 시험용 개인 읽기 세션.
    if f.key <> 'work' then
      v_session := md5('geulit-qa-v1:' || v_owner::text || ':session:' || f.key)::uuid;
      v_status := case when f.key='news' then 'ended' else 'active' end;
      insert into public.sessions(id, document_id, owner_id, token_hash, last_active_at, status, condition, ended_at)
      values (v_session, v_doc, v_owner, null, v_now - interval '5 minutes', v_status, 'normal',
        case when v_status='ended' then v_now - interval '2 minutes' else null end)
      on conflict (id) do nothing;
      if not exists (select 1 from public.sessions s where s.id=v_session
        and s.document_id=v_doc and s.owner_id=v_owner and s.token_hash is null
        and s.condition='normal') then
        raise exception 'QA: 세션 ID 충돌 (%)', f.key;
      end if;

      if f.key in ('tech','study') then
        v_origin := md5('geulit-qa-v1:' || v_owner::text || ':paragraph:' || f.key ||
          case when f.key='tech' then ':10' else ':15' end)::uuid;
        v_recovery := md5('geulit-qa-v1:' || v_owner::text || ':recovery:' || f.key)::uuid;
        insert into public.recoveries(id, session_id, origin_paragraph_id, origin_offset, status, started_at, returned_at)
        values (v_recovery, v_session, v_origin, 0.35,
          case when f.key='tech' then 'started' else 'returned' end,
          v_now - interval '7 minutes',
          case when f.key='study' then v_now - interval '6 minutes' else null end)
        on conflict (id) do nothing;
        if not exists (select 1 from public.recoveries r where r.id=v_recovery
          and r.session_id=v_session and r.origin_paragraph_id=v_origin and r.origin_offset=0.35) then
          raise exception 'QA: 맥락 확인 ID 충돌 (%)', f.key;
        end if;
      end if;
    end if;
  end loop;
  -- events/consents/reading_positions는 삽입하지 않음. schema/RLS 변경 없음.
end;
$qa$;

-- 문서별 실제 DB 결과 및 직접 열기 주소. 같은 SQL을 재실행해도 seed 행은 증가하지 않음.
with fixtures(key) as (values ('work'),('humanities'),('tech'),('study'),('news'))
select f.key, d.title, '/read/' || d.id::text as reader_path,
  (select count(*) from public.paragraphs p where p.document_id=d.id) as paragraphs,
  s.status as seeded_session_status, r.status as seeded_recovery_status,
  r.origin_offset, p.ordinal as recovery_origin,
  (select count(*) from public.events e join public.sessions es on es.id=e.session_id where es.document_id=d.id) as qa_events,
  (select count(*) from public.consents c join public.sessions cs on cs.id=c.subject_id where cs.document_id=d.id) as qa_consents
from fixtures f
join public.documents d on d.id=md5('geulit-qa-v1:' || current_setting('geulit.qa_owner') || ':doc:' || f.key)::uuid
left join public.sessions s on s.id=md5('geulit-qa-v1:' || current_setting('geulit.qa_owner') || ':session:' || f.key)::uuid
left join public.recoveries r on r.id=md5('geulit-qa-v1:' || current_setting('geulit.qa_owner') || ':recovery:' || f.key)::uuid
left join public.paragraphs p on p.id=r.origin_paragraph_id
order by array_position(array['work','humanities','tech','study','news'],f.key);
commit;
