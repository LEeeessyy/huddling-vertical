# 글잇 URL 가져오기 엔진 PoC

2026-12-22 (KST) · 공개 URL 5개, 엔진 3종 · 가입 및 결제 없이 검증

## 한눈에 보는 네이버 블로그 개선

- **달라진 점** · 이제 같은 글의 PC 주소와 모바일 주소 모두에서 글 제목과 본문을 원래 순서대로 가져올 수 있습니다. 댓글, 첨부 파일 버튼, 링크 미리보기는 읽을 글에 섞이지 않습니다. 글잇이 네이버에서 직접 읽어옵니다.
- **실제로 확인한 결과** · 공개 글 한 편의 PC 주소와 모바일 주소 모두에서 정확한 제목과 **본문 25문단**을 같은 순서로 가져왔습니다. 개선 전에는 이 글의 PC 주소에서 본문을 찾지 못했고, 모바일 주소에서는 제목이 ‘블로그’로 표시됐습니다. [확인에 사용한 공개 글](https://m.blog.naver.com/areumkor/223833939722)
- **기존 기능 확인** · 접근이 제한된 글을 계속 거부하는 경우와 다른 가져오기 기능을 포함해 **테스트 41건**이 모두 통과했습니다.

아래 내용은 이 개선을 적용하기 전에 진행한 기술 검증을 기록한 것입니다.

## 1. 결론

**운영 기본 엔진은 현재의 parse5 + Readability로 유지하고, 첫 개선은 네이버 블로그의 공식 모바일 주소와 본문 영역을 활용하는 방식이 적합하다. 외부 보조 엔진을 붙인다면 Firecrawl을 1순위로 검증한다.** 네이버 데스크톱 표본에서 Firecrawl은 본문을 찾았고, `.se-main-container`를 지정하자 메뉴와 팝업 없이 본문 25문단의 텍스트가 순서대로 남았다. 같은 글의 공식 모바일 주소를 기존 엔진에 넣어도 25문단을 각각 찾았다. 이 경로는 121ms에 응답했고, 정확한 제목 선택과 주변 블록 제거가 남았다. 중앙일보 표본은 기존 엔진이 제목과 16개 본문 블록을 정확히 추출했다.

Firecrawl은 첫 비교에서 5개 URL 모두 대상 글의 텍스트를 반환했으나 원문 품질과 접근 정책까지 충족한 기본 설정 결과는 없었다. Jina Reader는 3개에서 대상 글의 텍스트를 반환했고, 네이버 데스크톱에서 본문이 비었으며, 브런치에서 두 차례 시간 초과가 발생했다. 두 외부 API의 응답을 곧바로 저장하기에는 메뉴·댓글 등 혼입, 제목 정규화, 접근 제한 판별이 남아 있다.

## 2. 기존 경로와 기준선

- [개선 문서](import-improvements.md)의 IMP-01은 합성 HTML 5건 중 정확 추출 2건, IMP-02는 같은 5건을 모두 정확히 추출했다. 제한 케이스 2건은 두 버전 모두 거부했다. 이번 PoC의 기준선은 IMP-02가 반영된 작업 폴더의 `lib/url-import.ts`와 `lib/url-readability.ts`다. `url-import.ts` SHA-256은 `88d9c5ab4faf7438ddf0fb95e3345c34f0422c34dd18a7d37cedcda5eaffaf97`이다. `node --test tests/url-import-quality.test.cjs`는 **13/13 통과**했다.
- [`importUrl`](../lib/url-import.ts)은 공개 HTTP(S) URL의 DNS 응답을 검증하고 공인 IP를 고정한다. 최대 3회 리다이렉트에 같은 검사를 적용한다. 12초 요청 예산, HTML 수신·압축 해제 각각 2MB 상한, UTF-8/EUC-KR 계열 디코딩, 접근 제한 판별을 적용한다. parse5에서 `article`, `main`, 명시적 본문 등을 평가하고, 보조 후보가 하나로 좁혀질 때 동일 HTML의 가시적 블록을 Readability 0.6.0에 전달한다. 보조 결과를 원본 블록 배열과 대조해 누락·추가·순서 변경이 있으면 거부한다. 네이버 데스크톱의 프레임과 X의 동적 화면은 이 정적 추출 범위의 대표 사례다.
- [URL API](../app/api/import/url/route.ts)는 사용 권한 확인 후 `importUrl` 결과인 `{title, paragraphs, sourceUrl}`를 바로 `import_url_s11` RPC로 저장한다. 실패 경로에는 [본문 붙여넣기](../app/url-import-form.tsx)가 있다. 이번 측정은 `importUrl`과 외부 API를 직접 호출했고, 제품 API·DB·배포를 사용하지 않았다. IMP-04의 미리보기와 사용자 확정은 외부 결과를 검토할 연동 지점이다.

## 3. 공식 문서 확인

| 항목 | Jina Reader | Firecrawl Cloud |
| --- | --- | --- |
| 단일 URL | `GET https://r.jina.ai/<url>` 또는 Reader POST. 기본 엔진은 렌더링을 지원하며, JSON의 `data.title`, `data.content`, `data.url`로 본문을 읽을 수 있다. Markdown, HTML, 본문 선택자, iframe 포함 옵션이 있다. | `POST https://api.firecrawl.dev/v2/scrape`. `formats`, `onlyMainContent`, `includeTags`, `excludeTags`, `includeFrames`, `timeout`을 지정할 수 있다. `data.metadata.statusCode`, `sourceURL`, `url`, `provider`로 상태와 출처를 확인한다. X는 xAI 기반 별도 공급 경로를 쓴다. |
| 무인증·무료 한도 | 무인증 20 RPM(IP 기준). 무료 키 1,000만 토큰, 무료·일반 유료 키 500 RPM, Premium 5,000 RPM(키 기준). | 무인증 `/scrape`는 일일 요청 수와 크레딧 제한을 적용하며 문서에 수치가 공개되어 있지 않다. 무료 계정 월 1,000크레딧, `/scrape` 10 RPM, 동시 2건. Hobby 100 RPM·동시 5건, Standard 500 RPM·동시 25건. |
| 비용 | 반환 토큰 기준. 공개 USD 요금은 10억 토큰 $50, 110억 $500, 1,100억 $5,000. $50 팩 단가로 3,000토큰짜리 결과 1,000건은 약 $0.15에 해당하며 실제 충전 단위는 $50이다. 첫 중앙일보 응답처럼 주변 콘텐츠도 반환하면 토큰 사용이 늘어난다(실측 응답의 `usage.tokens` 25,186). | 일반 페이지의 기본 Markdown 추출은 1크레딧/페이지. X 표본의 응답에는 `provider.id=x-com`, `creditsCost=5`가 표시됐다. 연간 결제 기준 월 환산 Hobby $16(15,000크레딧), Standard $83(100,000크레딧). JSON 추출·ZDR 등에는 별도 크레딧 규칙이 적용된다. |

출처 [Jina Reader API](https://jina.ai/reader/) · [Jina Reader Playground](https://jina.ai/api-dashboard/reader/) · [Jina 가격](https://jina.ai/pricing/) · [Firecrawl 시작 가이드](https://docs.firecrawl.dev/introduction) · [Scrape API](https://docs.firecrawl.dev/api-reference/endpoint/scrape) · [Firecrawl 요금](https://www.firecrawl.dev/pricing) · [요청 한도](https://docs.firecrawl.dev/rate-limits) · [크레딧 및 X 과금](https://docs.firecrawl.dev/billing)

**Jina의 데이터 처리.** URL을 공급사에 보내며 공급사가 원본을 가져와 처리한다. FAQ는 같은 URL을 5분 이내에 요청하면 캐시를 사용한다고 안내한다. `X-No-Cache`는 캐시 조회를 건너뛰는 옵션이다. 별도 `DNT` 헤더는 해당 요청의 캐시·서버 로그 생성을 막는 옵션으로 안내된다. 약관은 고객 요청 데이터·입력·업로드를 모델 학습에 사용하지 않는다고 명시하며, 운영·진단·사용량 메타데이터는 보관할 수 있다. Jina가 개인정보 처리자로 동작할 때 약관상 Elastic DPA가 적용된다. Jina가 안내하는 EU 처리 옵션은 실험적이며, 이번 PoC에서는 처리 지역이나 데이터 삭제를 확인하지 않았다. Reader의 제품별 로그 보관 기간과 `DNT` 적용 범위는 운영 도입 전에 확인해야 한다. [Jina Reader FAQ](https://jina.ai/reader/) · [Jina Playground의 캐시·DNT 옵션](https://jina.ai/api-dashboard/reader/) · [Jina 약관 §10.4–11](https://jina.ai/legal) · [Elastic 개인정보 처리방침](https://www.elastic.co/legal/privacy-statement)

**Firecrawl의 데이터 처리.** `maxAge: 0`은 캐시 조회를 건너뛰며 `storeInCache: false`는 페이지를 검색 인덱스와 캐시에 추가하지 않는 옵션이다. 공식 문서는 활동 로그에 요청과 결과가 남을 수 있다고 안내한다. 계약상 Zero Data Retention은 Enterprise에서 별도 활성화하며, 일반 `/scrape`에서 `zeroDataRetention: true`를 지정하면 요청 처리 기간을 넘겨 페이지 내용이나 추출 데이터를 보관하지 않는다. X 등 제3자 공급 경로는 이 ZDR 옵션을 지원하지 않는다. 개인정보 처리방침은 미국 이전, 개인정보 삭제 요청 절차를 명시한다. 무료 `/scrape` 요청/결과의 구체적 보관 일수와 학습 이용 조건은 확인하지 못했다. [캐시와 활동 로그](https://docs.firecrawl.dev/features/scrape#caching-and-maxage) · [Zero Data Retention](https://www.firecrawl.dev/blog/zero-data-retention) · [공급 경로별 제한](https://docs.firecrawl.dev/billing#provider-routed-urls) · [개인정보 처리방침](https://www.firecrawl.dev/privacy-policy) · [하위 처리업체](https://trust.firecrawl.dev/subprocessors)

## 4. 비교 방법

- 서비스마다 목적지가 고정된 공개 게시물 URL 한 개를 선택했다. 로그인·쿠키·API 키 없이 같은 입력으로 세 엔진을 각각 호출했다. GeekNews의 토픽 ID처럼 게시물을 식별하는 쿼리는 그대로 사용했다. URL 외에 글잇 사용자 정보나 사용자 자료는 공급사로 전송하지 않았다.
- Node.js 24.18.1에서 로컬 모듈을 임시 폴더에 컴파일했다. 요청 직전부터 응답 전체 수신 및 로컬 파싱이 끝날 때까지 `performance.now()`로 쟀다. 기본 샘플은 엔진 순서를 번갈아 한 번씩 순차 실행했고 주요 케이스를 한 번 더 호출했다. 전체 1차 15회, 같은 설정으로 재측정 6회, 네이버 변형 3회다. 클라이언트 중단 예산은 12초다. 측정값은 로컬 네트워크 기준이며 서버 공급사의 네트워크 경로와 실제 운영 지연은 다를 수 있다. 사례별 1~2회 값으로 평균 서비스 속도나 p95를 추정하지 않았다.
- Jina는 기본 렌더링, JSON 응답, Markdown, `X-No-Cache: true`, `X-Timeout: 10`을 사용했다. Firecrawl은 `formats: ["markdown"]`, `onlyMainContent: true`, `maxAge: 0`, `storeInCache: false`, `proxy: "basic"`, `timeout: 10000`을 사용했다. 1차 테스트에 도메인별 선택자는 적용하지 않았다. 공급사 API 응답과 원본 상태를 구분했으며, 외부 응답을 최대 2MB로 제한했다. 로그인, 유료벽, 도전 화면을 통과하기 위한 설정을 사용하지 않았다.
- **본문 반환**은 제목·설명만 있는 응답과 달리 대상 글의 실질 본문 텍스트가 확인된 경우다. **그대로 사용 가능**은 원문 제목, 본문 블록의 텍스트·경계·순서를 보존하고 비본문 UI가 없으며 기존 접근 정책을 통과한 경우다. X에는 독립 제목이 없어 본문과 게시물 ID를 대조했다. 원문 HTML 또는 공식 공개 렌더를 기준으로 텍스트와 순서를 대조했다. 보이는 공백과 Markdown 표기 차이만 정규화했고, 공백을 제거하고 이어 붙인 상태에서 찾은 텍스트는 별도 표기했다. 제목 접미사·소제목·목록·인용·캡션·댓글을 따로 살폈다. 원문과 응답 전체는 저장소에 포함하지 않았다.

## 5. 실측 결과

한 셀의 숫자는 `1차 → 재측정` 순의 경과 시간이다. 브런치와 GeekNews는 기존 엔진의 접근 제한 신호가 있어, 공급사의 본문 반환을 운영에서 채택할 수 있는 성공 건수에서 제외했다.

| 입력 | 기존 parse5 + Readability | Jina Reader | Firecrawl |
| --- | --- | --- | --- |
| [X · NASA 게시물](https://x.com/NASA/status/2040059770237849635) | **293ms.** 원본 HTTP 200, 정적 본문 미검출. | **5,296ms.** 작성자 본문 200자를 확인했다. 계정명이 제목으로 들어갔고, UI·다른 게시물·로그인/가입·추천까지 포함했다. | **5,166ms.** `x-com` 제공 결과에서 `text` 필드의 200자가 공식 임베드 본문과 일치했다. 공식 임베드에 포함된 미디어 단축 URL은 두 외부 응답에 없었다. 숫자 제목, ID, 계정, 반응 수가 본문과 함께 들어 있어 필드 분리가 필요하다. |
| [네이버 블로그 · 국립국어원 모집 공고](https://blog.naver.com/areumkor/223833939722) | **65ms.** 원본 HTTP 200, 데스크톱 HTML의 `mainFrame`에서 본문을 찾지 못했다. | **11,076ms.** API HTTP 200. 페이지 제목은 반환했으나 `data.content`가 비었다. | **3,050 → 3,521ms.** 글 제목은 본문에 있지만 `metadata.title`은 잘린 블로그 제목이다. 기준 본문 25개 텍스트가 원순서로 들어 있으나 본문 문단이 레이아웃 표 안에 섞였고, 메뉴·다른 글 목록·팝업 문구도 남았다. |
| [브런치 · 연재 글](https://brunch.co.kr/@alwaysyes/376) | **569ms.** 원본 HTTP 200. `isAccessibleForFree:false`를 확인해 접근 제한으로 거부했다. | **12,004 → 12,002ms.** 클라이언트 중단, 제목과 본문 판정 불가. | **8,105 → 7,630ms.** `metadata.title` 일치. `.wrap_body` 기준 비어 있지 않은 102개 텍스트 블록이 공백을 제외하면 원순서로 들어 있었다. 92개가 별도 Markdown 블록과 일치했고, 인용 등 경계가 달라진 부분과 댓글·작가 프로필·멤버십 UI가 포함됐다. 접근 제한 메타데이터 때문에 채택 제외. |
| [중앙일보 · 한글날 행사 기사](https://www.joongang.co.kr/article/25372453) | **262 → 230ms.** 제목과 기사 영역 16블록(문단·소제목·캡션·기사 영역 안의 바이라인) 일치. 주변 광고·댓글 UI 제외. **그대로 사용 가능.** | **10,784 → 12,002ms.** 첫 응답에서 기사 영역 16블록과 순서를 확인했다. 메타 제목에 매체명 접미사가 붙었고, 로그인 메뉴·관련 기사·댓글 UI 등 페이지 전반이 섞였다. 재측정 시간 초과. | **7,976 → 10,051ms.** 기사 영역 16블록과 순서 및 본문 제목이 일치했다. 메타 제목에 매체명 접미사가 붙었고, 지면보기 로그인 안내·광고 문구·사진 대체 텍스트/캡션 중복·추천이 포함됐다. |
| [GeekNews · Show GN 공지](https://news.hada.io/topic?id=4828) | **49ms.** 원본 HTTP 403. 별도 헤더 확인에서 CloudFront가 보낸 서비스 보호 응답을 확인했다. | **4,186ms.** 글 제목·도입·가이드·작성 팁 순서를 확인했다. 메뉴·추천·댓글·메일 인증 안내·푸터가 섞였다. | **2,969ms.** 본문 제목, 도입, 가이드, 작성 팁의 순서를 확인했다. 메타 제목에서 `Show GN:` 접두사가 빠졌고 댓글·작성자·추천 메타가 포함됐다. 두 외부 응답 모두 원본 403 정책에 따라 채택 제외. |

수동 대조 출처 [X 공식 oEmbed 결과](https://publish.x.com/oembed?url=https%3A%2F%2Fx.com%2FNASA%2Fstatus%2F2040059770237849635&omit_script=true) · [국립국어원 글의 공식 모바일 주소](https://m.blog.naver.com/areumkor/223833939722) · [브런치 원문](https://brunch.co.kr/@alwaysyes/376) · [중앙일보 원문](https://www.joongang.co.kr/article/25372453) · [GeekNews 공지](https://news.hada.io/topic?id=4828)

- 1차 5개 기준 **본문 반환은 기존 1/5, Jina 3/5, Firecrawl 5/5**였다. 같은 표본에서 현재 접근 정책과 본문 품질을 모두 적용해 **그대로 사용 가능한 결과는 기존 1건, 외부 엔진 각각 0건**이었다. 각 사이트 한 건의 관측값이며 403 및 제한 메타데이터 표본을 포함한다. 출시 성공률의 분모는 별도로 정한 지원 대상 URL이어야 한다.
- GeekNews의 403은 원본 호스트가 이 경로의 요청을 제한한 사례다. 브런치는 공개 링크에서 200으로 페이지가 열려도 제한 플래그가 있었다. [다른 브런치 글](https://brunch.co.kr/@dong02/2366)도 원본 200과 같은 제한 플래그를 확인했다. 이 모순만으로 플래그가 잘못됐다고 볼 수 없어 두 번째 글은 외부 서비스에 보내지 않았다.

### 네이버 추가 실험

| 변형 | 결과 |
| --- | --- |
| 글잇 `importUrl`에 공식 모바일 주소 입력 | **121ms**, 원본 200. 28개 반환 블록 중 기준 25개가 개별 문단으로 순서까지 일치했다. 3개 주변·추가 블록과 공통 제목 `블로그`가 남았다. 같은 모바일 HTML에서 `.se-main-container`만 임시로 추출해 기존 파서에 넣자 기준 25개 문단과 추가 블록 1개가 남았다. 공식 모바일 HTML의 제목 영역에서 전체 제목을 별도로 확인했다. |
| Jina 데스크톱 입력 + `X-With-Iframe: true`, `DNT: 1` | **454ms**, 공급사 HTTP 401. 익명 요청에서 iframe 옵션에 API 키가 필요하다는 오류가 나왔다. 이 조합의 본문 품질은 미측정이다. |
| Firecrawl 데스크톱 입력 + `includeTags: [".se-main-container"]` | **3,136ms**, API 및 원본 200. Markdown이 15,556자에서 1,417자로 줄었다. 기준 25개 문단의 텍스트가 공백 제외 원순서로 남았고 메뉴·팝업은 제거됐다. 인용 마크업·원문 이미지 표기와 문단 경계 정규화가 필요하며, 잘린 메타 제목도 남았다. |

## 6. 연동 제안

1. **현재 엔진을 기본 경로로 사용한다.** 네이버 데스크톱의 공개 글 주소에서 글 ID를 확인하고, 동일 게시물의 공식 모바일 HTML과 `.se-main-container`를 지원하는 작은 어댑터를 먼저 검증한다. 제목은 공개 본문 제목을 우선한다. 네이버의 전용 처리를 임의 도메인의 프레임 탐색으로 확장하지 않는다. 중앙일보는 이번 표본에서 기존 경로가 품질과 속도 모두 앞섰다. 브런치의 제한 플래그와 GeekNews 403은 현재 거부와 붙여넣기 대안을 따른다.
2. **Firecrawl은 승인한 공개 호스트에서 정적 추출이 실패했을 때 한 번 호출하는 서버 보조 경로로 검증한다.** `NO_STATIC_BODY`처럼 유형을 명시한 실패만 대상으로 한다. DNS·사설 IP·위험 리다이렉트·명시적 로그인/유료벽·403/429·크기·시간 초과는 종료한다. 입력 URL과 로컬에서 확인한 최종 URL은 현행 검사를 다시 적용하고, 공급사의 최종 출처·원본 상태·접근 제한 여부를 확인할 수 있는 케이스만 채택한다. 서버의 Firecrawl 고정 엔드포인트로 검증된 공개 URL만 전송한다. 사용자의 쿠키, 인증 헤더, 파일, 비밀값이 포함된 URL은 전송 대상에서 제외한다. 본문 선택자는 호스트별 고정값으로 관리한다. X는 별도 공급사에서 만든 구조화 결과와 ZDR 제약이 있으므로 일반 기사 보조 경로에서 제외한다.
3. **저장은 글잇이 파싱하고 사용자가 확인한 뒤 수행한다.** 외부 응답의 HTML·Markdown은 그대로 렌더링하거나 저장하지 않는다. 우선 정제 HTML 형식과 기존 parse5 블록 수집기를 조합해 제목·문단·순서 보존을 후속 검증한다. 타입·2MB 상한·기존 문단 상한·출처 일치와 접근 신호를 검사하고 `{title, paragraphs, sourceUrl}`로 변환한다. 본문 일부, 챌린지 페이지, 중복 UI가 감지되면 붙여넣기로 이어진다. IMP-04 미리보기에서 출처와 본문을 보여준 뒤 명시적 확정으로 기존 저장 RPC를 사용한다.
4. **외부 기능은 서버 플래그로 제한한다.** 기존 12초 추출 예산을 공유하고, 남은 시간이 충분할 때만 보조 호출을 시작한다. 실험 시작값으로 로컬 2초·외부 최대 8초·응답 처리 여유 2초를 검토한다. 이 배분은 네이버 표본에 맞춘 제안이며 다른 호스트에 맞는지는 추가 실측한다. 운영 키는 서버에만 두고 일일 호출·크레딧 한도를 적용한다. URL·원문·공급사 원시 응답을 앱 로그에 남기지 않고 엔진명, 결과 코드, 소요 시간, 크레딧만 집계한다. 공급사 보관 범위와 URL 전송 고지를 확정한 뒤 실사용자 URL에 적용한다. JS 렌더링과 외부 전송은 [개선 문서](import-improvements.md)의 기존 범위와 달라 별도 결정으로 남긴다.

Jina는 무인증으로 쉽게 비교할 수 있고 토큰 단가가 낮다. 이번 네이버 데스크톱 표본의 기본 호출은 본문을 돌려주지 않았고, 중앙일보와 GeekNews에서는 주변 화면을 폭넓게 가져왔다. Firecrawl의 본문 선택 옵션으로 네이버에서 확인한 개선 폭이 외부 후보 선정의 근거다. 현재 결과로 두 공급사를 연쇄 호출할 근거는 없다.

## 7. 재현과 다음 판정 기준

- 같은 URL 목록으로 `importUrl(url)`을 임시 컴파일한 모듈에서 호출한다. 고정 테스트는 `node --test tests/url-import-quality.test.cjs`로 재현한다. 외부 API 기본 호출은 아래와 같다. 12초를 넘기면 실패로 기록하고, API 상태와 원본 상태, 제목, 본문, 최종 URL, 공급 경로, 사용량을 분리해 기록한다.

```bash
# url에는 위 표의 전체 공개 URL을 지정한다.
curl --silent --show-error --max-time 12 --max-filesize 2000000 \
  -H 'Accept: application/json' -H 'X-Return-Format: markdown' \
  -H 'X-Timeout: 10' -H 'X-No-Cache: true' "https://r.jina.ai/$url"

jq -nc --arg url "$url" \
  '{url:$url,formats:["markdown"],onlyMainContent:true,timeout:10000,maxAge:0,storeInCache:false,proxy:"basic"}' |
  curl --silent --show-error --max-time 12 --max-filesize 2000000 \
    -H 'Content-Type: application/json' --data-binary @- https://api.firecrawl.dev/v2/scrape
```

- 다음 검증에서는 출처별로 접근 허용이 확인된 글을 여러 개 확보한다. 정확한 제목·본문·문단·순서와 비본문 제거를 함께 평가하고, 기존 엔진의 성공 결과가 유지되는지 확인한다. 403·유료벽·로그인·잘못된 출처·타임아웃·빈 본문은 지원 대상과 분리해 집계한다. 접근 허용 분모에서 정확 추출률이 향상되고 제한 대상의 거부가 모두 유지되며 총 12초 예산을 지킬 때 운영 전환을 검토한다.

작업 결과물은 이 문서 한 개다. 제품 소스, 의존성, DB, 배포 설정 변경과 계정 생성·결제는 없었다.
