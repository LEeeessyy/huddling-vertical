/* eslint-disable @typescript-eslint/no-require-imports -- test compiled TS modules */
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const root = join(__dirname, "..");
const temp = mkdtempSync(join(root, ".pdf-quality-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));
execFileSync(process.execPath, [
  require.resolve("typescript/bin/tsc"), "--target", "es2022", "--module", "commonjs",
  "--moduleResolution", "node", "--esModuleInterop", "--strict", "--skipLibCheck",
  "--outDir", temp, "lib/pdf-import.ts", "lib/pdf-paragraphs.ts",
], { cwd: root, stdio: "inherit" });
const { parsePdf, PdfImportError } = require(join(temp, "pdf-import.js"));
const { reconstructPdfParagraphs, PdfLayoutError } = require(join(temp, "pdf-paragraphs.js"));

const l = (text, y, end=300, x=40, height=10, sourcePage=1, extra={}) => ({text,y,end,x,height,sourcePage,...extra});
const texts = pages => reconstructPdfParagraphs(pages).map(p=>p.text);
const noSpace = s => s.replace(/\s/gu,"");
const streamObject = s => `<< /Length ${Buffer.byteLength(s)} >>\nstream\n${s}\nendstream`;
function makePdf(objects) {
  let pdf="%PDF-1.4\n"; const offsets=[0];
  objects.forEach((obj,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;});
  const xref=Buffer.byteLength(pdf);
  pdf+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf));
}
function englishPdf(streams) {
  const pages = streams.map((_,i)=>4+i*2);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map(p=>p+" 0 R").join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  streams.forEach((s,i)=>{
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pages[i]+1} 0 R >>`,streamObject(s));
  });
  return makePdf(objects);
}
// Self-authored Korean text with explicit Unicode mapping; this is a real
// PDF text layer fixture, not an encoded image or a third-party document.
function koreanPdf(lines) {
  const hex = s=>Buffer.from(s,"utf16le").swap16().toString("hex");
  const unique=[...new Set(lines.join("").split(""))];
  const cmap=`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Fixture def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${unique.length} beginbfchar\n${unique.map(c=>`<${hex(c)}> <${hex(c)}>`).join("\n")}\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  const stream=`BT /F1 12 Tf 40 700 Td <${hex(lines[0])}> Tj 0 -14 Td <${hex(lines[1])}> Tj 0 -35 Td <${hex(lines[2])}> Tj ET`;
  return makePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>",
    streamObject(stream),
    "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYSMyeongJo-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 0 >> /DW 1000 >>",
    streamObject(cmap),
  ]);
}

test("IMP-01 P01/P04: ordinary PDF and textless page regression", async()=>{
  const p=await parsePdf(englishPdf(["BT /F1 12 Tf 40 700 Td (A normal first line) Tj 0 -14 Td (continues on the next line.) Tj 0 -35 Td (A new paragraph.) Tj ET"]),"fixture.pdf");
  assert.deepEqual(p.paragraphs,[{text:"A normal first line continues on the next line.",sourcePage:1},{text:"A new paragraph.",sourcePage:1}]);
  await assert.rejects(parsePdf(englishPdf(["q Q"]),"scan.pdf"),/읽을 텍스트/);
});
test("IMP-01 P03: synthetic wide space must not hide column separation", async()=>{
  await assert.rejects(parsePdf(englishPdf(["BT /F1 12 Tf 40 700 Td (Left column A.) Tj 280 0 Td (Right column B.) Tj ET"]),"columns.pdf"), e=>e instanceof PdfImportError && /다단|표/.test(e.message));
});
test("IMP-01 P02 and G03: ambiguous boundaries never alter non-space characters or order", async()=>{
  const lines=["This sentence ends.","Next paragraph starts.","It continues here."];
  const p=await parsePdf(englishPdf([`BT /F1 12 Tf 40 700 Td (${lines[0]}) Tj 0 -14 Td (${lines[1]}) Tj 0 -14 Td (${lines[2]}) Tj ET`]),"ambiguous.pdf");
  assert.equal(noSpace(p.paragraphs.map(x=>x.text).join("")),noSpace(lines.join("")));
  const g=["첫 문단의 마지막 문장이다.","두 번째 문단의 첫 문장이다.","이 문단의 마지막 문장이다."];
  assert.equal(noSpace(texts([[l(g[0],700),l(g[1],688),l(g[2],676,220)]]).join("")),noSpace(g.join("")));
});
test("IMP-01 G01 and G02: mid-word wrap and explicit-word-space variants",()=>{
  assert.deepEqual(texts([[l("긴 글을 읽다가 집중력이 저",700),l("하되면 앞선 내용을 다시 읽는다.",688,220),l("새로운 문단을 시작한다.",660,210)]]),["긴 글을 읽다가 집중력이 저하되면 앞선 내용을 다시 읽는다.","새로운 문단을 시작한다."]);
  const a="오늘은 긴 글을 읽고 앞선 내용을", b="기억하면서 다음 문장을 이해한다.";
  assert.deepEqual(texts([[l(a+" ",700),l(b,688,220)]]),[a+" "+b]);
  assert.equal(noSpace(texts([[l(a,700),l(b,688,220)]]).join("")),noSpace(a+b));
});
test("actual Korean PDF: preserves encoded word spaces, punctuation and paragraph sequence",async()=>{
  const lines=["오늘은 긴 글을 읽고 ","앞선 내용을 기억한다.","새 문단입니다."];
  const p=await parsePdf(koreanPdf(lines),"한글.pdf");
  assert.deepEqual(p.paragraphs,[{text:lines[0]+lines[1],sourcePage:1},{text:lines[2],sourcePage:1}]);
});
test("same-line normal spaces and hyphens remain unchanged",()=>{
  assert.deepEqual(texts([[l("Words end  ",700),l(" here.",688,100)]]),["Words end   here."]);
  assert.deepEqual(texts([[l("a well-",700),l("known term.",688,100)]]),["a well-known term."]);
  assert.deepEqual(texts([[l("A  double space.",700)]]),["A  double space."]);
});
test("headings, ordinary paragraphs, list markers and hanging indent stay distinct",()=>{
  assert.deepEqual(texts([[l("A long heading",740,260,40,16),l("continues on a second line",722,280,40,16),l("Body starts here and continues",690),l("with a normal body line.",678,220),l("Another body paragraph.",650,240)]]),["A long heading continues on a second line","Body starts here and continues with a normal body line.","Another body paragraph."]);
  assert.deepEqual(texts([[l("• First item has a long introduction",700),l("and continues with a hanging indent.",688,280,55),l("• Second item.",660,130)]]),["• First item has a long introduction and continues with a hanging indent.","• Second item."]);
});
test("ordinary indented new paragraph and sentence-driven short-line boundary",()=>{
  assert.deepEqual(texts([[l("Words are ",700),l("not lines.",688,100),l("Indented paragraph.",676,170,52)]]),["Words are not lines.","Indented paragraph."]);
  assert.deepEqual(texts([[l("The first paragraph ends here.",700,160),l("A long new paragraph starts",688),l("and continues here.",676,150)]]),["The first paragraph ends here.","A long new paragraph starts and continues here."]);
});
test("physical page edges: continue a genuine page break, preserve starting page",async()=>{
  const p=await parsePdf(englishPdf([
    "BT /F1 12 Tf 40 58 Td (Paragraph begins) Tj 0 -14 Td (and continues on) Tj ET",
    "BT /F1 12 Tf 40 750 Td (the next page.) Tj 0 -35 Td (A new paragraph.) Tj ET"
  ]),"pages.pdf");
  assert.deepEqual(p.paragraphs,[{text:"Paragraph begins and continues on the next page.",sourcePage:1},{text:"A new paragraph.",sourcePage:2}]);
});
test("physical page position: do not join isolated blocks high on previous page",()=>{
  const edge={pageBottom:0,pageTop:792};
  assert.deepEqual(reconstructPdfParagraphs([[l("First page block",700,300,40,10,1,edge)],[l("Second page block.",700,150,40,10,2,edge)]]),[{text:"First page block",sourcePage:1},{text:"Second page block.",sourcePage:2}]);
});
test("non-monotonic column order is refused rather than rearranged",()=>{
  assert.throws(()=>reconstructPdfParagraphs([[l("Left first",700),l("Left second",680),l("Right first",700,500,350)]]),PdfLayoutError);
});
test("file format, later textless page, file and page caps remain enforced",async()=>{
  await assert.rejects(parsePdf(new Uint8Array(Buffer.from("invalid pdf")),"bad.pdf"),/올바른 PDF/);
  await assert.rejects(parsePdf(englishPdf(["BT /F1 12 Tf 40 700 Td (text) Tj ET","q Q"]),"mixed.pdf"),/2페이지/);
  await assert.rejects(parsePdf(new Uint8Array(4_000_001),"big.pdf"),/4MB/);
  await assert.rejects(parsePdf(englishPdf(Array(51).fill("q Q")),"many.pdf"),/50페이지/);
});
