/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const ts = require("typescript");
const { runInNewContext } = require("node:vm");
const source = readFileSync(require.resolve("../lib/context-navigation.ts"), "utf8");
const api = {};
runInNewContext(ts.transpile(source, { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS }), { exports: api });
const { isContextText, buildContextIndex } = api;

test("skip titles, academic labels, captions and page numbers", () => {
  for (const text of ["테스트 제목", "주제어 : 동기, 보상", "Keywords: motivation", "제 2장 연구방법", "1. 서론",
    "이론적 배경", "표 2. 이용동기 분석", "- 280 -", "PDF 12페이지", "3 / 28", "Page 7", "저자 | 학회지, 2014"]) {
    assert.equal(isContextText(text, "테스트 제목"), false, text);
  }
});

test("retain brief dialogue, questions and ordinary sentences", () => {
  for (const text of ["“그래서.”", "네", "왜?", "표 7과 같다.", "주제어는 무엇인가?", "제1장에서는 연구를 설명한다.", "연구문제 1: 영향은 어떠한가?"]) {
    assert.equal(isContextText(text, "테스트 제목"), true, text);
  }
});

test("walk in both directions across labels and stop before the origin", () => {
  const rows = ["제목", "초록입니다.", "주제어: 소비자", "서론", "본문입니다.", "42쪽", "읽던 곳입니다."].map((text,i)=>({text,id:String(i),ordinal:i+1}));
  const {before,adjacent} = buildContextIndex(rows, "제목");
  assert.equal(before.has("1"),false);
  assert.equal(before.get("6"),rows[4]);
  assert.equal(adjacent(rows[4],"previous",7),rows[1]);
  assert.equal(adjacent(rows[1],"next",7),rows[4]);
  assert.equal(adjacent(rows[4],"next",7),undefined);
  assert.equal(adjacent(rows[1],"previous",7),undefined);
  assert.equal(before.get("3"),rows[1]);
});
