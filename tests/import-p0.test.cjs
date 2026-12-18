/* eslint-disable @typescript-eslint/no-require-imports -- loads freshly compiled test modules. */
// Run using: node --test tests/import-p0.test.cjs
// Compile the tested TS modules to a temp directory in this repo first.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { gzipSync, brotliCompressSync } = require("node:zlib");
const temp = mkdtempSync(join(__dirname, "../.import-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));
execFileSync(process.execPath, [
  require.resolve("typescript/bin/tsc"), "--target", "es2022", "--module", "commonjs",
  "--moduleResolution", "node", "--esModuleInterop", "--strict", "--skipLibCheck",
  "--outDir", temp, "lib/pdf-paragraphs.ts", "lib/url-import.ts", "lib/pdf-import.ts"
], { cwd: join(__dirname, ".."), stdio: "inherit" });
const { reconstructPdfParagraphs } = require(join(temp, "pdf-paragraphs.js"));
const { extractArticle, validateUrl, isPublic, decodeHtml } = require(join(temp, "url-import.js"));
const { parsePdf } = require(join(temp, "pdf-import.js"));

const line = (text, y, end=300, x=40, height=10, sourcePage=1) => ({text,y,end,x,height,sourcePage});
test("PDF: joins Hangul wrap, preserves separate paragraph and source page", () => {
  const result = reconstructPdfParagraphs([[
    line("긴 글을 읽다가 집중력이 저", 700),
    line("하되면 앞선 내용을 다시 읽는다.", 688, 220),
    line("새로운 문단을 시작한다.", 660, 210)
  ]]);
  assert.deepEqual(result, [
    {text:"긴 글을 읽다가 집중력이 저하되면 앞선 내용을 다시 읽는다.",sourcePage:1},
    {text:"새로운 문단을 시작한다.",sourcePage:1},
  ]);
});
test("PDF: heading, indentation, explicit space and English wrap", () => {
  const result = reconstructPdfParagraphs([[
    line("Reading", 730, 100, 40, 16),
    line("Words are ", 700),
    line("not lines.", 688, 100),
    line("Indented paragraph.", 676, 170, 52),
  ]]);
  assert.deepEqual(result.map(p=>p.text), ["Reading","Words are not lines.","Indented paragraph."]);
});
test("PDF: page continuation preserves initial source page", () => {
  const result = reconstructPdfParagraphs([
    [line("First paragraph begins", 700), line("and continues", 688)],
    [line("on the next page.",700,160,40,10,2), line("New paragraph.",670,150,40,10,2)],
  ]);
  assert.deepEqual(result, [
    {text:"First paragraph begins and continues on the next page.",sourcePage:1},
    {text:"New paragraph.",sourcePage:2}
  ]);
});
test("PDF: reads a real minimal text PDF and rejects scan-like empty page", async () => {
  function makePdf(stream) {
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`
    ];
    let pdf = "%PDF-1.4\n"; const offsets = [0];
    objects.forEach((obj,i)=>{ offsets.push(Buffer.byteLength(pdf)); pdf += `${i+1} 0 obj\n${obj}\nendobj\n`; });
    const xref=Buffer.byteLength(pdf);
    pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n` + offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("") + `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new Uint8Array(Buffer.from(pdf));
  }
  const bytes=makePdf("BT /F1 12 Tf 40 700 Td (A normal first line) Tj 0 -14 Td (continues on the next line.) Tj 0 -35 Td (A new paragraph.) Tj ET");
  assert.deepEqual((await parsePdf(bytes,"fixture.pdf")).paragraphs, [
    {text:"A normal first line continues on the next line.",sourcePage:1},
    {text:"A new paragraph.",sourcePage:1}
  ]);
  await assert.rejects(parsePdf(makePdf("q Q"),"scan.pdf"), /읽을 텍스트/);
  await assert.rejects(parsePdf(new Uint8Array(Buffer.from("invalid pdf")),"bad.pdf"), /올바른 PDF/);
});
test("URL: normal article and div-based explicit body, excludes navigation and comments", () => {
  assert.deepEqual(extractArticle("<title>웹 제목</title><article><h1>제목</h1><p>첫 문단입니다.</p><p>두 번째입니다.</p><aside>광고</aside></article>"), {title:"제목",paragraphs:["첫 문단입니다.","두 번째입니다."]});
  assert.deepEqual(extractArticle('<title>웹 제목</title><h1>기사 제목</h1><div id="article-body"><p>첫 문단입니다.</p><p>둘째 문단입니다.<br><br>셋째 문단입니다.</p><div class="related"><p>추천 기사</p></div></div>'), {title:"기사 제목",paragraphs:["첫 문단입니다.","둘째 문단입니다.","셋째 문단입니다."]});
});
test("URL: honors access barriers and refuses generic/no-content pages", () => {
  assert.throws(()=>extractArticle('<article><p>preview</p><div class="paywall">subscribe</div></article>'), /유료벽/);
  assert.throws(()=>extractArticle('<div class="article-body"><p>로그인 후 전체 기사 보기</p></div>'), /로그인/);
  assert.throws(()=>extractArticle('<div hidden><article><p>hidden article</p></article></div>'), /본문/);
  assert.throws(()=>extractArticle('<main><script>render()</script></main>'), /본문/);
  assert.throws(()=>extractArticle('<div><p>unmarked site</p></div>'), /본문/);
});
test("URL: charset and bounded decompression", () => {
  const korean = Buffer.from([0xc7,0xd1,0xb1,0xdb]); // 한글 (EUC-KR)
  const html = Buffer.concat([Buffer.from('<meta charset="euc-kr"><article><p>'),korean,Buffer.from('</p></article>')]);
  assert.equal(extractArticle(decodeHtml(html,"text/html")).paragraphs[0],"한글");
  assert.equal(extractArticle(decodeHtml(gzipSync(html),"text/html","gzip")).paragraphs[0],"한글");
  assert.equal(extractArticle(decodeHtml(brotliCompressSync(html),"text/html","br")).paragraphs[0],"한글");
  assert.throws(()=>decodeHtml(gzipSync(Buffer.alloc(2_000_001)), "text/html", "gzip"), /해제/);
});
test("URL: SSRF restrictions remain in place", () => {
  for(const url of ["http://localhost","http://127.0.0.1","http://10.1.2.3","http://169.254.169.254","http://[::1]","file:///tmp/foo","https://user:pass@example.com","http://example.com:1234"]) assert.throws(()=>validateUrl(url));
  assert.equal(isPublic("192.168.0.4"),false);
  assert.equal(isPublic("8.8.8.8"),true);
  assert.equal(validateUrl("https://example.com/article#fragment").href, "https://example.com/article");
});
