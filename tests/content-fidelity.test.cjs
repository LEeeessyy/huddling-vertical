/* eslint-disable @typescript-eslint/no-require-imports -- loads freshly compiled test modules. */
// Run using: node --test tests/content-fidelity.test.cjs
// Compile the tested TS modules to a temp directory in this repo first.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const temp = mkdtempSync(join(__dirname, "../.import-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));
execFileSync(process.execPath, [
  require.resolve("typescript/bin/tsc"), "--target", "es2022", "--module", "commonjs",
  "--moduleResolution", "node", "--esModuleInterop", "--strict", "--skipLibCheck",
  "--outDir", temp, "lib/content-fidelity.ts", "lib/content-blocks.ts", "lib/url-import.ts"
], { cwd: join(__dirname, ".."), stdio: "inherit" });
const { readFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { checkFidelity } = require(join(temp, "content-fidelity.js"));
const { fromParagraphs } = require(join(temp, "content-blocks.js"));
const { extractArticle } = require(join(temp, "url-import.js"));
const fixture = name => readFileSync(join(__dirname, "fixtures/fidelity", name));
const [a, caption, b] = fixture("Flow.txt").toString().slice(2,-1).split(/(?:\r\n)+/);
const digest = createHash("sha256").update(fixture("rain.png")).digest("hex");
const cell = (row, column, text) => ({
  kind: "cell", parentId: "7", row, column, text, rowSpan: 1, colSpan: 1,
  group: "body", header: row === 1, headers: row === 1 ? [] : [String(7 + column)],
});
const flow = {
  schemaVersion: 1, source: { title: "Flow" },
  blocks: [
    {kind:"title", text:"Flow"}, {kind:"paragraph", text:a},
    {kind:"figure"}, {kind:"image", parentId:"3", src:"rain.png", alt:"Rain bars", assetDigest:digest},
    {kind:"caption", parentId:"3", text:caption}, {kind:"paragraph", text:b},
    {kind:"table"}, cell(1,1,"Time"), cell(1,2,"mm"), cell(2,1,"Noon"), cell(2,2,"18"),
  ].map((block,i) => ({...block, id:String(i+1), ordinal:i+1, locator:"article/" + i})),
};
// These flags simulate trusted evidence, including a hypothetical storage check.
const evidence = { independentSource:true, completeScope:true, storageVerified:true };
test("Flow v1: exact independent copy with simulated full evidence", () => {
  assert.deepEqual(checkFidelity(flow, structuredClone(flow), evidence),
    { status:"success", differences:[], unknowns:[] });
});
test("Flow v1: actual HTML extraction loses image and table", () => {
  const article = extractArticle(fixture("Flow.html").toString());
  assert.deepEqual(article.paragraphs,[a,caption,b]);
  const result = {schemaVersion:1, source:{title:article.title}, blocks:[0,1,4,5].map((i,j) => {
    const original = flow.blocks[i];
    return {id:original.id, locator:original.locator, ordinal:j+1,
      kind:j ? "paragraph":"title", text:j ? article.paragraphs[j-1] : article.title};
  })};
  const report = checkFidelity(flow,result,{independentSource:true});
  assert.equal(report.status,"partial");
  for (const i of [3,6,7,8,9,10]) assert.ok(report.differences.some(d =>
    d.reason === "missing" && d.path === "source.blocks[" + i + "]"));
  assert.ok(report.unknowns.length);
});
for (const [name, mutate, reason, field] of [
  ["delete", x=>x[1].text=a.slice(1),"deleted","[1].text"],
  ["duplicate character", x=>x[1].text="A"+a,"duplicated","[1].text"],
  ["insert", x=>x[1].text="!"+a,"inserted","[1].text"],
  ["replace", x=>x[1].text=a.replace("12","13"),"changed","[1].text"],
  ["repeat paragraph", x=>x.push({...x[1],ordinal:12}),"duplicate-id","[11]"],
  ["additional block", x=>x.push({...x[1],id:"12",ordinal:12}),"added","[11]"],
  ["swap", x=>{[x[1],x[5]]=[x[5],x[1]];x[1].ordinal=2;x[5].ordinal=6;},"order","[1].ordinal"],
  ["image", x=>x.splice(3,1),"missing","[3]"],
  ["caption", x=>delete x[4].parentId,"detached-caption","[4]"],
  ["move cell", x=>x[10].column=3,"changed","[10].column"],
  ["merge", x=>x[10].colSpan=2,"changed","[10].colSpan"],
  ["unit", x=>x[8].text="cm","changed","[8].text"],
  ["number", x=>x[10].text="81","changed","[10].text"],
  ["header", x=>x[10].headers=["10"],"invalid-header","[10].headers"],
  ["orphan", x=>x[3].parentId="99","invalid-parent","[3]"],
]) test(name, () => {
  const result = structuredClone(flow);
  mutate(result.blocks);
  const report = checkFidelity(flow,result,evidence);
  assert.equal(report.status,"partial");
  assert.ok(report.differences.some(d=>d.reason===reason && d.path.endsWith(field)));
  assert.ok(!JSON.stringify(report).includes(a));
});
test("links, formula, graph and byline remain distinct", () => {
  const original = structuredClone(flow);
  original.source.author="Kim";
  original.blocks[1].links=[{start:0,end:2,href:"https://example.org/"}];
  original.blocks[3].kind="graph";
  original.blocks.push({kind:"formula",id:"12",ordinal:12,locator:"math",format:"TeX",expression:"x^2"});
  const result=structuredClone(original);
  result.blocks[1].links[0].href="https://example.org/other";
  result.blocks[3].assetDigest="different";
  result.blocks[11].expression="x^3";
  delete result.source.author;
  const report=checkFidelity(original,result,evidence);
  assert.equal(report.status,"partial");
  for(const key of ["links","assetDigest","expression","author"])
    assert.ok(report.differences.some(d=>d.path.endsWith("."+key)));
});
test("legacy repeated paragraphs retain ids, ordinals, whitespace and page",()=>{
  const rows=[{id:"a",ordinal:2,text:" 😀 ",sourcePage:7},{id:"b",ordinal:4,text:" 😀 "}];
  const copy=structuredClone(rows);
  const doc=fromParagraphs(rows);
  assert.deepEqual(rows,copy);
  assert.deepEqual(doc.blocks.map(p=>[p.paragraphId,p.ordinal,p.text]),rows.map(p=>[p.id,p.ordinal,p.text]));
  assert.equal(doc.blocks[0].locator,"page/7/a");
  assert.equal(checkFidelity(doc,structuredClone(doc),evidence).status,"unverifiable");
});
test("missing evidence, unsupported content and URL-only images cannot pass",()=>{
  const copy=structuredClone(flow);
  for(const key of Object.keys(evidence))
    assert.equal(checkFidelity(flow,copy,{...evidence,[key]:false}).status,"unverifiable");
  assert.equal(checkFidelity(null,copy,evidence).status,"unverifiable");
  assert.equal(checkFidelity(flow,flow,evidence).status,"unverifiable");
  delete copy.blocks[3].assetDigest;
  assert.equal(checkFidelity(copy,structuredClone(copy),evidence).status,"unverifiable");
  copy.blocks[3]={kind:"unsupported",id:"4",ordinal:4,locator:"image",reason:"unknown"};
  assert.equal(checkFidelity(copy,structuredClone(copy),evidence).status,"partial");
});
test("denied access or no readable output overrides comparison",()=>{
  for(const failure of ["restricted","unsafe","timeout","extraction"])
    assert.equal(checkFidelity(flow,structuredClone(flow),{...evidence,failure}).status,"failed");
  for(const output of [null,{blocks:[]},{blocks:[flow.blocks[0]]}])
    assert.equal(checkFidelity(flow,output,evidence).status,"failed");
});
test("a shared block cannot serve as independent evidence",()=>{
  const result={...flow,blocks:[...flow.blocks]};
  assert.equal(checkFidelity(flow,result,evidence).status,"unverifiable");
});
test("explicit space loss reports the original UTF-16 offset",()=>{
  const original=structuredClone(flow);
  original.blocks[1].text="😀\t원문";
  const result=structuredClone(original);
  result.blocks[1].text="😀원문";
  assert.deepEqual(checkFidelity(original,result,evidence).differences,
    [{path:"source.blocks[1].text",reason:"deleted",offset:2}]);
});
