import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import ipaddr from "ipaddr.js";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { MAX_PARAGRAPHS, MAX_PARAGRAPH_BYTES, MAX_TXT_BYTES } from "./txt-import";

const MAX_HTML = 2_000_000;
type Node = DefaultTreeAdapterMap["node"];
const failure = (message: string) => new Error(message);

/** The response and decompressed document share the same strict size cap. */
export function decodeHtml(bytes: Buffer, contentType: string, encoding = "identity") {
  if (bytes.length > MAX_HTML) throw failure("페이지 크기가 제한을 초과했습니다.");
  let raw: Buffer;
  try {
    const options = { maxOutputLength: MAX_HTML };
    switch (encoding.trim().toLowerCase()) {
      case "": case "identity": raw = bytes; break;
      case "gzip": raw = gunzipSync(bytes, options); break;
      case "br": raw = brotliDecompressSync(bytes, options); break;
      case "deflate": raw = inflateSync(bytes, options); break;
      default: throw failure("지원하지 않는 응답 압축 형식입니다.");
    }
  } catch (error) {
    if (error instanceof Error && /[가-힣]/.test(error.message)) throw error;
    throw failure("압축된 페이지를 안전하게 해제하지 못했습니다. 페이지 크기 또는 형식을 확인해주세요.");
  }
  const sniff = raw.subarray(0, 8192).toString("latin1");
  const declared = /charset\s*=\s*["']?([a-z0-9._-]+)/i.exec(contentType)?.[1]
    ?? /<meta\b[^>]*charset\s*=\s*["']?([a-z0-9._-]+)/i.exec(sniff)?.[1];
  const bom = raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf;
  const label = (bom ? "utf-8" : declared ?? "utf-8").toLowerCase();
  const charset = /^(?:euc-kr|ks_c_5601-1987|windows-949|cp949|ks_c_5601-1989)$/i.test(label) ? "euc-kr" : label;
  if (!["utf-8", "utf8", "euc-kr", "us-ascii", "ascii", "windows-1252", "iso-8859-1"].includes(charset)) {
    throw failure("지원하지 않는 문자 인코딩입니다.");
  }
  try { return new TextDecoder(charset, { fatal: true }).decode(raw); }
  catch { throw failure("페이지의 문자 인코딩을 읽을 수 없습니다."); }
}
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
  const addresses = await within(lookup(host, { all: true, verbatim: true }), deadline - Date.now())
    .catch(error => { if (error instanceof Error && /[가-힣]/.test(error.message)) throw error;
      throw failure("사이트 주소를 찾을 수 없습니다. URL을 확인해주세요."); });
  if (!addresses.length || addresses.some(a => !isPublic(a.address))) throw failure('사설 주소는 가져올 수 없습니다.');
  const pinned = addresses.find(a => a.family === 4) ?? addresses[0];
  return new Promise<{ redirect?: string; html?: string }>((resolve, reject) => {
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: 'GET', agent: false, family: pinned.family,
      lookup: (_host, _opts, callback) => callback(null, pinned.address, pinned.family),
      headers: { 'Accept': 'text/html,application/xhtml+xml', 'Accept-Encoding': 'gzip, deflate, br, identity', 'User-Agent': 'HuddlingClubReader/1.0' },
    }, res => {
      const status = res.statusCode ?? 0;
      if ([301,302,303,307,308].includes(status) && res.headers.location) { res.destroy(); resolve({redirect: res.headers.location}); return; }
      if (status !== 200) {
        res.destroy();
        const message = [401, 402, 403, 451].includes(status) ? "사이트가 접근을 제한하고 있습니다. 로그인 또는 유료벽을 우회하지 않습니다."
          : status === 404 || status === 410 ? "해당 글을 찾을 수 없습니다. URL을 확인해주세요."
          : status === 429 ? "사이트가 요청을 제한하고 있습니다. 잠시 후 다시 시도해주세요."
          : "사이트에서 정상 응답을 받지 못했습니다. 잠시 후 다시 시도해주세요.";
        reject(failure(message)); return;
      }
      if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(res.headers['content-type'] ?? '')) {
        res.destroy(); reject(failure("HTML 아티클이 아닌 주소입니다. 파일은 PDF·DOCX·TXT 가져오기를 이용해주세요.")); return;
      }
      if (Number(res.headers['content-length']) > MAX_HTML) { res.destroy(); reject(failure('페이지 크기가 제한을 초과했습니다.')); return; }
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > MAX_HTML) { res.destroy(failure('페이지 크기가 제한을 초과했습니다.')); } else chunks.push(chunk); });
      res.on('error', reject);
      res.on('end', () => { try { resolve({html: decodeHtml(Buffer.concat(chunks), res.headers['content-type'] ?? '', res.headers['content-encoding'] ?? 'identity')}); } catch (error) { reject(error); } });
    });
    const timer = setTimeout(() => req.destroy(failure('URL 요청 시간이 초과됐습니다.')), Math.max(1, deadline-Date.now()));
    req.on('close', () => clearTimeout(timer)); req.on('error', reject); req.end();
  });
}
const tags = (node: Node) => 'tagName' in node ? node.tagName : '';
const attrs = (node: Node) => 'attrs' in node ? Object.fromEntries(node.attrs.map(a => [a.name,a.value])) : {};
const children = (node: Node): Node[] => 'childNodes' in node ? node.childNodes : [];
const excluded = new Set(['script','style','noscript','template','nav','footer','header','aside','form','button','iframe','svg','dialog']);
const noise = /(?:^|[\s_-])(?:ads?|advertisement|related|recommendations?|share|social|comments?|cookie|breadcrumb|navigation|sidebar|newsletter|promotion)(?:$|[\s_-])/i;
const bodyHint = /(?:^|[\s_-])(?:article[-_ ]?(?:body|content|text)|post[-_ ]?(?:body|content)|entry[-_ ]?content|news[-_ ]?(?:body|content)|story[-_ ]?(?:body|content)|content[-_ ]?body|articleBody|articleContent|newsContent|postContent|entryContent)(?:$|[\s_-])/i;
function hidden(node: Node) { const a = attrs(node); return excluded.has(tags(node)) || noise.test(`${a.id??''} ${a.class??''}`) || 'hidden' in a || a['aria-hidden']==='true' || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style??''); }
function content(node: Node): string { if (hidden(node)) return ''; if ('value' in node && node.nodeName === '#text') return node.value.replace(/\s+/g, ' '); if (tags(node)==='br') return '\n'; return children(node).map(content).join(''); }
function walk(node: Node, fn: (n: Node)=>void) { fn(node); for (const child of children(node)) walk(child,fn); }
export function extractArticle(html: string) {
  const doc = parse(html); let blocked = false; let title = ''; let heading = ''; const roots: Node[] = [];
  walk(doc, n => {
    const t = tags(n), a = attrs(n);
    if (t==='title') title ||= content(n).trim();
    if (t==='h1') heading ||= content(n).trim();
    if (t==='article' || t==='main' || a.role==='main' || a.itemprop==='articleBody' || bodyHint.test(`${a.id??''} ${a.class??''}`)) roots.push(n);
    if ((t==='meta' && /isAccessibleForFree/i.test(a.itemprop??'') && a.content==='false') || /(?:^|[\s_-])(paywall|subscriber-only|subscription-wall|metered-content)(?:$|[\s_-])/i.test(`${a.id??''} ${a.class??''}`) || (t==='script' && a.type==='application/ld+json' && /"isAccessibleForFree"\s*:\s*(?:false|"false")/i.test(children(n).map(c => 'value' in c ? c.value : '').join('')))) blocked = true;
  });
  if (blocked) throw failure('유료벽 또는 로그인 제한이 있는 글은 가져올 수 없습니다.');
  const normalize = (value: string) => value.replace(/\s+/g,' ').trim();
  const blockTags = new Set(['p','h2','h3','h4','li','blockquote','div','section','article','main']);
  function collect(root: Node) {
    const paragraphs: string[] = [];
    let rootHeading = '';
    let linkChars = 0;
    function visit(n: Node) {
      if (hidden(n)) return;
      const t = tags(n);
      if (t==='h1') { rootHeading ||= normalize(content(n)); return; }
      if (t==='a') { linkChars += normalize(content(n)).length; return; }
      if (['p','h2','h3','h4','li','blockquote'].includes(t) ||
          (t==='div' && !children(n).some(c => blockTags.has(tags(c))))) {
        const raw = content(n);
        const text = normalize(raw);
        // A leaf div is only considered if it contains real prose, not UI labels.
        if (text && (t!=='div' || text.length>=30)) {
          const pieces = raw.split(/\n\s*\n/).map(normalize).filter(Boolean);
          paragraphs.push(...pieces);
          walk(n, child => { if (tags(child)==='a') linkChars += normalize(content(child)).length; });
        }
        return;
      }
      for (const c of children(n)) visit(c);
    }
    visit(root);
    const bodyLength = paragraphs.reduce((sum, p)=>sum+p.length,0);
    const a = attrs(root);
    const explicit = a.itemprop==='articleBody' || bodyHint.test(`${a.id??''} ${a.class??''}`);
    const score = bodyLength - linkChars*3;
    // Prefer explicitly marked article bodies and real articles over generic main containers.
    return { paragraphs, heading: rootHeading, bodyLength, linkChars, priority: explicit ? 2 : tags(root)==='article' ? 1 : 0, score };
  }
  // Do not extract arbitrary body text: unmarked layouts, app shells and navigation
  // are not reliably identifiable as a public article.
  function visible(node: Node): boolean {
    return !hidden(node) && (!('parentNode' in node) || !node.parentNode || visible(node.parentNode));
  }
  const candidates = roots.filter(visible).slice(0, 40).map(collect)
    .filter(c=>c.bodyLength>0 && c.linkChars<=c.bodyLength*0.5);
  const chosen = candidates.sort((a,b)=>b.priority-a.priority || b.score-a.score)[0];
  if (!chosen) throw failure('정적 아티클의 본문을 찾을 수 없습니다. 동적 페이지 또는 지원하지 않는 본문 구조일 수 있습니다.');
  const paragraphs = chosen.paragraphs;
  heading = chosen.heading || heading;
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

