/* eslint-disable @typescript-eslint/no-require-imports -- test compiled TS modules */
const {test,after}=require("node:test");
const assert=require("node:assert/strict");
const {mkdtempSync,rmSync}=require("node:fs");
const {join}=require("node:path");
const {execFileSync}=require("node:child_process");
const {EventEmitter}=require("node:events");
const dns=require("node:dns/promises");
const https=require("node:https");
const http=require("node:http");
const {gzipSync}=require("node:zlib");
const root=join(__dirname,"..");
const temp=mkdtempSync(join(root,".url-quality-test-"));
after(()=>rmSync(temp,{recursive:true,force:true}));
execFileSync(process.execPath,[
  require.resolve("typescript/bin/tsc"),"--target","es2022","--module","commonjs",
  "--moduleResolution","node","--esModuleInterop","--strict","--skipLibCheck",
  "--outDir",temp,"lib/url-import.ts","lib/paste-import.ts",
],{cwd:root,stdio:"inherit"});
const {extractArticle,importUrl,decodeHtml,validateUrl}=require(join(temp,"url-import.js"));
const {readabilityContent}=require(join(temp,"url-readability.js"));
const {createPastedTextForm}=require(join(temp,"paste-import.js"));

const A="긴 글을 읽는 동안 앞선 내용을 기억하면 새로운 정보와 연결하기 쉽다.";
const B="읽던 곳을 잃어버렸을 때 이전 문단을 확인하고 다시 원래 자리에서 읽는다.";
const C="문단 경계는 독자가 글의 흐름을 파악할 수 있도록 자연스럽게 유지해야 한다.";
const p=s=>`<p>${s}</p>`;
const essay=`<div class="essay">${p(A)}${p(B)}${p(C)}</div>`;
const title="<h1>읽기</h1>";
test("IMP-01 U01/U02: primary article and explicit body stay unchanged",()=>{
  assert.deepEqual(extractArticle(`<article>${title}${p(A)}${p(B)}<aside>광고</aside></article>`),{title:"읽기",paragraphs:[A,B]});
  assert.deepEqual(extractArticle(`${title}<div id="article-body"><p>${A}<br><br>${B}</p><div class="related">추천 글</div></div>`),{title:"읽기",paragraphs:[A,B]});
});
test("IMP-01 U03: actual Readability fallback accepts unmarked prose",()=>{
  assert.deepEqual(extractArticle(title+essay),{title:"읽기",paragraphs:[A,B,C]});
  // The wrapper invokes the pinned Mozilla implementation, not a mock.
  assert.ok(readabilityContent(`<html><head><title>읽기</title></head><body>${essay}</body></html>`,Date.now()+1000)?.includes(A));
});
test("IMP-01 U04/U07: small lead and low-level heading are preserved",()=>{
  assert.deepEqual(extractArticle(`<article>${title}<div>짧은 도입.</div>${p(A)}${p(B)}</article>`),{title:"읽기",paragraphs:["짧은 도입.",A,B]});
  assert.deepEqual(extractArticle(`<article>${title}${p(A)}<h5>핵심 개념</h5>${p(B)}</article>`),{title:"읽기",paragraphs:[A,"핵심 개념",B]});
});
test("primary preserves short main and the title inside an article header",()=>{
  assert.deepEqual(extractArticle("<main><p>한글</p></main>").paragraphs,["한글"]);
  assert.deepEqual(extractArticle(`<header><h1>사이트명</h1></header><article><header><h1>기사 제목</h1></header>${p(A)}</article>`),{title:"기사 제목",paragraphs:[A]});
});
test("primary and fallback exclude chrome, hidden content and active tags; preserve order",()=>{
  const noisy=`<div class="essay">${p(A)}<div class="advertising"><p>광고 문구.</p></div>
    <div class="comments"><p>댓글 문구.</p></div><p hidden>비공개</p><p aria-hidden="true">비공개</p>
    <div style="display: none"><p>비공개</p></div><div class="menu"><p>메뉴</p></div>
    <script>throw new Error("must never run")</script><iframe src="https://example.invalid/"></iframe>
    ${p(B)}${p(C)}<img src="https://example.invalid/pixel" onerror="throw new Error('must never run')"/></div>`;
  assert.deepEqual(extractArticle(title+noisy).paragraphs,[A,B,C]);
  assert.deepEqual(extractArticle(`<article>${title}<blockquote>${p(A)}${p(B)}</blockquote><h6>소제목</h6><ul><li>목록 하나<ul><li>하위 목록</li></ul></li><li>목록 둘</li></ul>${p(C)}</article>`).paragraphs,[A,B,"소제목","목록 하나","하위 목록","목록 둘",C]);
});
test("fallback keeps decoded entities and literal reference text without rewriting",()=>{
  const literal="긴 글의 &amp; 표현과 &amp;#65; 문자열은 원문 그대로 유지되어야 한다.";
  const result=extractArticle(`<h1>제목 &amp; 설명</h1><div>${p(literal)}${p(B)}${p(C)}</div>`);
  assert.deepEqual(result,{title:"제목 & 설명",paragraphs:["긴 글의 & 표현과 &#65; 문자열은 원문 그대로 유지되어야 한다.",B,C]});
});
test("IMP-01 U05/U06 and access markers cannot be bypassed by the auxiliary engine",()=>{
  for(const html of [
    `<article><p>공개 미리보기.</p><div class="paywall">구독하세요.</div></article>`,
    `${title}${essay}<meta itemprop="isAccessibleForFree" content="false">`,
    `${title}${essay}<script type="application/ld+json">{"isAccessibleForFree":false}</script>`,
    `${title}<div class="essay">${p(A)}${p(B)}${p(C)}<p>로그인 후 전체 기사 읽기</p></div>`,
  ]) assert.throws(()=>extractArticle(html),/유료벽|로그인/);
  assert.throws(()=>extractArticle("<main><script>render()</script></main>"),/본문/);
});
test("unmarked UI/list, hidden scope and multiple independent prose scopes fail closed",()=>{
  assert.throws(()=>extractArticle(title+"<div><p>unmarked site</p></div>"),/본문/);
  assert.throws(()=>extractArticle(title+`<div hidden>${essay}</div>`),/본문/);
  assert.throws(()=>extractArticle(title+essay+essay),/본문/);
  const links=[A,B,C].map(s=>p(`<a href="/menu">${s}</a>`)).join("");
  assert.throws(()=>extractArticle(title+`<div>${links}</div>`),/본문/);
});
test("deadline, HTML size, depth and decompression cap are not retried as articles",()=>{
  assert.throws(()=>extractArticle(title+essay,Date.now()-1),/시간/);
  assert.throws(()=>extractArticle("x".repeat(2_000_001)),/크기/);
  assert.throws(()=>extractArticle("<div>".repeat(110)+A+"</div>".repeat(110)),/구조/);
  assert.throws(()=>decodeHtml(gzipSync(Buffer.alloc(2_000_001)),"text/html","gzip"),/해제/);
  assert.throws(()=>extractArticle(`<article><p>${"a".repeat(20_001)}</p></article>`),/분량|크기/);
});
function mockNetwork(t,responses,addresses=[{address:"8.8.8.8",family:4}]){
  const calls=[];
  t.mock.method(dns,"lookup",async()=>addresses);
  const request=(url,options,callback)=>{
    calls.push(String(url));
    // Verify the actual request pins DNS results rather than resolving again.
    options.lookup(url.hostname,{},(err,ip,family)=>{
      assert.ifError(err); assert.equal(ip,addresses[0].address); assert.equal(family,addresses[0].family);
    });
    const req=new EventEmitter();
    req.destroy=error=>{if(error)req.emit("error",error);req.emit("close");};
    req.end=()=>queueMicrotask(()=>{
      const item=responses.shift();
      if(!item){req.destroy(new Error("unexpected request"));return;}
      const res=new EventEmitter();res.statusCode=item.status??200;
      res.headers={"content-type":"text/html; charset=utf-8",...item.headers};
      res.destroy=error=>{if(error)res.emit("error",error);req.emit("close");};
      callback(res);
      if(res.statusCode===200){res.emit("data",Buffer.from(item.html??""));res.emit("end");}
      req.emit("close");
    });
    return req;
  };
  t.mock.method(https,"request",request);
  t.mock.method(http,"request",request);
  const external=t.mock.method(globalThis,"fetch",()=>{throw new Error("unexpected fetch");});
  return {calls,external};
}

const naverDesktop = "https://blog.naver.com/test-blog/123456789012";
const naverMobile = "https://m.blog.naver.com/test-blog/123456789012";
const naverPostView = "https://blog.naver.com/PostView.naver?blogId=test-blog&logNo=123456789012";
const naverFrame = '<iframe id="mainFrame" src="/PostView.naver?blogId=test-blog&amp;logNo=123456789012&amp;redirect=Dlog"></iframe>';
function naverParagraph(text) {
  return `<p class="se-text-paragraph se-text-paragraph-align-left">${text}</p>`;
}
const naverArticle = `<title>블로그</title><h1>블로그 홈</h1>
  <div class="se-viewer se-theme-default">
    <div class="se-documentTitle"><div class="se-title-text">공식 &amp; 제목</div><div>작성자</div></div>
    <div class="se-main-container">
      <div class="se-text">${naverParagraph("첫 <strong>문단</strong>")}${naverParagraph("둘째 문단")}</div>
      <div class="se-quotation"><blockquote>${naverParagraph("인용문")}</blockquote></div>
      <div class="se-file"><div>첨부 파일 목록</div></div>
      <div class="se-oglink"><p>링크 미리보기</p></div>
      <ul><li>${naverParagraph('목록과 <a href="/link">본문 링크</a>')}</li></ul>
      <table><tr><td>${naverParagraph("표 왼쪽")}</td><td>${naverParagraph("표 오른쪽")}</td></tr></table>
      <div aria-hidden="true">${naverParagraph("숨긴 문장")}</div>
      ${naverParagraph("<br>")}${naverParagraph("마지막 문단")}
    </div>
    <div>${naverParagraph("댓글 영역")}</div>
  </div>`;
const naverExpected = {
  title:"공식 & 제목",
  paragraphs:["첫 문단","둘째 문단","인용문","목록과 본문 링크","표 왼쪽","표 오른쪽","마지막 문단"],
  sourceUrl:naverMobile,
};

test("Naver desktop permalink and PostView import only the same official mobile post",async t=>{
  const {calls,external}=mockNetwork(t,[{html:naverFrame},{html:naverArticle},{html:naverArticle},{html:naverArticle}]);
  assert.deepEqual(await importUrl(`${naverDesktop}?from=share`),naverExpected);
  assert.deepEqual(await importUrl(naverPostView),naverExpected);
  assert.deepEqual(calls,[`${naverDesktop}?from=share`,naverMobile,naverPostView,naverMobile]);
  assert.equal(external.mock.callCount(),0);
});

test("Naver mobile post imports directly in order and fails when the title or body is ambiguous",async t=>{
  const {calls}=mockNetwork(t,[
    {html:naverArticle},
    {html:naverArticle.replace('class="se-title-text"','class="blog-title"')},
    {html:naverArticle.replace('</table>','</table><div class="se-main-container"></div>')},
  ]);
  assert.deepEqual(await importUrl(naverMobile),naverExpected);
  await assert.rejects(importUrl(naverMobile),/정확히 찾을 수 없습니다/);
  await assert.rejects(importUrl(naverMobile),/정확히 찾을 수 없습니다/);
  assert.deepEqual(calls,[naverMobile,naverMobile,naverMobile]);
});

test("Naver desktop restrictions and unrelated frames or redirect targets stop before the mobile fetch",async t=>{
  const {calls}=mockNetwork(t,[
    {status:403},
    {html:`<meta itemprop="isAccessibleForFree" content="false">${naverFrame}`},
    {html:naverFrame.replace('123456789012','987654321')},
    {html:naverFrame.replace('src="/','src="https://example.com/')},
    {status:302,headers:{location:'https://m.blog.naver.com/test-blog/987654321'}},
    {html:naverFrame},
    {html:`<script type="application/ld+json">{"isAccessibleForFree":false}</script>${naverArticle}`},
  ]);
  await assert.rejects(importUrl(naverDesktop),/접근을 제한/);
  await assert.rejects(importUrl(naverDesktop),/유료벽/);
  await assert.rejects(importUrl(naverDesktop),/본문/);
  await assert.rejects(importUrl(naverDesktop),/본문/);
  await assert.rejects(importUrl(naverDesktop),/본문/);
  await assert.rejects(importUrl(naverDesktop),/유료벽/);
  assert.deepEqual(calls,[naverDesktop,naverDesktop,naverDesktop,naverDesktop,naverDesktop,naverDesktop,naverMobile]);
});

test("Naver-looking URLs on another host use the generic importer",async t=>{
  const url = "https://blog.naver.com.example.org/test-blog/123456789012";
  const {calls}=mockNetwork(t,[{html:`<article><h1>일반 기사</h1><p>${A}</p></article>${naverFrame}`}]);
  assert.deepEqual(await importUrl(url),{title:"일반 기사",paragraphs:[A],sourceUrl:url});
  assert.deepEqual(calls,[url]);
});

test("fallback makes only the original pinned HTTP request; no script/resource fetch",async t=>{
  const html=title+essay+ '<script src="https://example.invalid/external.js"></script><img src="https://example.invalid/pixel">';
  const {calls,external}=mockNetwork(t,[{html}]);
  assert.deepEqual(await importUrl("https://example.com/article"),{title:"읽기",paragraphs:[A,B,C],sourceUrl:"https://example.com/article"});
  assert.deepEqual(calls,["https://example.com/article"]);
  assert.equal(external.mock.callCount(),0);
});
test("redirect to private address and insecure downgrade rejected before second request",async t=>{
  const {calls}=mockNetwork(t,[{status:302,headers:{location:"http://127.0.0.1/"}},{status:302,headers:{location:"http://example.com/"}}]);
  await assert.rejects(importUrl("https://example.com/one"),/사설/);
  await assert.rejects(importUrl("https://example.com/two"),/안전하지/);
  assert.equal(calls.length,2);
  for(const url of ["http://localhost","http://[::1]","http://10.0.0.1","file:///tmp/foo"]) assert.throws(()=>validateUrl(url));
});
test("mixed DNS private answer, HTTP access denial, and non-HTML are not fallback triggers",async t=>{
  const {calls}=mockNetwork(t,[],[{address:"8.8.8.8",family:4},{address:"10.0.0.1",family:4}]);
  await assert.rejects(importUrl("https://example.com/"),/사설/);
  assert.equal(calls.length,0);
  t.mock.restoreAll();
  const net=mockNetwork(t,[{status:403},{headers:{"content-type":"application/pdf"}}]);
  await assert.rejects(importUrl("https://example.com/locked"),/접근을 제한/);
  await assert.rejects(importUrl("https://example.com/file"),/HTML/);
  assert.equal(net.calls.length,2);
});
test("failed or ambiguous extraction provides an error; authorized paste uses existing TXT API contract",async()=>{
  assert.throws(()=>extractArticle("<main><script>render()</script></main>"),/붙여넣기|붙여넣어/);
  const form=createPastedTextForm("원문",A+"\n"+B,true,false);
  assert.equal(form.get("rights"),"yes");
  assert.equal(await form.get("file").text(),A+"\n"+B);
  assert.throws(()=>createPastedTextForm("원문",A,false,false),/권한/);
});

test("Wikisource Vector preferences do not hide the work or include chrome", () => {
  const html = `<html class="client-nojs vector-feature-main-menu-pinned-disabled">
    <title>운수 좋은 날 - 위키문헌</title><main><h1>운수 좋은 날</h1>
    <div id="mw-content-text"><div class="mw-content-ltr mw-parser-output">
      <div class="ws-noexport"><span id="ws-title">운수 좋은 날</span><p>저자 정보</p></div>
      <center>🙝🙟</center><p>${A}<sup class="reference">[1]</sup></p>
      <section><p>${B}</p><p>“그래서.”</p><p hidden>숨김</p><p>${C}</p></section>
      <div class="noprint"><p>다른 프로젝트</p></div><div class="licensetpl"><p>라이선스</p></div>
    </div></div></main></html>`;
  const result=extractArticle(html, Date.now()+2000, "ko.wikisource.org");
  assert.deepEqual(result,{title:"운수 좋은 날",paragraphs:[A,B,"“그래서.”",C]});
});

test("Wikisource refuses restricted, hidden and non-prose pages", () => {
  const extract=html=>extractArticle(html, Date.now()+2000, "ko.wikisource.org");
  const prose=p(A)+p(B)+p(C);
  assert.throws(()=>extract(`<div class="mw-parser-output" hidden>${prose}</div>`),/본문/);
  assert.throws(()=>extract(`<div class="mw-parser-output"><p><a>${A+B+C}</a></p></div>`),/본문/);
  assert.throws(()=>extract(`<div class="mw-parser-output">${prose}<div class="paywall"></div></div>`),/유료벽/);
});
