/* eslint-disable @typescript-eslint/no-require-imports -- compile and load Next route handlers. */
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, cpSync, rmSync, readFileSync, writeFileSync } = require("node:fs");
const { registerHooks } = require("node:module");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");

const root = join(__dirname, "..");
const dir = mkdtempSync(join(root, ".preview-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const formats = ["txt", "pdf", "docx", "url"];
const config = join(dir, "tsconfig.json");
writeFileSync(config, JSON.stringify({
  compilerOptions: {
    target: "es2022", module: "commonjs", moduleResolution: "node", strict: true,
    esModuleInterop: true, skipLibCheck: true, outDir: dir, rootDir: root,
    paths: { "@/*": ["../*"] },
  },
  files: formats.map(format => join(root, "app/api/import", format, "route.ts"))
    .concat(join(root, "lib/paste-import.ts")),
}));
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "--project", config],
  { cwd: root, stdio: "inherit" });
cpSync(join(root, "vendor/mozilla-readability"), join(dir, "vendor/mozilla-readability"), { recursive: true });
const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
  return nextResolve(specifier.startsWith("@/") ? join(dir, specifier.slice(2)) + ".js" : specifier, context);
}});
after(() => hooks.deregister());

const handlers = Object.fromEntries(formats.map(format => [
  format, require(join(dir, "app/api/import", format, "route.js")).POST,
]));
const urlImport = require(join(dir, "lib/url-import.js"));
const { createPastedTextForm } = require(join(dir, "lib/paste-import.js"));
const fixture = name => readFileSync(join(__dirname, "fixtures/fidelity", name));
function upload(format, rights = true) {
  const form = new FormData();
  form.set("file", new File([fixture("Flow." + format)], "Flow." + format));
  if (rights) form.set("rights", "yes");
  form.set("measure", "yes");
  form.set("status", "success");
  return form;
}
function submit(format, body, headers) {
  return handlers[format](new Request("http://localhost/api/import/" + format, { method: "POST", body, headers }));
}

test("fixtures and forged success cannot create documents, sessions or measurement events", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 500 }));
  for (const format of ["txt", "pdf", "docx"]) {
    const response = await submit(format, upload(format));
    const preview = await response.json();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(preview.status, format === "txt" ? "partial" : "unverifiable");
    assert.equal(preview.paragraphs.length, 3);
    assert.equal(preview.document, undefined);
    assert.equal(preview.sessionId, undefined);
    if (format === "txt") assert.equal(preview.textDifference.line, 1);
    if (format === "pdf") assert.deepEqual(preview.paragraphs.map(p => p.sourcePage), [1, 1, 2]);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("URL requests preview fresh input each time and ignore submitted success", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 500 }));
  let version = 0;
  t.mock.method(urlImport, "importUrl", async () => ({
    title: "제목", paragraphs: ["본문 " + ++version], sourceUrl: "https://example.org/",
  }));
  const body = JSON.stringify({ url: "https://example.org/", rights: true, measure: true, status: "success" });
  const previews = await Promise.all([submit("url", body), submit("url", body)])
    .then(responses => Promise.all(responses.map(response => response.json())));
  assert.deepEqual(previews.map(p => p.paragraphs[0].text).sort(), ["본문 1", "본문 2"]);
  for (const preview of previews) {
    assert.equal(preview.status, "unverifiable");
    assert.equal(preview.sourceUrl, "https://example.org/");
    assert.equal(preview.document, undefined);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("missing rights, cross-site requests and restricted addresses fail before writes", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 500 }));
  for (const format of ["txt", "pdf", "docx"]) {
    assert.equal((await submit(format, upload(format, false))).status, 400);
    assert.equal((await submit(format, upload(format), { "sec-fetch-site": "cross-site" })).status, 403);
  }
  const response = await submit("url", JSON.stringify({ url: "http://127.0.0.1/", rights: true }));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).status, "failed");
  assert.equal(fetch.mock.callCount(), 0);
});

test("paste without optional measurement gets the same preview as a TXT upload", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 500 }));
  const form = createPastedTextForm("제목", "첫 문장\n둘째 문장", true, false);
  const response = await submit("txt", form);
  const preview = await response.json();
  assert.equal(preview.status, "unverifiable");
  assert.deepEqual(preview.paragraphs.map(p => p.text), ["첫 문장", "둘째 문장"]);
  assert.equal(fetch.mock.callCount(), 0);
});

test("exact text requires a matching confirmation before a storage request", async t => {
  const savedEnvironment = {};
  const config = {
    NEXT_PUBLIC_SUPABASE_URL: "https://example.org",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    READING_ACCOUNT_ENABLED: "false",
  };
  for (const [key, value] of Object.entries(config)) {
    savedEnvironment[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(savedEnvironment)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const saved = new Set();
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.pathname, "/rest/v1/rpc/import_verified_content_ocf04");
    const data = JSON.parse(options.body);
    assert.equal(data.p_original, "첫 문장\n둘째 문장");
    assert.equal(data.p_format, "txt");
    assert.equal(data.p_content.schemaVersion, 1);
    assert.deepEqual(data.p_content.blocks.map(block => [block.id, block.ordinal, block.locator, block.text]), [
      ["1", 1, "line/1", "첫 문장"], ["2", 2, "line/2", "둘째 문장"],
    ]);
    assert.equal(data.p_measure, false);
    if (saved.has(data.p_request)) return Response.json(null);
    saved.add(data.p_request);
    return Response.json({ document: { id: "test-document" }, sessionId: "test-session" });
  });
  const initial = () => createPastedTextForm("제목", "첫 문장\n둘째 문장", true, false);
  const preview = await (await submit("txt", initial())).json();
  assert.equal(preview.status, "ready");
  assert.equal(fetch.mock.callCount(), 0);

  const withTicket = (form, ticket = preview.confirmation) => {
    form.set("confirmation", ticket);
    return form;
  };
  for (const body of [
    withTicket(initial(), "invalid"),
    withTicket(createPastedTextForm("제목", "다른 내용", true, false)),
    withTicket(createPastedTextForm("제목", "첫 문장\n둘째 문장", true, true)),
    withTicket(upload("txt")),
  ]) assert.equal((await submit("txt", body)).status, 409);
  const noRights = withTicket(initial());
  noRights.delete("rights");
  assert.equal((await submit("txt", noRights)).status, 400);
  assert.equal((await submit("txt", withTicket(initial()), { origin: "https://example.org" })).status, 403);
  assert.equal(fetch.mock.callCount(), 0);

  const responses = await Promise.all([
    submit("txt", withTicket(initial())), submit("txt", withTicket(initial())),
  ]);
  assert.deepEqual(responses.map(res => res.status).sort(), [200, 409]);
  assert.equal(saved.size, 1);
  for (const text of ["첫  문장", "첫\t문장", "첫 문장\r\n둘째 문장", "첫 문장\n\n둘째 문장"]) {
    const form = createPastedTextForm("제목", text, true, false);
    const result = await (await submit("txt", form)).json();
    assert.equal(result.status, "partial");
    assert.equal(result.confirmation, undefined);
  }
});
