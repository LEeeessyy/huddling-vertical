/* eslint-disable @typescript-eslint/no-require-imports -- loads freshly compiled test modules. */
// Run using: node --test tests/fidelity-baseline.test.cjs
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
  "--outDir", temp, "lib/docx-import.ts", "lib/url-import.ts", "lib/pdf-import.ts"
], { cwd: join(__dirname, ".."), stdio: "inherit" });
const { readFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { extractArticle } = require(join(temp, "url-import.js"));
const { parsePdf } = require(join(temp, "pdf-import.js"));
const { parseDocx } = require(join(temp, "docx-import.js"));
const { parseTxt } = require(join(temp, "txt-import.js"));
const read = name => readFileSync(join(__dirname, "fixtures/fidelity", name));
const source = [
  "At dawn the gauge recorded 12 mm of rain in the valley.",
  "Rain in mm: 12, 18.",
  "By noon the same gauge recorded 18 mm of rain in the valley.",
];
const parsers = {
  html: bytes => extractArticle(bytes.toString()),
  pdf: bytes => parsePdf(new Uint8Array(bytes), "Flow.pdf"),
  docx: bytes => parseDocx(bytes, "Flow.docx"),
  txt: bytes => parseTxt(bytes, "Flow.txt"),
};
test("OCF-01 v1: fixed inputs and literal whitespace", () => {
  for (const line of read("SHA256SUMS").toString().trim().split("\n")) {
    const [hash, name] = line.split("  ");
    assert.equal(createHash("sha256").update(read(name)).digest("hex"), hash);
  }
  assert.equal(read("Flow.txt").toString(), "  " + source.join("\r\n").replace("\r\n","\r\n\r\n") + "\t");
});
for (const [ext, parse] of Object.entries(parsers)) {
  test("OCF-01 v1: observed output only, not a fidelity pass — " + ext, async () => {
    const bytes = read("Flow." + ext);
    const startFirst = performance.now();
    const result = await parse(bytes);
    if (process.env.OCF_TIMING === "1") {
      console.log(ext, "first ms", (performance.now() - startFirst).toFixed(2));
    }
    // Snapshot of the legacy API. The graph, table and whitespace losses
    // are documented separately against the original files.
    const paragraphs = ext === "pdf"
      ? source.map((text, i) => ({ text, sourcePage: i === 2 ? 2 : 1 }))
      : source;
    assert.deepEqual(result, { title: "Flow", paragraphs });
    if (process.env.OCF_TIMING === "1") {
      const times = [];
      for (let i = 0; i < 20; i++) {
        const start = performance.now();
        const again = await parse(bytes);
        times.push(performance.now() - start);
        assert.deepEqual(again, result);
      }
      times.sort((a, b) => a - b);
      console.log(ext, "warm ms p50/p95", times[9].toFixed(2), times[18].toFixed(2));
    }
  });
}
