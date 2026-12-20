/* eslint-disable @typescript-eslint/no-require-imports -- loads freshly compiled test modules. */
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const temp = mkdtempSync(join(__dirname, "../.paste-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));
execFileSync(process.execPath, [
  require.resolve("typescript/bin/tsc"), "--target", "es2022", "--module", "commonjs",
  "--moduleResolution", "node", "--esModuleInterop", "--strict", "--skipLibCheck",
  "--outDir", temp, "lib/paste-import.ts"
], { cwd: join(__dirname, ".."), stdio: "inherit" });
const { createPastedTextForm } = require(join(temp, "paste-import.js"));
const { parseTxt } = require(join(temp, "txt-import.js"));

test("paste uses the existing TXT protocol and preserves paragraph order", async () => {
  const form = createPastedTextForm("읽기 연습", "첫 번째 문단입니다.\r\n\r\n두 번째 문단입니다.\n세 번째 문단입니다.", true, true);
  const file = form.get("file");
  assert.equal(file.name, "읽기 연습.txt");
  assert.equal(form.get("rights"), "yes");
  assert.equal(form.get("measure"), "yes");
  assert.deepEqual(parseTxt(new Uint8Array(await file.arrayBuffer()), file.name), {
    title: "읽기 연습",
    paragraphs: ["첫 번째 문단입니다.", "두 번째 문단입니다.", "세 번째 문단입니다."]
  });
});
test("optional title and measurement", () => {
  const form = createPastedTextForm("  ", "한 문단", true, false);
  assert.equal(form.get("file").name, "붙여넣은 원문.txt");
  assert.equal(form.has("measure"), false);
});
test("empty or unauthorized text is refused before submission", () => {
  assert.throws(() => createPastedTextForm("", " \n ", true, false), /본문/);
  assert.throws(() => createPastedTextForm("", "본문", false, false), /권한/);
});
test("same TXT size and paragraph limits apply", () => {
  assert.throws(() => createPastedTextForm("", "가".repeat(666667), true, false), /2MB/);
  assert.throws(() => createPastedTextForm("", "가".repeat(6667), true, false), /분량/);
  assert.throws(() => createPastedTextForm("", Array(2001).fill("문단").join("\n"), true, false), /분량/);
});
