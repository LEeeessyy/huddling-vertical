import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import ipaddr from "ipaddr.js";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { MAX_PARAGRAPHS, MAX_PARAGRAPH_BYTES, MAX_TXT_BYTES } from "./txt-import";

const MAX_HTML = 2_000_000;
type Node = DefaultTreeAdapterMap["node"];
const failure = (message: string) => new Error(message);
export function validateUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw failure("올바른 공개 URL을 입력해주세요."); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port || value.length > 2048) throw failure("공개 HTTP(S) 주소만 사용할 수 있습니다.");
  url.hash = '';
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host.includes('.') && !host.includes(':') || /(?:^|\.)(localhost|local|internal|home|lan|test|invalid|onion)$/.test(host)) throw failure("사설 주소는 가져올 수 없습니다.");
  if (ipaddr.isValid(host) && !isPublic(host)) throw failure("사설 주소는 가져올 수 없습니다.");
  return url;
}
export function isPublic(address: string): boolean {
  try {
    const ip = ipaddr.parse(address);
    if (ip.range() !== 'unicast') return false;
    if (ip.kind() === 'ipv6') {
      // Restrict to globally routable IPv6 space; exclude special-purpose assignments.
      const v6 = ip as ipaddr.IPv6;
      return v6.match(ipaddr.IPv6.parse('2000::'), 3) && !v6.match(ipaddr.IPv6.parse('2001::'), 23) && !v6.match(ipaddr.IPv6.parse('2001:db8::'), 32) && !v6.match(ipaddr.IPv6.parse('3fff::'), 20);
    }
    const v4 = ip as ipaddr.IPv4;
    return !['192.0.0.0/24','192.88.99.0/24','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','192.0.2.0/24'].some(x => v4.match(ipaddr.IPv4.parseCIDR(x)));
  } catch { return false; }
}
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => { const timer = setTimeout(() => reject(failure('URL 요청 시간이 초과됐습니다.')), Math.max(ms, 1)); promise.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); }); });
}
async function getPage(url: URL, deadline: number) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = await within(lookup(host, { all: true, verbatim: true }), deadline - Date.now());
  if (!addresses.length || addresses.some(a => !isPublic(a.address))) throw failure('사설 주소는 가져올 수 없습니다.');
  const pinned = addresses.find(a => a.family === 4) ?? addresses[0];
  return new Promise<{ redirect?: string; html?: string }>((resolve, reject) => {
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: 'GET', agent: false, family: pinned.family,
      lookup: (_host, _opts, callback) => callback(null, pinned.address, pinned.family),
      headers: { 'Accept': 'text/html,application/xhtml+xml', 'Accept-Encoding': 'identity', 'User-Agent': 'HuddlingClubReader/1.0' },
    }, res => {
      const status = res.statusCode ?? 0;
      if ([301,302,303,307,308].includes(status) && res.headers.location) { res.destroy(); resolve({redirect: res.headers.location}); return; }
      if (status !== 200 || !/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(res.headers['content-type'] ?? '') || (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')) {
        res.destroy(); reject(failure('공개 HTML 글을 가져올 수 없습니다. 로그인·유료벽 또는 지원하지 않는 형식인지 확인해주세요.')); return;
      }
      if (Number(res.headers['content-length']) > MAX_HTML) { res.destroy(); reject(failure('페이지 크기가 제한을 초과했습니다.')); return; }
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > MAX_HTML) { res.destroy(failure('페이지 크기가 제한을 초과했습니다.')); } else chunks.push(chunk); });
      res.on('error', reject);
      res.on('end', () => { try { resolve({html: new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks))}); } catch { reject(failure('UTF-8 원문을 읽을 수 없습니다.')); } });
    });
    const timer = setTimeout(() => req.destroy(failure('URL 요청 시간이 초과됐습니다.')), Math.max(1, deadline-Date.now()));
    req.on('close', () => clearTimeout(timer)); req.on('error', reject); req.end();
  });
}
const tags = (node: Node) => 'tagName' in node ? node.tagName : '';
const attrs = (node: Node) => 'attrs' in node ? Object.fromEntries(node.attrs.map(a => [a.name,a.value])) : {};
const children = (node: Node): Node[] => 'childNodes' in node ? node.childNodes : [];
const excluded = new Set(['script','style','noscript','template','nav','footer','header','aside','form','button','iframe','svg','dialog']);
function hidden(node: Node) { const a = attrs(node); return excluded.has(tags(node)) || 'hidden' in a || a['aria-hidden']==='true' || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style??''); }
function content(node: Node): string { if (hidden(node)) return ''; if ('value' in node && node.nodeName === '#text') return node.value; if (tags(node)==='br') return '\n'; return children(node).map(content).join(''); }
function walk(node: Node, fn: (n: Node)=>void) { fn(node); for (const child of children(node)) walk(child,fn); }
export function extractArticle(html: string) {
  const doc = parse(html); let blocked = false; let title = ''; let heading = ''; const roots: Node[] = [];
  walk(doc, n => {
    const t = tags(n), a = attrs(n);
    if (t==='title') title ||= content(n).trim();
    if (t==='h1') heading ||= content(n).trim();
    if (t==='article' || t==='main') roots.push(n);
    if ((t==='meta' && /isAccessibleForFree/i.test(a.itemprop??'') && a.content==='false') || /(?:^|[\s_-])(paywall|subscriber-only|subscription-wall|metered-content)(?:$|[\s_-])/i.test(`${a.id??''} ${a.class??''}`) || (t==='script' && a.type==='application/ld+json' && /"isAccessibleForFree"\s*:\s*(?:false|"false")/i.test(children(n).map(c => 'value' in c ? c.value : '').join('')))) blocked = true;
  });
  if (blocked) throw failure('유료벽 또는 로그인 제한이 있는 글은 가져올 수 없습니다.');
  const root = roots.find(n => tags(n)==='article') ?? roots.find(n => tags(n)==='main');
  if (!root) throw failure('정적 아티클의 본문을 찾을 수 없습니다.');
  const paragraphs: string[] = [];
  function collect(n: Node) { if (hidden(n)) return; if (['p','h2','h3','h4','li','blockquote'].includes(tags(n))) { const text = content(n).replace(/\s+/g,' ').trim(); if(text) paragraphs.push(text); return; } for(const c of children(n)) collect(c); }
  collect(root);
  if (paragraphs.some(p => /(?:subscribe|sign in|log in)\s+to\s+(?:continue|read|unlock)|구독.{0,20}(?:계속 읽|전체 기사)|로그인.{0,12}(?:계속 읽|전체 기사)/i.test(p))) throw failure('유료벽 또는 로그인 제한이 있는 글은 가져올 수 없습니다.');
  const enc=new TextEncoder();
  if (!paragraphs.length || paragraphs.length>MAX_PARAGRAPHS || paragraphs.some(p=>enc.encode(p).length>MAX_PARAGRAPH_BYTES) || enc.encode(JSON.stringify(paragraphs)).length>MAX_TXT_BYTES) throw failure('본문이 없거나 글의 크기 제한을 초과했습니다.');
  return {title:(heading||title||'공개 아티클').slice(0,150), paragraphs};
}
export async function importUrl(value: string) {
  let url=validateUrl(value); const deadline=Date.now()+12000;
  for(let i=0;i<4;i++) { const result=await getPage(url,deadline); if(result.redirect) { if(i===3) throw failure('리다이렉트 제한을 초과했습니다.'); const next=validateUrl(new URL(result.redirect,url).href); if(url.protocol==='https:'&&next.protocol==='http:') throw failure('안전하지 않은 리다이렉트입니다.'); url=next; continue; } return {...extractArticle(result.html??''),sourceUrl:url.href}; }
  throw failure('URL을 가져오지 못했습니다.');
}
